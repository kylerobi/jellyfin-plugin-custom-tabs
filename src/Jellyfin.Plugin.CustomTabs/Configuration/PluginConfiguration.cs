using MediaBrowser.Model.Plugins;

namespace Jellyfin.Plugin.CustomTabs.Configuration
{
    public class PluginConfiguration : BasePluginConfiguration
    {
        public TabConfig[] Tabs { get; set; } = Array.Empty<TabConfig>();

        // Disabled tabs keep their settings but are left out of the web
        // client entirely, so the remaining tabs keep contiguous indexes.
        public TabConfig[] GetEnabledTabs() => DistinctTabs(Tabs).Where(tab => tab.Enabled).ToArray();

        // The settings page once saved each tab twice when it was opened more
        // than once, which showed the tab twice in the header. Keeps the first
        // tab with each id (tabs without an id are all kept).
        public static TabConfig[] DistinctTabs(IEnumerable<TabConfig>? tabs)
        {
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            return (tabs ?? Enumerable.Empty<TabConfig>())
                .Where(tab => tab is not null && (string.IsNullOrEmpty(tab.Id) || seen.Add(tab.Id)))
                .ToArray();
        }

        // Order of the header tabs, built-in and custom together. Entries are
        // "stock:<label>" for a Jellyfin tab (e.g. "stock:movies", matched on
        // its label) and "custom:<Id>" for a custom tab. Empty keeps the
        // default: custom tabs after the built-in ones.
        public string[] TabOrder { get; set; } = Array.Empty<string>();

        // Order of the icon buttons on the right of the header, Jellyfin's
        // own (and other plugins') and custom tabs placed there. Same key
        // format as TabOrder; native buttons are matched on their label
        // (aria-label or title). Empty keeps custom buttons before them.
        public string[] HeaderIconOrder { get; set; } = Array.Empty<string>();

        // Jellyfin's own tabs and header icons the admin has switched off in
        // the header, as "stock:<label>" keys. Custom tabs use their Enabled
        // flag instead.
        public string[] HiddenTabs { get; set; } = Array.Empty<string>();

        // Tabs left out of the side menu (the drawer on narrow screens), as
        // "stock:<label>" or "custom:<Id>" keys; independent of HiddenTabs
        public string[] HiddenDrawerTabs { get; set; } = Array.Empty<string>();

        public string[] HiddenHeaderIcons { get; set; } = Array.Empty<string>();

        // Header icons (Jellyfin's own and other plugins', same keys as
        // HiddenHeaderIcons) shown as items in the user menu instead of the
        // header. The original button stays in the page, out of sight, and the
        // menu item clicks it, so its own popup still opens.
        public string[] UserMenuHeaderIcons { get; set; } = Array.Empty<string>();

        // Order of the items this plugin adds to the user menu: custom tabs
        // with ShowInUserMenu and UserMenuHeaderIcons, same key format as
        // TabOrder. Empty: icons first, then tabs in their header order.
        public string[] UserMenuOrder { get; set; } = Array.Empty<string>();

        // Adds a "Custom Tabs" link to this settings page in the user menu
        // and the Settings page, for admins only
        public bool ShowSettingsLink { get; set; } = true;

        // Keeps the header's tabs and icons transparent while the page loads
        // and fades them in together once everything is in place
        public bool FadeInHeader { get; set; } = true;

        // Per-tab changes to Jellyfin's own tabs (renamed, icon changed or
        // hidden, text hidden), keyed like TabOrder ("stock:<label>")
        public StockTabOverride[] TabOverrides { get; set; } = Array.Empty<StockTabOverride>();
    }

    public class StockTabOverride
    {
        public string Key { get; set; } = string.Empty;

        // Replacement label; empty keeps Jellyfin's
        public string Title { get; set; } = string.Empty;

        // Replacement icon: a Material icon name or an image URL (the image wins)
        public string Icon { get; set; } = string.Empty;

        public string ImageUrl { get; set; } = string.Empty;

        public bool HideTitle { get; set; }

        public bool HideIcon { get; set; }

        // Draw the image's shape in the theme's text colour
        public bool TintImage { get; set; }
    }

    public class TabConfig
    {
        public string ContentHtml { get; set; } = string.Empty;

        public string Title { get; set; } = string.Empty;

        // Stable id used by TabOrder; assigned by the settings page.
        public string Id { get; set; } = string.Empty;

        // Defaults to true so tabs saved before this setting existed stay on.
        public bool Enabled { get; set; } = true;

        // Material icon name shown on the tab, e.g. "movie" or "live_tv".
        public string Icon { get; set; } = string.Empty;

        // Image shown on the tab; takes priority over Icon when both are set.
        public string ImageUrl { get; set; } = string.Empty;

        // Draw the image's shape in the theme's text colour, like Jellyfin's
        // own icons, instead of its own colours (needs a transparent image)
        public bool TintImage { get; set; }

        // Show only the icon or image. Ignored when neither is set, so a tab
        // can never end up blank.
        public bool HideTitle { get; set; }

        // "" (default) puts the tab in the tab bar on the left; "Right" puts
        // it among the icon buttons on the right of the header instead.
        public string Placement { get; set; } = string.Empty;

        // Also list the tab in the user menu (profile picture) of the newer
        // header. Independent of Placement and of being shown in the header.
        public bool ShowInUserMenu { get; set; }
    }
}