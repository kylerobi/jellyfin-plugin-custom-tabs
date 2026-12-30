using System;
using System.Collections.Generic;
using System.Linq;
using MediaBrowser.Common.Plugins;
using MediaBrowser.Model.Plugins;

namespace Jellyfin.Plugin.CustomTabs.Helpers
{
    // The installed plugins that come from the KyleRobi catalog
    public static class CatalogPlugins
    {
        private const string Owner = "kylerobi";

        // Known by their id too: some carry another owner's name, and a plugin
        // installed by hand carries none
        private static readonly HashSet<Guid> s_ids = new[]
        {
            "e7320961-a331-4df7-83c5-419a2475020b", // Account Requests
            "7b04564c-354b-4c2b-b0f6-e496908cb81a", // Agent Access
            "54c0f82b-0b23-424e-9a7f-c8430682c172", // Custom Menu Links
            "fbacd0b6-fd46-4a05-b0a4-2045d6a135b0", // Tabs and Menus
            "e78845b2-a6c7-4435-8fee-010c030069be", // Email Hub
            "4436b420-d0ed-41e4-8c63-80342fafaeaa", // Jellyfin App Guide
            "c94bb6fa-b7c6-4334-a75d-cf0234deffa7", // Keep Watch History
            "28e941fd-d39c-4120-9611-0236a240e950", // KefinTweaks Local
            "bfe29317-be20-436d-9a17-09434667d7e1", // Live Subtitles
            "8f3c2a71-5d4e-4b9a-9c61-2e7f0a4d6b15", // Missing Primary Images
            "c22e8b9d-6165-4acf-9e3e-a814915ccba3", // Network Pages
            "74fd02ad-e01a-4833-b88b-d85d8cf59157", // Password Reset
            "acec5daf-9f9c-442d-a8b0-b2ed75a30a9d", // Restart When Idle
            "3c6f1d2e-8a47-4b59-9e0d-5b7a2f1c4d86", // Seerr Quota
            "51525091-b789-4243-9a9a-123456789abc", // Session Manager
            "b0a5a6c5-7d0e-4c39-9d3b-6a2f4f1b8e57", // Subtitle Timing Fix
            "d54f3616-b2e7-4bbb-bfb9-05654f477b0c", // Task Guard
            "b7d1f0c4-5a0e-4c39-9d5e-2f6c81a3e7d4", // Website Streams
            "0cd6f4b8-dc11-478f-b7e9-0d10cd1aeee9" // Wizarr Invites
        }.Select(Guid.Parse).ToHashSet();

        // The names of their settings pages, as used in the pages' addresses
        public static string[] PageNames(IPluginManager plugins)
        {
            List<string> names = new List<string>();
            foreach (LocalPlugin plugin in plugins.Plugins)
            {
                if (!s_ids.Contains(plugin.Id)
                    && !string.Equals(plugin.Manifest?.Owner, Owner, StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }

                try
                {
                    if (plugin.Instance is IHasWebPages pages)
                    {
                        names.AddRange(pages.GetPages().Select(page => page.Name));
                    }
                }
                catch (Exception)
                {
                    // Another plugin's failure: its page stays where it is
                }
            }

            return names.Distinct().ToArray();
        }
    }
}
