using System.IO;
using System.Text.Json;

namespace DndDesktop.Services;

public sealed class DesktopSettings
{
    public string? LastServerUrl { get; set; }
}

public static class DesktopSettingsStore
{
    private static readonly JsonSerializerOptions Options = new()
    {
        WriteIndented = true,
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true
    };

    public static DesktopSettings Load()
    {
        try
        {
            if (!File.Exists(DesktopPaths.SettingsFile)) return new DesktopSettings();
            var json = File.ReadAllText(DesktopPaths.SettingsFile);
            return JsonSerializer.Deserialize<DesktopSettings>(json, Options) ?? new DesktopSettings();
        }
        catch
        {

            return new DesktopSettings();
        }
    }

    public static void Save(DesktopSettings settings)
    {
        Directory.CreateDirectory(DesktopPaths.DataDirectory);
        File.WriteAllText(DesktopPaths.SettingsFile, JsonSerializer.Serialize(settings, Options));
    }
}
