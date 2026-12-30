using MediaBrowser.Common.Plugins;
using MediaBrowser.Controller;
using MediaBrowser.Controller.Events;
using MediaBrowser.Controller.Events.Updates;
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
            serviceCollection.AddScoped<IEventConsumer<PluginInstalledEventArgs>, OneName>();
            serviceCollection.AddScoped<IEventConsumer<PluginUpdatedEventArgs>, OneName>();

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

    // Gives every installed version of this plugin the same name. Jellyfin
    // installs a version under the name of the first catalog that has it (the
    // original author's still says Custom Tabs), and at the next start only
    // deletes older versions that have the same name as the newest. It does mark
    // the older one as replaced, but undoes that whenever it reads the catalogs.
    public class OneName : IEventConsumer<PluginInstalledEventArgs>, IEventConsumer<PluginUpdatedEventArgs>
    {
        private readonly IPluginManager m_plugins;
        private readonly ILogger<MovedPlugins> m_logger;

        public OneName(IPluginManager plugins, ILogger<MovedPlugins> logger)
        {
            m_plugins = plugins;
            m_logger = logger;
        }

        public Task OnEvent(PluginInstalledEventArgs eventArgs) => Changed(eventArgs.Argument.Id);

        public Task OnEvent(PluginUpdatedEventArgs eventArgs) => Changed(eventArgs.Argument.Id);

        private Task Changed(Guid id)
        {
            if (id == CustomTabsPlugin.Instance?.Id)
            {
                Apply(m_plugins, m_logger);
            }

            return Task.CompletedTask;
        }

        internal static void Apply(IPluginManager plugins, ILogger logger)
        {
            CustomTabsPlugin? plugin = CustomTabsPlugin.Instance;
            foreach (LocalPlugin version in plugins.Plugins.Where(p => p.Id == plugin?.Id && p.Name != plugin.Name && Directory.Exists(p.Path)).ToList())
            {
                version.Manifest.Name = plugin!.Name;
                try
                {
                    if (plugins.SaveManifest(version.Manifest, version.Path))
                    {
                        continue;
                    }
                }
                catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
                {
                    logger.LogDebug(ex, "Tabs and Menus: writing the name failed");
                }

                logger.LogWarning("Tabs and Menus: couldn't write the new name into {Path}. It's tried again at the next start", version.Path);
            }
        }
    }

    // Clears up after the plugins this one replaces: deletes the version from
    // when it was called Custom Tabs, and uninstalls Custom Menu Links.
    public class MovedPlugins : IHostedService
    {
        private readonly IPluginManager m_plugins;
        private readonly ILogger<MovedPlugins> m_logger;
        private readonly IServerApplicationHost m_host;
        private readonly ISystemManager m_system;
        private readonly CancellationTokenSource m_stopping = new();

        public MovedPlugins(IPluginManager plugins, ILogger<MovedPlugins> logger, IServerApplicationHost host, IServiceProvider services)
        {
            m_plugins = plugins;
            m_logger = logger;
            m_host = host;
            // Restart When Idle keeps Jellyfin's own under this name. This restart
            // must not wait for viewers: nothing works until it has happened, and
            // Jellyfin has only just started.
            m_system = services.GetKeyedService<ISystemManager>("RestartWhenIdle.Original")
                ?? services.GetRequiredService<ISystemManager>();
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

            OneName.Apply(m_plugins, m_logger);
            RemoveOlder(plugin);
            if (plugin.Moved.OwnLinksMoved)
            {
                UninstallMenuLinks();
            }

            return Task.CompletedTask;
        }

        public Task StopAsync(CancellationToken cancellationToken)
        {
            m_stopping.Cancel();
            // In case a new version came in some other way than the catalog
            OneName.Apply(m_plugins, m_logger);
            return Task.CompletedTask;
        }

        // Older versions Jellyfin still has. One that isn't loaded is removed
        // here. One that is loaded beside this one stays until Jellyfin deletes
        // it at the next start (they have the same name now): without its
        // folder, Jellyfin's plugin updates fail until then.
        private void RemoveOlder(CustomTabsPlugin plugin)
        {
            Version? ownVersion = typeof(CustomTabsPlugin).Assembly.GetName().Version;
            bool loaded = false;
            foreach (LocalPlugin old in m_plugins.Plugins
                .Where(p => p.Id == plugin.Id && !ReferenceEquals(p.Instance, plugin) && p.Version < ownVersion && p.Manifest.Status != PluginStatus.Deleted && !string.IsNullOrEmpty(p.Path))
                .ToList())
            {
                if (old.Instance != null)
                {
                    loaded = true;
                    continue;
                }

                try
                {
                    m_plugins.RemovePlugin(old);
                    m_logger.LogInformation("Tabs and Menus: removed {Name} {Version}, an earlier version of this plugin", old.Name, old.Version);
                }
                catch (Exception ex)
                {
                    m_logger.LogWarning(ex, "Tabs and Menus: couldn't remove {Name} {Version}. It's tried again at the next start", old.Name, old.Version);
                }
            }

            string marker = Path.Combine(plugin.ConfigurationsPath, "Jellyfin.Plugin.CustomTabs.restarted");
            try
            {
                if (!loaded)
                {
                    File.Delete(marker);
                }
                else if (File.Exists(marker) && File.ReadAllText(marker) == ownVersion?.ToString())
                {
                    m_logger.LogError("Tabs and Menus: an earlier version is still loaded beside this one, so tabs and menus don't work right. Delete its folder from the plugins folder and restart Jellyfin");
                }
                else
                {
                    File.WriteAllText(marker, ownVersion?.ToString());
                    _ = RestartOnceAsync();
                }
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                m_logger.LogWarning(ex, "Tabs and Menus: an earlier version is loaded beside this one. Please restart Jellyfin once more");
            }
        }

        // Two versions at once answer the same requests, so none is answered and
        // the web client gets every tab twice. Only a restart unloads the old one.
        private async Task RestartOnceAsync()
        {
            m_logger.LogWarning("Tabs and Menus: Jellyfin loaded an earlier version beside this one. Restarting Jellyfin once to finish the update");
            try
            {
                while (!m_host.CoreStartupHasCompleted)
                {
                    await Task.Delay(250, m_stopping.Token).ConfigureAwait(false);
                }

                await Task.Delay(1000, m_stopping.Token).ConfigureAwait(false);
                m_system.Restart();
            }
            catch (OperationCanceledException)
            {
                // Jellyfin is stopping already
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
