using System.Xml;
using System.Xml.Serialization;
using Jellyfin.Plugin.CustomTabs.Configuration;

namespace Jellyfin.Plugin.CustomTabs.Helpers
{
    // Reads and writes this plugin's settings. Jellyfin's own way loses them
    // when two versions of a plugin are loaded at once: it keeps one serializer
    // per class name, which fails for the second version, and by then the file
    // is already emptied. It also starts with empty settings, and saves those,
    // when the file can't be read for any reason.
    internal sealed class SettingsFile
    {
        private static readonly XmlSerializer s_serializer = new XmlSerializer(typeof(PluginConfiguration));

        private readonly object m_lock = new object();

        private readonly string m_path;

        internal SettingsFile(string path)
        {
            m_path = path;
        }

        // Copies from the last starts at which the settings had changed
        private string Copy => m_path + ".bak";

        private string OlderCopy => m_path + ".bak2";

        internal string? Problem { get; private set; }

        // Null when there are no settings yet
        internal PluginConfiguration? Load()
        {
            lock (m_lock)
            {
                if (!File.Exists(m_path))
                {
                    return null;
                }

                try
                {
                    PluginConfiguration config = Read(m_path);
                    KeepCopy();
                    return config;
                }
                catch (Exception ex) when (IsUnreadable(ex))
                {
                    Problem = "The settings file couldn't be read: " + ex.Message;
                }

                // Kept, in case there is something in it to save by hand
                TryCopy(m_path, m_path + ".damaged");
                foreach (string copy in new[] { Copy, OlderCopy })
                {
                    try
                    {
                        PluginConfiguration config = Read(copy);
                        Problem += " A copy of the settings from an earlier start is used instead.";
                        return config;
                    }
                    catch (Exception ex) when (IsUnreadable(ex))
                    {
                        // the next one, or empty settings
                    }
                }

                return null;
            }
        }

        // The file is only replaced once the new one is complete
        internal void Save(PluginConfiguration config)
        {
            lock (m_lock)
            {
                using MemoryStream content = new MemoryStream();
                using (XmlWriter writer = XmlWriter.Create(content, new XmlWriterSettings { Indent = true, CheckCharacters = false }))
                {
                    s_serializer.Serialize(writer, config);
                }

                Directory.CreateDirectory(Path.GetDirectoryName(m_path)!);
                string temporary = m_path + ".new";
                File.WriteAllBytes(temporary, content.ToArray());
                File.Move(temporary, m_path, true);
            }
        }

        private static bool IsUnreadable(Exception ex) =>
            ex is IOException or UnauthorizedAccessException or XmlException or InvalidOperationException;

        private static PluginConfiguration Read(string path)
        {
            using XmlReader reader = XmlReader.Create(path, new XmlReaderSettings { CheckCharacters = false });
            return (PluginConfiguration)s_serializer.Deserialize(reader)!;
        }

        private void KeepCopy()
        {
            if (File.Exists(Copy))
            {
                if (File.ReadAllBytes(Copy).AsSpan().SequenceEqual(File.ReadAllBytes(m_path)))
                {
                    return;
                }

                TryCopy(Copy, OlderCopy);
            }

            TryCopy(m_path, Copy);
        }

        private static void TryCopy(string from, string to)
        {
            try
            {
                File.Copy(from, to, true);
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                // a copy is only a safety net
            }
        }
    }
}
