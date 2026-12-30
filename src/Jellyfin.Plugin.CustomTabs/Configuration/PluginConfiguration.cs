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

        // Per-icon changes to those header icons: another name or icon, keyed like
        // HeaderIconOrder (HideTitle and HideIcon aren't used)
        public StockTabOverride[] HeaderIconOverrides { get; set; } = Array.Empty<StockTabOverride>();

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

        // Adds a "Tabs and Menus" link to this settings page in the user menu
        // and the Settings page, for admins only
        public bool ShowSettingsLink { get; set; } = true;

        // Keeps the header's tabs and icons transparent while the page loads
        // and fades them in together once everything is in place
        public bool FadeInHeader { get; set; } = true;

        // Puts the pages of the KyleRobi catalog's plugins under one item that
        // folds in the Dashboard's menu
        public bool GroupDashboardPages { get; set; } = true;

        public string DashboardGroupName { get; set; } = string.Empty;

        // Per-tab changes to Jellyfin's own tabs (renamed, icon changed or
        // hidden, text hidden), keyed like TabOrder ("stock:<label>")
        public StockTabOverride[] TabOverrides { get; set; } = Array.Empty<StockTabOverride>();

        // The user menu (profile picture): sections, order, names, icons and
        // extra links. Off until switched on on the settings page.
        public UserMenuConfig UserMenu { get; set; } = new UserMenuConfig();

        // The left (side) menu, edited the same way. Off until switched on.
        public UserMenuConfig LeftMenu { get; set; } = new UserMenuConfig();

        // The administrator's own links in the side menu (and, per link, the
        // top bar), in order. Null only while settings are being saved by a
        // page that doesn't know them (see CustomTabsPlugin.UpdateConfiguration).
        // Jellyfin App Guide adds its link here by name, so keep it a List with
        // Name, Icon and Url in each entry.
        public List<MenuLink>? MenuLinks { get; set; }

        // Show the links in the same group as Home and Favorites, instead of a
        // separate section between dividers (the newer layout's side menu)
        public bool JoinMainSection { get; set; } = true;

        // Also show links already in the web client's config.json (after ours)
        public bool KeepConfigJsonLinks { get; set; } = true;

        // The settings of the separate Custom Menu Links plugin were taken over
        public bool MenuLinksImported { get; set; }

        // The links of another author's Menu Links plugin were taken over
        public bool OtherMenuLinksImported { get; set; }

        // Links taken over from a plugin that wrote them into the web client's
        // config.json. They stay in that file, so they are left out of it here,
        // or they would show twice, and come back after being deleted.
        public List<MenuLink> MovedConfigJsonLinks { get; set; } = new List<MenuLink>();

        // Without links, config.json and index.html are served untouched.
        // Someone who came from Custom Menu Links keeps what it did even with
        // no links left: hand-made ones are for signed-in users only.
        internal bool UsesMenuLinks => MenuLinks?.Count > 0 || !KeepConfigJsonLinks || MenuLinksImported || MovedConfigJsonLinks.Count > 0;
    }

    public class MenuLink
    {
        public string Name { get; set; } = string.Empty;

        // Material icon name; empty shows the default link icon
        public string Icon { get; set; } = string.Empty;

        // An http(s) address, or a path on this server such as /web/#/home
        public string Url { get; set; } = string.Empty;

        // Used instead of the icon: an uploaded file or a web address
        public string ImageUrl { get; set; } = string.Empty;

        public bool TintImage { get; set; }

        // Also show it in the newer layout's top bar on wide screens
        public bool ShowInHeader { get; set; }

        public bool Enabled { get; set; } = true;
    }

    public class UserMenuConfig
    {
        // Rebuild the menu from Sections and Items. When off, the menu is
        // left as Jellyfin and other plugins make it (apart from duplicates).
        public bool Enabled { get; set; }

        // Hide an entry that appears twice (same name and address); some
        // plugins add their entries more than once.
        public bool RemoveDuplicates { get; set; } = true;

        // Sections in order; a divider is drawn between them. Entries the
        // menu has that no section lists (e.g. from a newly installed plugin)
        // go at the end of the last section.
        public UserMenuSection[] Sections { get; set; } = Array.Empty<UserMenuSection>();

        // Changes to single entries, and the admin's own links
        public UserMenuItem[] Items { get; set; } = Array.Empty<UserMenuItem>();
    }

    public class UserMenuSection
    {
        public string Id { get; set; } = string.Empty;

        // Small heading above the section; empty for none
        public string Title { get; set; } = string.Empty;

        // People can fold the section away by its heading (so it needs one).
        // What they choose is kept in their browser; StartCollapsed is how it
        // looks before that.
        public bool Collapsible { get; set; }

        public bool StartCollapsed { get; set; }

        // Show the section as one entry (Title and the icon or image below)
        // with its own entries nested under it. It always folds.
        public bool Nested { get; set; }

        // Above 0, the section sits inside the nearest one before it with a
        // lower level, below that section's own entries, and folds with it
        public int Level { get; set; }

        public string Icon { get; set; } = string.Empty;

        public string ImageUrl { get; set; } = string.Empty;

        public bool TintImage { get; set; }

        // Entry keys in order: "stock:<name>" for an entry the menu already
        // has (matched on its original name) and "custom:<Id>" for our own
        public string[] Keys { get; set; } = Array.Empty<string>();
    }

    public class UserMenuItem
    {
        // "stock:<name>" or "custom:<Id>"
        public string Key { get; set; } = string.Empty;

        // Replacement name; empty keeps the original (required for custom links)
        public string Title { get; set; } = string.Empty;

        public string Icon { get; set; } = string.Empty;

        public string ImageUrl { get; set; } = string.Empty;

        public bool TintImage { get; set; }

        public bool Hidden { get; set; }

        // Custom links only
        public string Url { get; set; } = string.Empty;

        public bool NewTab { get; set; }

        // Custom links only: show to administrators only
        public bool AdminOnly { get; set; }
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