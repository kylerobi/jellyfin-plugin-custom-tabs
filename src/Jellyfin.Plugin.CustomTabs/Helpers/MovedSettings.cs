using System.Xml;
using System.Xml.Linq;
using Jellyfin.Plugin.CustomTabs.Configuration;
using Jellyfin.Plugin.CustomTabs.Services;

namespace Jellyfin.Plugin.CustomTabs.Helpers
{
    // Brings settings along from before this plugin was called Tabs and Menus:
    // the links of plugins that only add menu links, and the place of this
    // plugin's own entry in an edited menu. Runs when the plugin loads.
    internal sealed class MovedSettings
    {
        internal const string LinksPluginId = "54c0f82b-0b23-424e-9a7f-c8430682c172";

        internal const string LinksAssembly = "Jellyfin.Plugin.CustomMenuLinks";

        // Two plugins by other authors, "Menu Links" (Jchasa) and "Custom Menu
        // Links" (pcmodder2001), share this assembly name and settings file
        private const string OtherLinksAssembly = "Jellyfin.Plugin.MenuLinks";

        private const string LinksImagePrefix = "CustomMenuLinks/Images/";

        internal MovedSettings(CustomTabsPlugin plugin)
        {
            string folder = plugin.ConfigurationsPath;
            PluginConfiguration config;
            bool changed;
            try
            {
                config = plugin.Configuration;
                config.MenuLinks ??= new List<MenuLink>();
                changed = RenameOwnEntry(config);
            }
            catch (Exception ex) when (IsExpected(ex))
            {
                Problems.Add("The settings couldn't be read: " + ex.Message);
                return;
            }

            changed |= Try("Custom Menu Links", () => ImportOwn(config, folder));
            changed |= Try("Menu Links", () => ImportOther(config, folder));
            if (changed && !Try("Tabs and Menus", () => { plugin.SaveConfiguration(); return true; }))
            {
                // Nothing may be uninstalled before its links are really saved
                OwnLinksMoved = false;
            }
        }

        // Custom Menu Links has nothing left that isn't here, so it can go
        internal bool OwnLinksMoved { get; private set; }

        internal List<string> Messages { get; } = new List<string>();

        internal List<string> Problems { get; } = new List<string>();

        private static bool IsExpected(Exception ex) =>
            ex is IOException or UnauthorizedAccessException or XmlException or InvalidOperationException;

        private static bool IsLoaded(string assembly) =>
            AppDomain.CurrentDomain.GetAssemblies().Any(a => a.GetName().Name == assembly);

        private bool Try(string source, Func<bool> action)
        {
            try
            {
                return action();
            }
            catch (Exception ex) when (IsExpected(ex))
            {
                Problems.Add($"The settings of {source} couldn't be moved or saved: {ex.Message}");
                return false;
            }
        }

        private bool ImportOwn(PluginConfiguration config, string folder)
        {
            // Loaded again after it was moved: someone reinstalled it, and may
            // have added links there
            bool loaded = IsLoaded(LinksAssembly);
            if (config.MenuLinksImported && !loaded)
            {
                OwnLinksMoved = true;
                return false;
            }

            string file = Path.Combine(folder, LinksAssembly + ".xml");
            if (File.Exists(file))
            {
                // Links of a plugin that was turned off or uninstalled weren't
                // showing, so they come along switched off
                Messages.Add(ImportLinks(config, XDocument.Load(file).Root!, folder, loaded));
            }
            else if (!loaded)
            {
                return false;
            }

            config.MenuLinksImported = true;
            OwnLinksMoved = true;
            return true;
        }

        private bool ImportOther(PluginConfiguration config, string folder)
        {
            string file = Path.Combine(folder, OtherLinksAssembly + ".xml");
            if (config.OtherMenuLinksImported || !IsLoaded(OtherLinksAssembly) || !File.Exists(file))
            {
                return false;
            }

            XElement root = XDocument.Load(file).Root!;
            List<MenuLink> found = (root.Element("Links") ?? root.Element("MenuLinks"))?.Elements("MenuLink").Select(element =>
            {
                string name = Text(element, "Label").Trim();
                string url = Text(element, "Url").Trim();
                if (name.Length > 0 && url.Length > 0 && !url.Contains("://", StringComparison.Ordinal))
                {
                    // as Menu Links wrote it into config.json
                    url = "https://" + url;
                }

                string icon = Text(element, "Icon").Trim();
                MenuLink link = new MenuLink
                {
                    Name = name.Length > 0 ? name : Text(element, "Name").Trim(),
                    Url = url,
                    Icon = MenuLinksHook.IconName().IsMatch(icon) ? icon : string.Empty,
                    ShowInHeader = true
                };
                link.Enabled = MenuLinksHook.IsShown(link);
                return link;
            }).ToList() ?? new List<MenuLink>();

            int moved = Add(config, found);
            config.MovedConfigJsonLinks = found;
            config.OtherMenuLinksImported = true;
            Messages.Add($"Took over {moved} link(s) from Menu Links.");
            return true;
        }

        // Returns how many weren't there yet
        private static int Add(PluginConfiguration config, IEnumerable<MenuLink> found)
        {
            List<MenuLink> links = new List<MenuLink>(config.MenuLinks ?? new List<MenuLink>());
            int before = links.Count;
            foreach (MenuLink link in found)
            {
                if (!links.Any(other => other.Name == link.Name && other.Url == link.Url))
                {
                    links.Add(link);
                }
            }

            config.MenuLinks = links;
            return links.Count - before;
        }

        private static string ImportLinks(PluginConfiguration config, XElement root, string configurationsPath, bool loaded)
        {
            int moved = Add(config, (root.Element("Links")?.Elements("MenuLink") ?? Enumerable.Empty<XElement>()).Select(element => new MenuLink
            {
                Name = Text(element, "Name"),
                Icon = Text(element, "Icon"),
                Url = Text(element, "Url"),
                ImageUrl = MoveImage(Text(element, "ImageUrl"), configurationsPath),
                TintImage = Flag(element, "TintImage", false),
                ShowInHeader = Flag(element, "ShowInHeader", false),
                Enabled = loaded && Flag(element, "Enabled", true)
            }));
            if (loaded)
            {
                config.JoinMainSection = Flag(root, "JoinMainSection", true);
                config.KeepConfigJsonLinks = Flag(root, "KeepConfigJsonLinks", true);
            }

            return $"Took over {moved} link(s) from Custom Menu Links{(loaded ? string.Empty : ", switched off because it wasn't running")}.";
        }

        private static string Text(XElement parent, string name) => parent.Element(name)?.Value ?? string.Empty;

        private static bool Flag(XElement parent, string name, bool standard) =>
            bool.TryParse(parent.Element(name)?.Value, out bool value) ? value : standard;

        // Copies an uploaded image to this plugin's own folder. Without its
        // file the link shows its icon.
        private static string MoveImage(string url, string configurationsPath)
        {
            if (!url.StartsWith(LinksImagePrefix, StringComparison.Ordinal))
            {
                return url;
            }

            string name = url.Substring(LinksImagePrefix.Length);
            if (!TabImageStore.IsValidFileName(name))
            {
                return string.Empty;
            }

            string source = Path.Combine(configurationsPath, "CustomMenuLinks", "images", name);
            if (!File.Exists(source))
            {
                return string.Empty;
            }

            string folder = Path.Combine(configurationsPath, "CustomTabs", "images");
            Directory.CreateDirectory(folder);
            File.Copy(source, Path.Combine(folder, name), true);
            return TabImageStore.UrlPrefix + name;
        }

        // Entries in an edited menu are found by their name, and this plugin's
        // own settings link has a new one
        private static bool RenameOwnEntry(PluginConfiguration config)
        {
            const string Old = "stock:custom tabs";
            const string New = "stock:tabs and menus";
            if (config.Tabs.Any(tab => string.Equals(tab.Title?.Trim(), CustomTabsPlugin.OldName, StringComparison.OrdinalIgnoreCase)))
            {
                return false;
            }

            bool changed = false;
            foreach (UserMenuConfig menu in new[] { config.UserMenu, config.LeftMenu })
            {
                foreach (UserMenuSection section in menu?.Sections ?? Array.Empty<UserMenuSection>())
                {
                    int at = Array.IndexOf(section.Keys, Old);
                    if (at >= 0)
                    {
                        section.Keys[at] = New;
                        changed = true;
                    }
                }

                foreach (UserMenuItem item in (menu?.Items ?? Array.Empty<UserMenuItem>()).Where(item => item.Key == Old))
                {
                    item.Key = New;
                    changed = true;
                }
            }

            return changed;
        }
    }
}
