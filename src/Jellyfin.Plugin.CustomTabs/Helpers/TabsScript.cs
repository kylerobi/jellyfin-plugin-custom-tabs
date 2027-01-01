using System.IO.Compression;
using System.Security.Cryptography;

namespace Jellyfin.Plugin.CustomTabs.Helpers
{
    /// <summary>The script that draws the tabs and menus, as browsers download it.</summary>
    public static class TabsScript
    {
        public const string Path = "CustomTabs/tabs.js";

        public static readonly byte[] Content = Read();

        public static readonly byte[] Compressed = Compress(Content);

        /// <summary>Changes whenever the script does, also between builds with the same version number.</summary>
        public static readonly string Version = Convert.ToHexString(SHA256.HashData(Content))[..16].ToLowerInvariant();

        private static byte[] Read()
        {
            using Stream stream = typeof(CustomTabsPlugin).Assembly
                .GetManifestResourceStream($"{typeof(CustomTabsPlugin).Namespace}.Inject.addCustomTabs.js")!;
            using MemoryStream copy = new MemoryStream();
            stream.CopyTo(copy);
            return copy.ToArray();
        }

        private static byte[] Compress(byte[] content)
        {
            using MemoryStream output = new MemoryStream();
            using (GZipStream gzip = new GZipStream(output, CompressionLevel.SmallestSize, true))
            {
                gzip.Write(content);
            }

            return output.ToArray();
        }
    }
}
