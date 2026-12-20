using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Data.Sqlite;

public sealed class RoomRec
{
    public string Id { get; set; } = "";
    public string MasterId { get; set; } = "";
    public string Name { get; set; } = "";
    public string Mode { get; set; } = "campaign";
    public string System { get; set; } = "D&D 2024";
    public string Description { get; set; } = "";
    public string InviteCode { get; set; } = "";
    public long GameDay { get; set; } = 1;
    public long CreatedAt { get; set; }
    public string MasterName { get; set; } = "";
    public string Role { get; set; } = "player";
}

public sealed class UserRec
{
    public string Id { get; set; } = "";
    public string Username { get; set; } = "";
    public string DisplayName { get; set; } = "";
    public string RoleHint { get; set; } = "player";
    public string? PasswordHash { get; set; }
}

/// <summary>Доступ к SQLite: открытие соединений, миграции, идемпотентный демо-сид, вспомогательные запросы.</summary>
public static class Db
{
    public static string ContentRoot = AppContext.BaseDirectory;
    public static string DbPath => Path.Combine(ContentRoot, "data", "app.db");
    public static long NowMs() => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

    public static SqliteConnection Open()
    {
        Directory.CreateDirectory(Path.GetDirectoryName(DbPath)!);
        var con = new SqliteConnection($"Data Source={DbPath};Default Timeout=10");
        con.Open();
        using var cmd = con.CreateCommand();
        cmd.CommandText = "PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 8000;";
        cmd.ExecuteNonQuery();
        return con;
    }

    public static void Init()
    {
        Directory.CreateDirectory(Path.GetDirectoryName(DbPath)!);
        using var con = Open();
        using (var cmd = con.CreateCommand())
        {
            cmd.CommandText = File.ReadAllText(FindFile("schema.sql"));
            cmd.ExecuteNonQuery();
        }

        // --- мягкие миграции существующей базы (PRAGMA table_info + ALTER TABLE) ---
        AddColumn(con, "users", "display_name", "TEXT");
        AddColumn(con, "users", "role_hint", "TEXT NOT NULL DEFAULT 'player'");
        AddColumn(con, "rooms", "system", "TEXT NOT NULL DEFAULT 'D&D 2024'");
        AddColumn(con, "rooms", "description", "TEXT NOT NULL DEFAULT ''");
        AddColumn(con, "change_log", "entity_name", "TEXT");
        AddColumn(con, "change_log", "text", "TEXT");

        // Бэкфилл старых записей: имя из логина, роль мастера — владельцам комнат без пароля.
        Exec(con, "UPDATE users SET display_name = username WHERE display_name IS NULL OR display_name = ''");
        Exec(con, "UPDATE users SET role_hint = 'master' WHERE password_hash IS NULL AND id IN (SELECT master_id FROM rooms)");
        Exec(con, "UPDATE users SET role_hint = 'player' WHERE role_hint IS NULL OR role_hint = ''");
        try
        {
            Exec(con, "CREATE UNIQUE INDEX IF NOT EXISTS ux_users_username ON users(username COLLATE NOCASE)");
        }
        catch (SqliteException ex)
        {
            Console.WriteLine("[db] уникальный индекс по username не создан (есть дубликаты в старой базе): " + ex.Message);
        }

        SeedDemo(con);

        Console.WriteLine("[db] схема накатана: " + DbPath + ", таблиц: " + Tables().Count);
    }

    private static string FindFile(string name)
    {
        var candidates = new[]
        {
            Path.Combine(ContentRoot, name),
            Path.Combine(AppContext.BaseDirectory, name)
        };
        foreach (var c in candidates) if (File.Exists(c)) return c;
        throw new FileNotFoundException("Не найден файл " + name + " (искали в " + string.Join("; ", candidates) + ")");
    }

    private static void Exec(SqliteConnection con, string sql, params (string Name, object? Value)[] args)
    {
        using var cmd = con.CreateCommand();
        cmd.CommandText = sql;
        foreach (var a in args) cmd.Parameters.AddWithValue(a.Name, a.Value ?? DBNull.Value);
        cmd.ExecuteNonQuery();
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

    private static void AddColumn(SqliteConnection con, string table, string column, string ddl)
    {
        if (HasColumn(con, table, column)) return;
        using var cmd = con.CreateCommand();
        cmd.CommandText = $"ALTER TABLE \"{table}\" ADD COLUMN \"{column}\" {ddl}";
        cmd.ExecuteNonQuery();
        Console.WriteLine($"[db] миграция: {table}.{column} добавлена");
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

    // =====================================================================
    //  Пользователи, комнаты, членство
    // =====================================================================

    public static UserRec? GetUserById(SqliteConnection con, string id)
    {
        using var cmd = con.CreateCommand();
        cmd.CommandText = "SELECT id, username, COALESCE(display_name, username, ''), COALESCE(role_hint, 'player'), password_hash FROM users WHERE id = $id";
        cmd.Parameters.AddWithValue("$id", id);
        using var rd = cmd.ExecuteReader();
        if (!rd.Read()) return null;
        return new UserRec
        {
            Id = rd.GetString(0), Username = rd.GetString(1), DisplayName = rd.GetString(2),
            RoleHint = rd.GetString(3), PasswordHash = rd.IsDBNull(4) ? null : rd.GetString(4)
        };
    }

    public static UserRec? GetUserByUsername(SqliteConnection con, string username)
    {
        using var cmd = con.CreateCommand();
        cmd.CommandText = "SELECT id, username, COALESCE(display_name, username, ''), COALESCE(role_hint, 'player'), password_hash FROM users WHERE username = $u COLLATE NOCASE LIMIT 1";
        cmd.Parameters.AddWithValue("$u", username);
        using var rd = cmd.ExecuteReader();
        if (!rd.Read()) return null;
        return new UserRec
        {
            Id = rd.GetString(0), Username = rd.GetString(1), DisplayName = rd.GetString(2),
            RoleHint = rd.GetString(3), PasswordHash = rd.IsDBNull(4) ? null : rd.GetString(4)
        };
    }

    public static bool UsernameExists(SqliteConnection con, string username, string? exceptId = null)
    {
        using var cmd = con.CreateCommand();
        cmd.CommandText = "SELECT 1 FROM users WHERE username = $u COLLATE NOCASE AND ($ex IS NULL OR id <> $ex) LIMIT 1";
        cmd.Parameters.AddWithValue("$u", username);
        cmd.Parameters.AddWithValue("$ex", (object?)exceptId ?? DBNull.Value);
        return cmd.ExecuteScalar() != null;
    }

    public static bool UserExists(SqliteConnection con, string id)
    {
        using var cmd = con.CreateCommand();
        cmd.CommandText = "SELECT 1 FROM users WHERE id = $id LIMIT 1";
        cmd.Parameters.AddWithValue("$id", id);
        return cmd.ExecuteScalar() != null;
    }

    public static string UserDisplayName(SqliteConnection con, string? userId)
    {
        if (string.IsNullOrEmpty(userId)) return "";
        using var cmd = con.CreateCommand();
        cmd.CommandText = "SELECT COALESCE(NULLIF(display_name, ''), username, '') FROM users WHERE id = $id";
        cmd.Parameters.AddWithValue("$id", userId);
        var r = cmd.ExecuteScalar();
        return r as string ?? "";
    }

    public static RoomRec? GetRoom(SqliteConnection con, string roomId)
    {
        using var cmd = con.CreateCommand();
        cmd.CommandText = @"SELECT r.id, r.master_id, r.name, r.mode, COALESCE(r.system, 'D&D 2024'), COALESCE(r.description, ''),
                                   COALESCE(r.invite_code, ''), r.game_day, r.created_at,
                                   COALESCE(NULLIF(u.display_name, ''), u.username, '')
                            FROM rooms r LEFT JOIN users u ON u.id = r.master_id WHERE r.id = $id";
        cmd.Parameters.AddWithValue("$id", roomId);
        using var rd = cmd.ExecuteReader();
        if (!rd.Read()) return null;
        return ReadRoom(rd);
    }

    private static RoomRec ReadRoom(SqliteDataReader rd) => new()
    {
        Id = rd.GetString(0), MasterId = rd.GetString(1), Name = rd.GetString(2), Mode = rd.GetString(3),
        System = rd.GetString(4), Description = rd.GetString(5), InviteCode = rd.GetString(6),
        GameDay = rd.GetInt64(7), CreatedAt = rd.GetInt64(8), MasterName = rd.GetString(9)
    };

    private const string RoomSelect = @"SELECT r.id, r.master_id, r.name, r.mode, COALESCE(r.system, 'D&D 2024'), COALESCE(r.description, ''),
                                   COALESCE(r.invite_code, ''), r.game_day, r.created_at,
                                   COALESCE(NULLIF(u.display_name, ''), u.username, ''),
                                   COALESCE((SELECT m.role FROM room_members m WHERE m.room_id = r.id AND m.user_id = $u),
                                            CASE WHEN r.master_id = $u THEN 'master' ELSE 'player' END)
                            FROM rooms r LEFT JOIN users u ON u.id = r.master_id";

    private static List<RoomRec> ReadRooms(SqliteConnection con, string sql, string userId)
    {
        using var cmd = con.CreateCommand();
        cmd.CommandText = sql;
        cmd.Parameters.AddWithValue("$u", userId);
        var list = new List<RoomRec>();
        using var rd = cmd.ExecuteReader();
        while (rd.Read())
        {
            var room = ReadRoom(rd);
            room.Role = rd.GetString(10);
            list.Add(room);
        }
        return list;
    }

    /// <summary>Комнаты, где пользователь состоит (для автовыбора после входа).</summary>
    public static List<RoomRec> ListUserRooms(SqliteConnection con, string userId)
    {
        return ReadRooms(con, RoomSelect + @"
                            WHERE EXISTS (SELECT 1 FROM room_members m WHERE m.room_id = r.id AND m.user_id = $u)
                            ORDER BY r.created_at DESC, r.rowid DESC", userId);
    }

    /// <summary>Все комнаты для общего зала: в Role — выбранная роль участника либо "guest".</summary>
    public static List<RoomRec> ListAllRooms(SqliteConnection con, string userId)
    {
        var rooms = ReadRooms(con, RoomSelect + @"
                            ORDER BY r.created_at DESC, r.rowid DESC", userId);
        foreach (var r in rooms)
        {
            r.Role = IsRoomMember(con, r.Id, userId) ? r.Role : "guest";
        }
        return rooms;
    }

    /// <summary>Фактическая роль пользователя в комнате: master / player / null (не участник).</summary>
    public static string? GetRoomRole(SqliteConnection con, string roomId, string userId)
    {
        using var cmd = con.CreateCommand();
        cmd.CommandText = "SELECT master_id FROM rooms WHERE id = $r";
        cmd.Parameters.AddWithValue("$r", roomId);
        var master = cmd.ExecuteScalar() as string;
        if (master == null) return null;
        using var m = con.CreateCommand();
        m.CommandText = "SELECT role FROM room_members WHERE room_id = $r AND user_id = $u LIMIT 1";
        m.Parameters.AddWithValue("$r", roomId);
        m.Parameters.AddWithValue("$u", userId);
        var stored = m.ExecuteScalar() as string;
        if (stored == "master" && master == userId) return "master";
        if (stored != null) return "player";
        return master == userId ? "master" : null;
    }

    /// <summary>Сохранить выбранную пользователем роль в комнате.</summary>
    public static void SetRoomRole(SqliteConnection con, string roomId, string userId, string role)
    {
        using var cmd = con.CreateCommand();
        cmd.CommandText = @"INSERT INTO room_members (room_id, user_id, role) VALUES ($r, $u, $role)
                            ON CONFLICT(room_id, user_id) DO UPDATE SET role = excluded.role";
        cmd.Parameters.AddWithValue("$r", roomId);
        cmd.Parameters.AddWithValue("$u", userId);
        cmd.Parameters.AddWithValue("$role", role);
        cmd.ExecuteNonQuery();
    }

    public static bool IsRoomMember(SqliteConnection con, string roomId, string userId)
    {
        using var cmd = con.CreateCommand();
        cmd.CommandText = "SELECT 1 FROM room_members WHERE room_id = $r AND user_id = $u LIMIT 1";
        cmd.Parameters.AddWithValue("$r", roomId);
        cmd.Parameters.AddWithValue("$u", userId);
        return cmd.ExecuteScalar() != null;
    }

    public static List<string> RoomMemberIds(SqliteConnection con, string roomId)
    {
        var list = new List<string>();
        using var cmd = con.CreateCommand();
        cmd.CommandText = "SELECT user_id FROM room_members WHERE room_id = $r";
        cmd.Parameters.AddWithValue("$r", roomId);
        using var rd = cmd.ExecuteReader();
        while (rd.Read()) list.Add(rd.GetString(0));
        return list;
    }

    public static string? GetRoomByInvite(SqliteConnection con, string invite)
    {
        using var cmd = con.CreateCommand();
        cmd.CommandText = "SELECT id FROM rooms WHERE invite_code = $c COLLATE NOCASE LIMIT 1";
        cmd.Parameters.AddWithValue("$c", invite);
        return cmd.ExecuteScalar() as string;
    }

    public static void SetSessionRoom(SqliteConnection con, string token, string? roomId, string? role, string? characterId)
    {
        using var cmd = con.CreateCommand();
        cmd.CommandText = "UPDATE auth_sessions SET room_id = $r, role = $role, character_id = $c WHERE token = $t";
        cmd.Parameters.AddWithValue("$r", (object?)roomId ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$role", (object?)role ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$c", (object?)characterId ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$t", token);
        cmd.ExecuteNonQuery();
    }

    public static void UpdateRoomGameDay(SqliteConnection con, string roomId, long day)
    {
        Exec(con, "UPDATE rooms SET game_day = $d WHERE id = $r", ("$d", day), ("$r", roomId));
    }

    public static void UpdateRoomMeta(SqliteConnection con, string roomId, string name, string description, string system, string mode)
    {
        Exec(con, "UPDATE rooms SET name = $n, description = $d, system = $s, mode = $m WHERE id = $r",
            ("$n", name), ("$d", description), ("$s", system), ("$m", mode), ("$r", roomId));
    }

    public static int CountRooms(SqliteConnection con)
    {
        using var cmd = con.CreateCommand();
        cmd.CommandText = "SELECT COUNT(*) FROM rooms";
        return Convert.ToInt32(cmd.ExecuteScalar());
    }

    // =====================================================================
    //  Демо-сид (идемпотентный: существующие данные не перезаписываются)
    // =====================================================================

    private static string EnsureDemoUser(SqliteConnection con, string preferredId, string username, string displayName, string roleHint, string password)
    {
        string? actualId = null;
        using (var cmd = con.CreateCommand())
        {
            cmd.CommandText = "SELECT id FROM users WHERE username = $u COLLATE NOCASE LIMIT 1";
            cmd.Parameters.AddWithValue("$u", username);
            actualId = cmd.ExecuteScalar() as string;
        }
        if (actualId == null)
        {
            using (var cmd = con.CreateCommand())
            {
                cmd.CommandText = "SELECT id FROM users WHERE id = $id";
                cmd.Parameters.AddWithValue("$id", preferredId);
                actualId = cmd.ExecuteScalar() as string;
            }
        }
        var hash = Auth.HashPassword(password);
        if (actualId == null)
        {
            actualId = preferredId;
            Exec(con, "INSERT INTO users (id, username, password_hash, display_name, role_hint, created_at) VALUES ($id, $u, $h, $d, $r, $now)",
                ("$id", actualId), ("$u", username), ("$h", hash), ("$d", displayName), ("$r", roleHint), ("$now", NowMs()));
        }
        else
        {
            // Демо-пароли детерминированы: гарантируем вход в демо-аккаунты.
            Exec(con, "UPDATE users SET password_hash = $h, display_name = $d, role_hint = $r WHERE id = $id",
                ("$h", hash), ("$d", displayName), ("$r", roleHint), ("$id", actualId));
        }
        return actualId;
    }

    private static void SeedDemo(SqliteConnection con)
    {
        var masterId = EnsureDemoUser(con, "u-master", "master", "Мастер", "master", "master123");
        var playerId = EnsureDemoUser(con, "u-player", "player", "Эйра", "player", "player123");
        var torinId = EnsureDemoUser(con, "u-torin", "torin", "Торин", "player", "player123");
        var lielId = EnsureDemoUser(con, "u-liel", "liel", "Лиэль", "player", "player123");
        var osvaldId = EnsureDemoUser(con, "u-osvald", "osvald", "Освальд", "player", "player123");
        var ownerMap = new Dictionary<string, string>
        {
            ["u-player"] = playerId, ["u-torin"] = torinId, ["u-liel"] = lielId, ["u-osvald"] = osvaldId
        };

        const string demoRoomId = "demo-campaign";
        const string demoInvite = "DND2024";

        JsonObject? seed = null;
        try
        {
            var seedPath = Path.Combine(ContentRoot, "seed-demo.json");
            if (!File.Exists(seedPath)) seedPath = Path.Combine(AppContext.BaseDirectory, "seed-demo.json");
            if (File.Exists(seedPath)) seed = JsonNode.Parse(File.ReadAllText(seedPath, Encoding.UTF8)) as JsonObject;
            else Console.WriteLine("[seed] seed-demo.json не найден — демо-комната будет создана с пустым состоянием");
        }
        catch (Exception ex)
        {
            Console.WriteLine("[seed] не удалось прочитать seed-demo.json: " + ex.Message);
        }

        var seedRoom = (seed?["rooms"] as JsonArray)?.OfType<JsonObject>().FirstOrDefault();
        var existingRoom = GetRoom(con, demoRoomId);
        if (existingRoom == null)
        {
            string invite = demoInvite;
            if (GetRoomByInvite(con, invite) != null) invite = NewInviteCode(con);
            var name = J.S(seedRoom?["name"], "Проклятие Чёрного Кургана");
            var system = J.S(seedRoom?["system"], "D&D 2024");
            var description = J.S(seedRoom?["description"], "");
            var gameDay = Math.Max(1, J.L(seed?["gameDay"], 1));
            Exec(con, @"INSERT INTO rooms (id, master_id, name, mode, invite_code, game_day, settings_json, system, description, created_at)
                        VALUES ($id, $m, $n, 'campaign', $inv, $gd, '{}', $sys, $desc, $now)",
                ("$id", demoRoomId), ("$m", masterId), ("$n", name), ("$inv", invite), ("$gd", gameDay),
                ("$sys", system), ("$desc", description), ("$now", NowMs()));
            Console.WriteLine($"[seed] демо-комната создана: {demoRoomId}, инвайт {invite}");
        }
        else if (string.IsNullOrEmpty(existingRoom.InviteCode) && GetRoomByInvite(con, demoInvite) == null)
        {
            Exec(con, "UPDATE rooms SET invite_code = $c WHERE id = $id", ("$c", demoInvite), ("$id", demoRoomId));
        }

        var room = GetRoom(con, demoRoomId)!;
        // Мастер — только фактический владелец комнаты.
        if (room.MasterId == masterId)
            Exec(con, "INSERT OR IGNORE INTO room_members (room_id, user_id, role) VALUES ($r, $u, 'master')", ("$r", demoRoomId), ("$u", masterId));
        foreach (var uid in new[] { playerId, torinId, lielId, osvaldId })
            Exec(con, "INSERT OR IGNORE INTO room_members (room_id, user_id, role) VALUES ($r, $u, 'player')", ("$r", demoRoomId), ("$u", uid));

        // Состояние: только если его ещё нет (не затираем существующие данные при рестарте).
        JsonObject? state = null;
        using (var check = con.CreateCommand())
        {
            check.CommandText = "SELECT 1 FROM room_states WHERE room_id = $r";
            check.Parameters.AddWithValue("$r", demoRoomId);
            if (check.ExecuteScalar() == null)
            {
                if (seed != null)
                {
                    state = (JsonObject)seed.DeepClone();
                    state["v"] = 13;
                    state["activeRoom"] = demoRoomId;
                    state["gameDay"] = room.GameDay;
                    if (state["rooms"] is JsonArray rooms && rooms.Count > 0 && rooms[0] is JsonObject re)
                    {
                        re["id"] = demoRoomId;
                        re["name"] = room.Name;
                        re["mode"] = room.Mode;
                        re["system"] = room.System;
                        re["description"] = room.Description;
                        re["inviteCode"] = room.InviteCode;
                        re["gameDay"] = room.GameDay;
                        if (re["players"] == null) re["players"] = 4;
                    }
                    // Актуальные id демо-пользователей (на случай, если логин уже был занят другим id).
                    foreach (var c in J.Arr(state["chars"]).OfType<JsonObject>())
                    {
                        var oldOwner = J.S(c["ownerId"]);
                        if (ownerMap.TryGetValue(oldOwner, out var actual)) c["ownerId"] = actual;
                    }
                    state = StateService.ShapeLoaded(state, room);
                    Exec(con, "INSERT INTO room_states (room_id, data_json, version, updated_at) VALUES ($r, $j, 1, $now)",
                        ("$r", demoRoomId), ("$j", state.ToJsonString(J.Opts)), ("$now", NowMs()));
                    Console.WriteLine("[seed] состояние демо-комнаты загружено из seed-demo.json");
                }
                else
                {
                    state = StateService.BuildInitialState(room);
                    Exec(con, "INSERT INTO room_states (room_id, data_json, version, updated_at) VALUES ($r, $j, 1, $now)",
                        ("$r", demoRoomId), ("$j", state.ToJsonString(J.Opts)), ("$now", NowMs()));
                }
            }
        }
        if (state == null)
        {
            using var cmd = con.CreateCommand();
            cmd.CommandText = "SELECT data_json FROM room_states WHERE room_id = $r";
            cmd.Parameters.AddWithValue("$r", demoRoomId);
            try { state = JsonNode.Parse(cmd.ExecuteScalar() as string ?? "{}") as JsonObject; } catch { state = null; }
        }
        if (state != null) EnsureCharacterRows(con, demoRoomId, state);
    }

    public static string NewInviteCode(SqliteConnection con)
    {
        const string alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
        for (int attempt = 0; attempt < 50; attempt++)
        {
            var sb = new StringBuilder();
            for (int i = 0; i < 8; i++) sb.Append(alphabet[RandomNumberGenerator.GetInt32(alphabet.Length)]);
            var code = sb.ToString();
            if (GetRoomByInvite(con, code) == null) return code;
        }
        return "R" + Convert.ToHexString(RandomNumberGenerator.GetBytes(5));
    }

    // =====================================================================
    //  Зеркалирование персонажей/событий в реляционные таблицы (для FK change_log/rolls/event_draws)
    // =====================================================================

    /// <summary>Гарантирует строки characters для всех PC и существ из state (нужно для FK change_log.target_character_id и rolls.character_id).</summary>
    public static void EnsureCharacterRows(SqliteConnection con, string roomId, JsonObject state)
    {
        var now = NowMs();
        var ownerCache = new Dictionary<string, bool>();
        bool OwnerOk(string? id)
        {
            if (string.IsNullOrEmpty(id)) return false;
            if (!ownerCache.TryGetValue(id, out var ok)) { ok = UserExists(con, id); ownerCache[id] = ok; }
            return ok;
        }

        void Upsert(JsonObject c, string kind, bool pc)
        {
            var id = J.S(c["id"]);
            if (id.Length == 0) return;
            var owner = J.S(c["ownerId"]);
            string? ownerId = pc && OwnerOk(owner) ? owner : null;
            var level = Math.Max(1, J.I(c["level"], 1));
            var hpMax = Math.Max(0, J.I(c["hpMax"], 10));
            var hpCur = J.I(c["hpCur"], hpMax);
            var ac = J.I(c["ac"], 10);
            var speed = J.I(c["speed"], 30);
            var size = J.S(c["size"], "medium");
            string? img = c["img"] is JsonValue iv && iv.TryGetValue<string>(out var imgs) ? imgs : null;
            using var cmd = con.CreateCommand();
            cmd.CommandText = @"INSERT OR IGNORE INTO characters
                (id, room_id, owner_id, kind, name, image_path, level, hp_current, hp_max, ac, speed, size,
                 money_json, stats_json, combat_json, defenses_json, hit_dice_json, resources_json,
                 edit_locked, version, created_at, updated_at)
                VALUES ($id, $room, $owner, $kind, $name, $img, $level, $hp, $hpmax, $ac, $speed, $size,
                 $money, $stats, $combat, $def, $hd, $res, 1, 0, $now, $now)";
            cmd.Parameters.AddWithValue("$id", id);
            cmd.Parameters.AddWithValue("$room", roomId);
            cmd.Parameters.AddWithValue("$owner", (object?)ownerId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("$kind", kind);
            cmd.Parameters.AddWithValue("$name", J.S(c["name"], "Без имени"));
            cmd.Parameters.AddWithValue("$img", (object?)img ?? DBNull.Value);
            cmd.Parameters.AddWithValue("$level", level);
            cmd.Parameters.AddWithValue("$hp", hpCur);
            cmd.Parameters.AddWithValue("$hpmax", hpMax);
            cmd.Parameters.AddWithValue("$ac", ac);
            cmd.Parameters.AddWithValue("$speed", speed);
            cmd.Parameters.AddWithValue("$size", size);
            cmd.Parameters.AddWithValue("$money", (c["coins"]?.ToJsonString(J.Opts)) ?? "{}");
            cmd.Parameters.AddWithValue("$stats", (c["abilities"]?.ToJsonString(J.Opts)) ?? "{}");
            cmd.Parameters.AddWithValue("$combat", (c["combat"]?.ToJsonString(J.Opts)) ?? "{}");
            cmd.Parameters.AddWithValue("$def", (c["defenses"]?.ToJsonString(J.Opts)) ?? "{}");
            cmd.Parameters.AddWithValue("$hd", J.S(c["hitDice"], ""));
            cmd.Parameters.AddWithValue("$res", "[]");
            cmd.Parameters.AddWithValue("$now", now);
            cmd.ExecuteNonQuery();
        }

        foreach (var c in J.Arr(state["chars"]).OfType<JsonObject>()) Upsert(c, "pc", true);
        foreach (var b in J.Arr(state["bestiary"]).OfType<JsonObject>())
        {
            var kindRaw = J.S(b["kind"]).ToLowerInvariant();
            var kind = kindRaw == "npc" || kindRaw == "нпс" ? "npc" : "creature";
            Upsert(b, kind, false);
        }
    }

    /// <summary>Создаёт/находит реляционные категорию и событие для event_draws (FK) и возвращает id события в таблице events.</summary>
    public static string EnsureEventEntities(SqliteConnection con, string roomId, JsonObject state, JsonObject ev)
    {
        var catId = J.S(ev["cat"], "general");
        var evId = J.S(ev["id"]);
        var cats = J.Arr(J.Obj(state["events"])["cats"]).OfType<JsonObject>();
        var catName = cats.FirstOrDefault(c => J.S(c["id"]) == catId)?["name"] is JsonNode n ? J.S(n, catId) : catId;
        bool scoped = roomId != "demo-campaign";
        var relCat = scoped ? roomId + ":" + catId : catId;
        var relEv = scoped ? roomId + ":" + evId : evId;

        using (var cmd = con.CreateCommand())
        {
            cmd.CommandText = "INSERT OR IGNORE INTO event_categories (id, room_id, name) VALUES ($id, $room, $name)";
            cmd.Parameters.AddWithValue("$id", relCat);
            cmd.Parameters.AddWithValue("$room", roomId);
            cmd.Parameters.AddWithValue("$name", catName);
            cmd.ExecuteNonQuery();
        }
        using (var cmd = con.CreateCommand())
        {
            cmd.CommandText = "INSERT OR IGNORE INTO events (id, category_id, title, description, payload_json) VALUES ($id, $cat, $title, $desc, $payload)";
            cmd.Parameters.AddWithValue("$id", relEv);
            cmd.Parameters.AddWithValue("$cat", relCat);
            cmd.Parameters.AddWithValue("$title", J.S(ev["title"], "Событие"));
            cmd.Parameters.AddWithValue("$desc", J.S(ev["desc"], ""));
            cmd.Parameters.AddWithValue("$payload", ev.ToJsonString(J.Opts));
            cmd.ExecuteNonQuery();
        }
        return relEv;
    }
}
