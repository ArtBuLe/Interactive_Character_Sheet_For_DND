using System.IO;

namespace DndDesktop.Services;


public static class DesktopPaths
{
    public static string DataDirectory
    {
        get
        {
            var custom = Environment.GetEnvironmentVariable("DND_DESKTOP_DATA_DIR");
            if (!string.IsNullOrWhiteSpace(custom)) return custom;
            return Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "DungeonMasterShort",
                "PlayerDesktop");
        }
    }

    public static string SettingsFile => Path.Combine(DataDirectory, "settings.json");
}
