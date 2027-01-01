using System.Reflection;
using System.Text.RegularExpressions;
using Jellyfin.Plugin.CustomTabs.Configuration;
using Jellyfin.Plugin.CustomTabs.Model;

namespace Jellyfin.Plugin.CustomTabs.Helpers
{
    public static class TransformationPatches
    {
        private const int TabPlaceStep = 20;

        public static string IndexHtml(PatchRequestPayload payload)
        {
            // Only a link to the script, so browsers can keep it until it changes.
            // Relative, because the server can have a base URL. Not deferred: it
            // has to hide the unfinished header before Jellyfin draws it.
            return payload.Contents!.Replace("</body>", $"<script src=\"../{TabsScript.Path}?v={TabsScript.Version}\"></script></body>", StringComparison.Ordinal);
        }

        public static string HomeHtmlChunk(PatchRequestPayload payload)
        {
            string buffer = payload.Contents!;
            {
                Stream stream = Assembly.GetExecutingAssembly()
                    .GetManifestResourceStream($"{typeof(CustomTabsPlugin).Namespace}.Inject.tabTemplate.html")!;
                using TextReader reader = new StreamReader(stream);

                string tabTemplate = reader.ReadToEnd();
                string finalReplacement = "";
                // Anyone can fetch this file before signing in, so it must not
                // show how many tabs there are: always the same number of empty
                // places (more only in whole steps).
                int enabledTabCount = CustomTabsPlugin.Instance.Configuration.GetEnabledTabs().Length;
                int places = Math.Max(1, (enabledTabCount + TabPlaceStep - 1) / TabPlaceStep) * TabPlaceStep;
                for (int i = 0; i < places; ++i)
                {
                    finalReplacement += tabTemplate
                        .Replace("{{tab_id}}", $"customTab_{i}")
                        .Replace("{{tab_index}}", $"{i + 2}")
                        .Replace("{{tab_content}}", "");
                }

                finalReplacement = finalReplacement
                    .Replace("$", "$$")
                    .Replace("'undefined'", "\\'undefined\\'");
                
                buffer = Regex.Replace(buffer, "(id=\"favoritesTab\" data-index=\"1\"> <div class=\"sections\"></div> </div>)", $"$1{finalReplacement}");
            }

            return buffer;
        }

        public static string MainBundle(PatchRequestPayload payload)
        {
            string replacementText =
                "window.PlaybackManager=this.playbackManager;console.log(\"PlaybackManager is now globally available:\",window.PlaybackManager);";
            
            string regex = Regex.Replace(payload.Contents!, @"(this\.playbackManager=e,)", $"$1{replacementText}");

            return regex;
        }
    }
}