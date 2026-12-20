using Microsoft.Data.Sqlite;

public static class Db
{
    private const string Path = "data/app.db";

    public static SqliteConnection Open()
    {
        var con = new SqliteConnection($"Data Source={Path}");
        con.Open();
        using var cmd = con.CreateCommand();
        cmd.CommandText = "PRAGMA foreign_keys = ON;";
        cmd.ExecuteNonQuery();
        return con;
    }

    public static void Init()
    {
        Directory.CreateDirectory("data");
        using var con = Open();
        using var cmd = con.CreateCommand();
        cmd.CommandText = File.ReadAllText("schema.sql");
        cmd.ExecuteNonQuery();

        if (!HasColumn(con, "shops", "description"))
        {
            using var alter = con.CreateCommand();
            alter.CommandText = "ALTER TABLE shops ADD COLUMN description TEXT";
            alter.ExecuteNonQuery();
        }

        Console.WriteLine("[db] схема накатана, таблиц: " + Tables().Count);
        foreach (var t in Tables()) Console.WriteLine("  - " + t);
    }

    private static bool HasColumn(SqliteConnection con, string table, string column)
    {
        using var cmd = con.CreateCommand();
        cmd.CommandText = $"PRAGMA table_info(\"{table}\")";
        using var rd = cmd.ExecuteReader();
        while (rd.Read())
            if (string.Equals(rd.GetString(1), column, StringComparison.OrdinalIgnoreCase)) return true;
        return false;
    }

    public static List<string> Tables()
    {
        using var con = Open();
        using var cmd = con.CreateCommand();
        cmd.CommandText = "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name";
        using var rd = cmd.ExecuteReader();
        var list = new List<string>();
        while (rd.Read()) list.Add(rd.GetString(0));
        return list;
    }
}