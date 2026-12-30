using System.Reflection;
using MediaBrowser.Common.Plugins;
using MediaBrowser.Controller;
using MediaBrowser.Controller.Plugins;
using MediaBrowser.Model.Plugins;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Jellyfin.Plugin.CustomTabs.Helpers;

namespace Jellyfin.Plugin.CustomTabs.Services
{
    public class ServiceRegistrator : IPluginServiceRegistrator
    {
        public void RegisterServices(IServiceCollection serviceCollection, IServerApplicationHost applicationHost)
        {
            serviceCollection.AddSingleton<MenuLinksHook>();
            serviceCollection.AddHostedService<MovedPlugins>();

            // Runs in front of Jellyfin's own request pipeline, so it sees
            // /web/config.json before the static file handler
            serviceCollection.AddTransient<IStartupFilter, MenuLinksStartupFilter>();

            // Custom Menu Links, still loaded beside this plugin until the next
            // restart, would show every link a second time. Plugins register in
            // name order, so its filter is already in the list.
            for (int i = 0; i < serviceCollection.Count; i++)
            {
                Type? type = serviceCollection[i].ServiceType == typeof(IStartupFilter) ? serviceCollection[i].ImplementationType : null;
                if (type?.Assembly.GetName().Name == MovedSettings.LinksAssembly)
                {
                    serviceCollection[i] = ServiceDescriptor.Transient<IStartupFilter>(
                        services => new UnlessTakenOver((IStartupFilter)ActivatorUtilities.CreateInstance(services, type)));
                }
            }
        }

        // Leaves the other plugin's filter out once its links are ours
        private sealed class UnlessTakenOver : IStartupFilter
        {
            private readonly IStartupFilter m_inner;

            public UnlessTakenOver(IStartupFilter inner)
            {
                m_inner = inner;
            }

            public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) =>
                CustomTabsPlugin.Instance?.Moved.OwnLinksMoved == true ? next : m_inner.Configure(next);
        }
    }

    // Clears up after the plugins this one replaces: deletes the version from
    // when it was called Custom Tabs, and uninstalls Custom Menu Links.
    public class MovedPlugins : IHostedService
    {
        private readonly IPluginManager m_plugins;
        private readonly ILogger<MovedPlugins> m_logger;

        public MovedPlugins(IPluginManager plugins, ILogger<MovedPlugins> logger)
        {
            m_plugins = plugins;
            m_logger = logger;
        }

        public Task StartAsync(CancellationToken cancellationToken)
        {
            CustomTabsPlugin? plugin = CustomTabsPlugin.Instance;
            if (plugin == null)
            {
                return Task.CompletedTask;
            }

            if (plugin.SettingsProblem != null)
            {
                m_logger.LogError("Tabs and Menus: {Message}", plugin.SettingsProblem);
            }

            plugin.Moved.Messages.ForEach(message => m_logger.LogInformation("Tabs and Menus: {Message}", message));
            plugin.Moved.Problems.ForEach(message => m_logger.LogWarning("Tabs and Menus: {Message}", message));

            RemoveOldName(plugin);
            if (plugin.Moved.OwnLinksMoved)
            {
                UninstallMenuLinks();
            }

            return Task.CompletedTask;
        }

        public Task StopAsync(CancellationToken cancellationToken) => Task.CompletedTask;

        // Jellyfin only clears out old versions with the same name, and would
        // otherwise load the old one beside this one after a later restart
        private void RemoveOldName(CustomTabsPlugin plugin)
        {
            Assembly own = typeof(CustomTabsPlugin).Assembly;
            string? ownFolder = Path.GetDirectoryName(own.Location);
            Version? ownVersion = own.GetName().Version;

            // A catalog that still has the old name installs this version under
            // it. Next to an earlier Tabs and Menus, Jellyfin then keeps showing
            // it as a second plugin that waits for a restart.
            foreach (LocalPlugin self in m_plugins.Plugins
                .Where(p => p.Id == plugin.Id && p.Name == CustomTabsPlugin.OldName && p.Version == ownVersion
                    && !string.IsNullOrEmpty(p.Path) && string.Equals(p.Path.TrimEnd(Path.DirectorySeparatorChar), ownFolder, StringComparison.OrdinalIgnoreCase))
                .ToList())
            {
                self.Manifest.Name = plugin.Name;
                self.Manifest.Status = PluginStatus.Active;
                if (!m_plugins.SaveManifest(self.Manifest, self.Path))
                {
                    m_logger.LogWarning("Tabs and Menus: couldn't write the new name into {Path}. It's tried again at the next start", self.Path);
                }
            }

            // Two versions loaded together share one settings file
            foreach (LocalPlugin old in m_plugins.Plugins
                .Where(p => p.Id == plugin.Id && p.Version < ownVersion && p.Manifest.Status != PluginStatus.Deleted
                    && !string.IsNullOrEmpty(p.Path) && !string.Equals(p.Path.TrimEnd(Path.DirectorySeparatorChar), ownFolder, StringComparison.OrdinalIgnoreCase))
                .ToList())
            {
                try
                {
                    // Removing an active version makes Jellyfin turn off the
                    // other one, which is this one. So then only its files go.
                    if (old.Manifest.Status == PluginStatus.Active)
                    {
                        Directory.Delete(old.Path, true);
                    }
                    else
                    {
                        m_plugins.RemovePlugin(old);
                    }

                    m_logger.LogInformation("Tabs and Menus: removed {Name} {Version}, an earlier version of this plugin", old.Name, old.Version);
                }
                catch (Exception ex)
                {
                    m_logger.LogWarning(ex, "Tabs and Menus: couldn't remove {Name} {Version}. It's tried again at the next start", old.Name, old.Version);
                }
            }
        }

        // Its settings and images stay on disk. Only this one is uninstalled
        // without asking: it was merged into this plugin.
        private void UninstallMenuLinks()
        {
            foreach (LocalPlugin other in m_plugins.Plugins
                .Where(p => p.Id == Guid.Parse(MovedSettings.LinksPluginId) && p.Manifest.Status != PluginStatus.Deleted)
                .ToList())
            {
                try
                {
                    m_plugins.RemovePlugin(other);
                    m_logger.LogInformation("Tabs and Menus: uninstalled Custom Menu Links {Version}. Its links are now in Tabs and Menus", other.Version);
                }
                catch (Exception ex)
                {
                    m_logger.LogWarning(ex, "Tabs and Menus: couldn't uninstall Custom Menu Links. Please uninstall it on the Plugins page");
                }
            }
        }
    }
}
