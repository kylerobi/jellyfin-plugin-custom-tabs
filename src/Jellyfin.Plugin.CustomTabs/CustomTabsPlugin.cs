using Jellyfin.Plugin.CustomTabs.Configuration;
using Jellyfin.Plugin.CustomTabs.Helpers;
using MediaBrowser.Common.Configuration;
using MediaBrowser.Common.Plugins;
using MediaBrowser.Model.Plugins;
using MediaBrowser.Model.Serialization;

namespace Jellyfin.Plugin.CustomTabs;

public class CustomTabsPlugin : BasePlugin<PluginConfiguration>, IHasPluginConfiguration, IHasWebPages
{
    public override Guid Id => Guid.Parse("fbacd0b6-fd46-4a05-b0a4-2045d6a135b0");
    public override string Name => "Tabs and Menus";

    // The plugin's name up to 2.0.0, and the name of the original author's version
    internal const string OldName = "Custom Tabs";

    // What was taken over from other plugins at this start
    internal MovedSettings Moved { get; }


    public static CustomTabsPlugin Instance { get; private set; } = null!;
    
    public CustomTabsPlugin(IApplicationPaths applicationPaths, IXmlSerializer xmlSerializer) : base(applicationPaths, xmlSerializer)
    {
        Instance = this;
        ConfigurationsPath = applicationPaths.PluginConfigurationsPath;
        m_settings = new SettingsFile(ConfigurationFilePath);
        Configuration = m_settings.Load() ?? new PluginConfiguration();
        Moved = new MovedSettings(this);
    }

    public string ConfigurationsPath { get; }

    private readonly SettingsFile m_settings;

    internal string? SettingsProblem => m_settings.Problem;

    // Jellyfin's other ways to save end here too
    public override void SaveConfiguration(PluginConfiguration config) => m_settings.Save(config);

    public override void UpdateConfiguration(BasePluginConfiguration configuration)
    {
        if (configuration is PluginConfiguration incoming)
        {
            incoming.Tabs = PluginConfiguration.DistinctTabs(incoming.Tabs);
            incoming.HeaderIconOverrides ??= Array.Empty<Configuration.StockTabOverride>();
            incoming.UserMenu ??= new Configuration.UserMenuConfig();
            incoming.UserMenu.Sections ??= Array.Empty<Configuration.UserMenuSection>();
            incoming.UserMenu.Items ??= Array.Empty<Configuration.UserMenuItem>();
            incoming.LeftMenu ??= new Configuration.UserMenuConfig();
            incoming.LeftMenu.Sections ??= Array.Empty<Configuration.UserMenuSection>();
            incoming.LeftMenu.Items ??= Array.Empty<Configuration.UserMenuItem>();
            // (not sent by a settings page from before this setting existed)
            incoming.DashboardMenu ??= new Configuration.UserMenuConfig();
            incoming.DashboardMenu.Sections ??= Array.Empty<Configuration.UserMenuSection>();
            incoming.DashboardMenu.Items ??= Array.Empty<Configuration.UserMenuItem>();
            // A settings page still open from before an update doesn't send
            // the links, and no page decides whether they were taken over
            incoming.MenuLinks ??= Configuration.MenuLinks ?? new List<Configuration.MenuLink>();
            incoming.MenuLinksImported = Configuration.MenuLinksImported;
            incoming.OtherMenuLinksImported = Configuration.OtherMenuLinksImported;
            incoming.MovedConfigJsonLinks = Configuration.MovedConfigJsonLinks;
        }

        base.UpdateConfiguration(configuration);

        if (configuration is PluginConfiguration config)
        {
            // Images can be used by custom tabs and by Jellyfin's own tabs, icons and menus
            Helpers.TabImageStore.DeleteUnreferenced(
                config.Tabs.Select(tab => tab.ImageUrl)
                    .Concat(config.TabOverrides.Select(tabOverride => tabOverride.ImageUrl))
                    .Concat(config.HeaderIconOverrides.Select(icon => icon.ImageUrl))
                    .Concat(config.UserMenu.Items.Select(item => item.ImageUrl))
                    .Concat(config.LeftMenu.Items.Select(item => item.ImageUrl))
                    .Concat(config.DashboardMenu.Items.Select(item => item.ImageUrl))
                    .Concat(config.UserMenu.Sections.Concat(config.LeftMenu.Sections).Concat(config.DashboardMenu.Sections).Select(section => section.ImageUrl))
                    .Concat((config.MenuLinks ?? new List<Configuration.MenuLink>()).Select(link => link.ImageUrl)));
        }
    }

    public IEnumerable<PluginPageInfo> GetPages()
    {
        string? prefix = GetType().Namespace;

        yield return new PluginPageInfo
        {
            Name = Name,
            EmbeddedResourcePath = $"{prefix}.Configuration.config.html",
            EnableInMainMenu = true,
            MenuIcon = "tab"
        };
    }
}