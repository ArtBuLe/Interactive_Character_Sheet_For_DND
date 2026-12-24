using System.Globalization;
using System.Text.Json.Nodes;

namespace DndDesktop.Services;


public static class Jx
{
    public static string S(JsonNode? node, string fallback = "")
    {
        if (node is null) return fallback;
        if (node is JsonValue value)
        {
            if (value.TryGetValue<string>(out var s)) return s ?? fallback;
            if (value.TryGetValue<bool>(out var b)) return b ? "true" : "false";
            if (value.TryGetValue<long>(out var l)) return l.ToString(CultureInfo.InvariantCulture);
            if (value.TryGetValue<double>(out var d)) return d.ToString(CultureInfo.InvariantCulture);
            return value.ToJsonString().Trim('"');
        }
        return fallback;
    }

    public static int I(JsonNode? node, int fallback = 0)
    {
        if (node is JsonValue value)
        {
            if (value.TryGetValue<int>(out var i)) return i;
            if (value.TryGetValue<long>(out var l)) return (int)l;
            if (value.TryGetValue<double>(out var d)) return (int)Math.Round(d);
            if (value.TryGetValue<string>(out var s) && int.TryParse(s, out var p)) return p;
        }
        return fallback;
    }

    public static long L(JsonNode? node, long fallback = 0)
    {
        if (node is JsonValue value)
        {
            if (value.TryGetValue<long>(out var l)) return l;
            if (value.TryGetValue<int>(out var i)) return i;
            if (value.TryGetValue<double>(out var d)) return (long)Math.Round(d);
            if (value.TryGetValue<string>(out var s) && long.TryParse(s, out var p)) return p;
        }
        return fallback;
    }

    public static double D(JsonNode? node, double fallback = 0)
    {
        if (node is JsonValue value)
        {
            if (value.TryGetValue<double>(out var d)) return d;
            if (value.TryGetValue<long>(out var l)) return l;
            if (value.TryGetValue<int>(out var i)) return i;
            if (value.TryGetValue<string>(out var s) && double.TryParse(s, NumberStyles.Float, CultureInfo.InvariantCulture, out var p)) return p;
        }
        return fallback;
    }

    public static bool B(JsonNode? node, bool fallback = false)
    {
        if (node is JsonValue value)
        {
            if (value.TryGetValue<bool>(out var b)) return b;
            if (value.TryGetValue<long>(out var l)) return l != 0;
            if (value.TryGetValue<int>(out var i)) return i != 0;
            if (value.TryGetValue<string>(out var s)) return s.Equals("true", StringComparison.OrdinalIgnoreCase) || s == "1";
        }
        return fallback;
    }

    public static JsonObject O(JsonNode? node) => node as JsonObject ?? new JsonObject();
    public static JsonArray A(JsonNode? node) => node as JsonArray ?? new JsonArray();
    public static IEnumerable<JsonObject> Objects(JsonNode? node) => A(node).OfType<JsonObject>();

    public static JsonObject? ById(JsonNode? array, string id) =>
        Objects(array).FirstOrDefault(o => S(o["id"]) == id);

    public static string NumText(double value) =>
        Math.Abs(value - Math.Round(value)) < 0.0001
            ? ((long)Math.Round(value)).ToString(CultureInfo.InvariantCulture)
            : value.ToString("0.##", CultureInfo.InvariantCulture);

    public static int Modifier(int score) => (int)Math.Floor((score - 10) / 2.0);
    public static string Signed(int value) => value >= 0 ? "+" + value.ToString(CultureInfo.InvariantCulture) : value.ToString(CultureInfo.InvariantCulture);

    public static JsonArray StringsToArray(IEnumerable<string> values)
    {
        var arr = new JsonArray();
        foreach (var v in values) arr.Add(v);
        return arr;
    }

    public static string CoinsText(JsonNode? coins)
    {
        var c = O(coins);
        var parts = new List<string>();
        void Add(string key, string shortName)
        {
            var value = I(c[key]);
            if (value != 0) parts.Add(value + " " + shortName);
        }
        Add("pp", "пм");
        Add("gp", "зм");
        Add("ep", "эм");
        Add("sp", "см");
        Add("cp", "мм");
        return parts.Count == 0 ? "0 зм" : string.Join(" · ", parts);
    }
}
