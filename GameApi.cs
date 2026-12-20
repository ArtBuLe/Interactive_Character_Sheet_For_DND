using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Data.Sqlite;

/// <summary>
/// API для локальной игры: страницы берут и сохраняют данные в таблицах app.db.
/// Есть локальный пользователь; активные комната и персонаж выбираются на экране входа.
/// </summary>
public static class GameApi
{
    public const string UserId = "local-user";
    public const string DefaultRoomId = "local-room";
    public const string DefaultCharacterId = "local-pc";

    // Активный контекст текущей локальной сессии. Меняется через /api/session/*.
    public static string RoomId { get; set; } = DefaultRoomId;
    public static string CharacterId { get; set; } = DefaultCharacterId;

    private static string SceneId => RoomId == DefaultRoomId ? "local-scene" : "scene-" + RoomId;
    private static string BattleId => RoomId == DefaultRoomId ? "local-battle" : "battle-" + RoomId;

    private static readonly CultureInfo Inv = CultureInfo.InvariantCulture;

    public static void EnsureDefaults()
    {
        using var con = Db.Open();
        using var tx = con.BeginTransaction();
        var now = Now();

        Exec(con, tx,
            "INSERT OR IGNORE INTO users (id, username, created_at) VALUES ($id, $name, $now)",
            ("$id", UserId), ("$name", "Локальный игрок"), ("$now", now));

        Exec(con, tx,
            @"INSERT OR IGNORE INTO rooms (id, master_id, name, mode, invite_code, game_day, settings_json, created_at)
              VALUES ($id, $master, $name, 'campaign', NULL, 1, '{}', $now)",
            ("$id", DefaultRoomId), ("$master", UserId), ("$name", "Локальная партия"), ("$now", now));

        Exec(con, tx,
            "INSERT OR IGNORE INTO room_members (room_id, user_id, role) VALUES ($room, $user, 'master')",
            ("$room", DefaultRoomId), ("$user", UserId));

        Exec(con, tx,
            @"INSERT OR IGNORE INTO characters
                (id, room_id, owner_id, kind, name, image_path, money_json, stats_json, resources_json, created_at, updated_at)
              VALUES ($id, $room, $owner, 'pc', $name, NULL, $money, '{}', $resources, $now, $now)",
            ("$id", DefaultCharacterId), ("$room", DefaultRoomId), ("$owner", UserId), ("$name", "Новый персонаж"),
            ("$money", "{\"pp\":5,\"gp\":150,\"sp\":50,\"cp\":200}"),
            ("$resources", "{\"spellState\":{\"prepared\":[],\"notes\":{}},\"diceLog\":[]}"),
            ("$now", now));

        tx.Commit();
    }

    public static void Map(WebApplication app)
    {
        app.MapGet("/api/login/rooms", ListLoginRooms);
        app.MapPost("/api/login/rooms", CreateLoginRoom);
        app.MapGet("/api/login/rooms/{roomId}/characters", ListLoginCharacters);
        app.MapPost("/api/login/rooms/{roomId}/characters", CreateLoginCharacter);
        app.MapPost("/api/session/room", SelectSessionRoom);
        app.MapPost("/api/session/character", SelectSessionCharacter);
        app.MapGet("/api/sheet", GetSheet);
        app.MapPut("/api/sheet", PutSheet);
        app.MapGet("/api/quests", GetQuests);
        app.MapPut("/api/quests", PutQuests);
        app.MapGet("/api/factions", GetFactions);
        app.MapPut("/api/factions", PutFactions);
        app.MapGet("/api/shops", GetShops);
        app.MapPut("/api/shops", PutShops);
        app.MapPost("/api/shops/buy", BuyShopItem);
        app.MapGet("/api/battle", GetBattle);
        app.MapPut("/api/battle", PutBattle);
    }

    // ====================== Вход: комнаты и персонажи ======================

    private static IResult ListLoginRooms()
    {
        using var con = Db.Open();
        var rooms = new JsonArray();
        foreach (var roomId in UserRoomIds(con, null))
        {
            var info = BuildRoomInfo(con, null, roomId);
            if (info != null) rooms.Add(info);
        }
        return Results.Json(new { rooms });
    }

    private static IResult CreateLoginRoom(JsonElement body)
    {
        if (body.ValueKind != JsonValueKind.Object) return BadRequest("Ожидался JSON-объект.");
        var name = EStr(body, "name").Trim();
        if (name.Length == 0) return BadRequest("Введите название кампании.");
        if (name.Length > 80) name = name[..80];
        var mode = EStr(body, "mode");
        if (mode != "campaign" && mode != "oneshot") mode = "campaign";
        var description = EStr(body, "description").Trim();
        if (description.Length > 300) description = description[..300];

        var id = NewId("room");
        var now = Now();
        var settings = new JsonObject { ["description"] = description };
        using var con = Db.Open();
        using var tx = con.BeginTransaction();
        Exec(con, tx,
            @"INSERT INTO rooms (id, master_id, name, mode, invite_code, game_day, settings_json, created_at)
              VALUES ($id, $master, $name, $mode, NULL, 1, $settings, $now)",
            ("$id", id), ("$master", UserId), ("$name", name), ("$mode", mode),
            ("$settings", settings.ToJsonString()), ("$now", now));
        Exec(con, tx,
            "INSERT INTO room_members (room_id, user_id, role) VALUES ($room, $user, 'master')",
            ("$room", id), ("$user", UserId));
        tx.Commit();
        return Results.Json(new { ok = true, room = BuildRoomInfo(con, null, id) });
    }

    private static IResult ListLoginCharacters(string roomId)
    {
        using var con = Db.Open();
        var room = BuildRoomInfo(con, null, roomId);
        if (room == null) return Results.NotFound(new { error = "Комната не найдена." });
        var characters = new JsonArray();
        foreach (var id in PcIds(con, null, roomId))
        {
            var character = BuildCharacterInfo(con, null, id);
            if (character != null) characters.Add(character);
        }
        return Results.Json(new { room, characters });
    }

    private static IResult CreateLoginCharacter(string roomId, JsonElement body)
    {
        if (body.ValueKind != JsonValueKind.Object) return BadRequest("Ожидался JSON-объект.");
        using var con = Db.Open();
        if (BuildRoomInfo(con, null, roomId) == null) return Results.NotFound(new { error = "Комната не найдена." });
        var name = EStr(body, "name").Trim();
        if (name.Length == 0) name = "Новый персонаж";
        if (name.Length > 80) name = name[..80];
        var id = NewId("pc");
        var now = Now();
        using var tx = con.BeginTransaction();
        Exec(con, tx,
            @"INSERT INTO characters
                (id, room_id, owner_id, kind, name, level, hp_current, hp_max, ac, speed, size,
                 money_json, stats_json, resources_json, created_at, updated_at)
              VALUES ($id, $room, $owner, 'pc', $name, 1, 10, 10, 10, 30, 'medium',
                      $money, '{}', $resources, $now, $now)",
            ("$id", id), ("$room", roomId), ("$owner", UserId), ("$name", name),
            ("$money", "{\"pp\":5,\"gp\":150,\"sp\":50,\"cp\":200}"),
            ("$resources", "{\"spellState\":{\"prepared\":[],\"notes\":{}},\"diceLog\":[]}"),
            ("$now", now));
        tx.Commit();
        return Results.Json(new { ok = true, character = BuildCharacterInfo(con, null, id) });
    }

    private static IResult SelectSessionRoom(JsonElement body)
    {
        if (body.ValueKind != JsonValueKind.Object) return BadRequest("Ожидался JSON-объект.");
        var roomId = EStr(body, "roomId").Trim();
        if (roomId.Length == 0) return BadRequest("Не указана комната.");
        using var con = Db.Open();
        if (BuildRoomInfo(con, null, roomId) == null) return Results.NotFound(new { error = "Комната не найдена." });

        lock (SessionLock)
        {
            RoomId = roomId;
            var currentRoom = CharacterId.Length == 0 ? null :
                Scalar(con, null, "SELECT room_id FROM characters WHERE id=$id AND kind='pc'", ("$id", CharacterId)) as string;
            if (currentRoom != roomId)
                CharacterId = PcIds(con, null, roomId).FirstOrDefault() ?? "";
        }
        return Results.Json(new { ok = true, roomId = RoomId, characterId = CharacterId });
    }

    private static IResult SelectSessionCharacter(JsonElement body)
    {
        if (body.ValueKind != JsonValueKind.Object) return BadRequest("Ожидался JSON-объект.");
        var characterId = EStr(body, "characterId").Trim();
        if (characterId.Length == 0) return BadRequest("Не указан персонаж.");
        using var con = Db.Open();
        string? roomId = null;
        using (var cmd = con.CreateCommand())
        {
            cmd.CommandText = "SELECT room_id FROM characters WHERE id=$id AND kind='pc'";
            cmd.Parameters.AddWithValue("$id", characterId);
            using var rd = cmd.ExecuteReader();
            if (rd.Read()) roomId = rd.GetString(0);
        }
        if (roomId == null) return Results.NotFound(new { error = "Персонаж не найден." });
        lock (SessionLock)
        {
            RoomId = roomId;
            CharacterId = characterId;
        }
        return Results.Json(new { ok = true, roomId, characterId });
    }

    private static readonly object SessionLock = new();

    private static List<string> UserRoomIds(SqliteConnection con, SqliteTransaction? tx)
    {
        var ids = new List<string>();
        using var cmd = con.CreateCommand();
        if (tx != null) cmd.Transaction = tx;
        cmd.CommandText = @"SELECT r.id FROM rooms r
            WHERE r.master_id=$user OR EXISTS (
                SELECT 1 FROM room_members m WHERE m.room_id=r.id AND m.user_id=$user)
            ORDER BY r.created_at DESC, r.rowid DESC";
        cmd.Parameters.AddWithValue("$user", UserId);
        using var rd = cmd.ExecuteReader();
        while (rd.Read()) ids.Add(rd.GetString(0));
        return ids;
    }

    private static List<string> PcIds(SqliteConnection con, SqliteTransaction? tx, string roomId)
    {
        var ids = new List<string>();
        using var cmd = con.CreateCommand();
        if (tx != null) cmd.Transaction = tx;
        cmd.CommandText = "SELECT id FROM characters WHERE room_id=$room AND kind='pc' ORDER BY created_at, rowid";
        cmd.Parameters.AddWithValue("$room", roomId);
        using var rd = cmd.ExecuteReader();
        while (rd.Read()) ids.Add(rd.GetString(0));
        return ids;
    }

    private static JsonObject? BuildRoomInfo(SqliteConnection con, SqliteTransaction? tx, string roomId)
    {
        string name, mode, master, settingsJson;
        long createdAt;
        using (var cmd = con.CreateCommand())
        {
            if (tx != null) cmd.Transaction = tx;
            cmd.CommandText = @"SELECT r.name, r.mode, COALESCE(u.username,''), COALESCE(r.settings_json,'{}'), r.created_at
                FROM rooms r LEFT JOIN users u ON u.id=r.master_id WHERE r.id=$id";
            cmd.Parameters.AddWithValue("$id", roomId);
            using var rd = cmd.ExecuteReader();
            if (!rd.Read()) return null;
            name = rd.GetString(0);
            mode = rd.GetString(1);
            master = rd.GetString(2);
            settingsJson = rd.GetString(3);
            createdAt = rd.GetInt64(4);
        }

        var characters = Convert.ToInt32(Scalar(con, tx,
            "SELECT COUNT(*) FROM characters WHERE room_id=$room AND kind='pc'", ("$room", roomId)) ?? 0);
        var members = Convert.ToInt32(Scalar(con, tx,
            "SELECT COUNT(*) FROM room_members WHERE room_id=$room", ("$room", roomId)) ?? 0);
        int minLevel = 0, maxLevel = 0;
        if (characters > 0)
        {
            using var level = con.CreateCommand();
            if (tx != null) level.Transaction = tx;
            level.CommandText = "SELECT MIN(level), MAX(level) FROM characters WHERE room_id=$room AND kind='pc'";
            level.Parameters.AddWithValue("$room", roomId);
            using var rd = level.ExecuteReader();
            if (rd.Read())
            {
                if (!rd.IsDBNull(0)) minLevel = rd.GetInt32(0);
                if (!rd.IsDBNull(1)) maxLevel = rd.GetInt32(1);
            }
        }

        var settings = ParseObj(settingsJson) ?? new JsonObject();
        return new JsonObject
        {
            ["id"] = roomId,
            ["name"] = name,
            ["mode"] = mode,
            ["master"] = master,
            ["members"] = members,
            ["characters"] = characters,
            ["minLevel"] = minLevel,
            ["maxLevel"] = maxLevel,
            ["description"] = ObjStr(settings, "description"),
            ["createdAt"] = createdAt
        };
    }

    private static JsonObject? BuildCharacterInfo(SqliteConnection con, SqliteTransaction? tx, string characterId)
    {
        using var cmd = con.CreateCommand();
        if (tx != null) cmd.Transaction = tx;
        cmd.CommandText = @"SELECT id, name, level, COALESCE(image_path,''), COALESCE(stats_json,'{}')
            FROM characters WHERE id=$id AND kind='pc'";
        cmd.Parameters.AddWithValue("$id", characterId);
        using var rd = cmd.ExecuteReader();
        if (!rd.Read()) return null;
        var stats = ParseObj(rd.IsDBNull(4) ? null : rd.GetString(4)) ?? new JsonObject();
        return new JsonObject
        {
            ["id"] = rd.GetString(0),
            ["name"] = rd.GetString(1),
            ["className"] = ObjStr(stats, "class"),
            ["level"] = rd.GetInt32(2),
            ["portrait"] = rd.GetString(3)
        };
    }

    // ====================== Лист персонажа ======================

    private static IResult GetSheet()
    {
        using var con = Db.Open();
        using var cmd = con.CreateCommand();
        cmd.CommandText = "SELECT name, stats_json, resources_json, image_path FROM characters WHERE id=$id AND room_id=$room";
        cmd.Parameters.AddWithValue("$id", CharacterId);
        cmd.Parameters.AddWithValue("$room", RoomId);
        using var rd = cmd.ExecuteReader();
        if (!rd.Read())
            return Results.Json(new { exists = false, characterId = CharacterId, roomId = RoomId, characterName = "", sheet = new JsonObject(), portrait = "", spellState = new JsonObject(), diceLog = new JsonArray() });

        var characterName = rd.GetString(0);
        var stats = ParseObj(rd.IsDBNull(1) ? null : rd.GetString(1)) ?? new JsonObject();
        var resources = ParseObj(rd.IsDBNull(2) ? null : rd.GetString(2)) ?? new JsonObject();
        var spellState = resources["spellState"]?.DeepClone() as JsonObject ?? new JsonObject();
        var diceLog = resources["diceLog"]?.DeepClone() as JsonArray ?? new JsonArray();
        var portrait = rd.IsDBNull(3) ? "" : (rd.GetString(3) ?? "");
        return Results.Json(new { exists = true, characterId = CharacterId, roomId = RoomId, characterName, sheet = stats, portrait, spellState, diceLog });
    }

    private static IResult PutSheet(JsonElement body)
    {
        if (body.ValueKind != JsonValueKind.Object) return BadRequest("Ожидался JSON-объект.");
        if (!body.TryGetProperty("sheet", out var sheet) || sheet.ValueKind != JsonValueKind.Object)
            sheet = EmptyObject().RootElement.Clone();

        using var con = Db.Open();
        using var tx = con.BeginTransaction();

        string oldResources = "";
        string oldPortrait = "";
        using (var read = con.CreateCommand())
        {
            read.Transaction = tx;
            read.CommandText = "SELECT resources_json, image_path FROM characters WHERE id=$id AND room_id=$room";
            read.Parameters.AddWithValue("$id", CharacterId);
            read.Parameters.AddWithValue("$room", RoomId);
            using var rd = read.ExecuteReader();
            if (rd.Read())
            {
                oldResources = rd.IsDBNull(0) ? "" : (rd.GetString(0) ?? "");
                oldPortrait = rd.IsDBNull(1) ? "" : (rd.GetString(1) ?? "");
            }
        }

        var resources = ParseObj(oldResources) ?? new JsonObject();
        if (body.TryGetProperty("spellState", out var spellState))
            resources["spellState"] = JsonNode.Parse(spellState.GetRawText());
        if (body.TryGetProperty("diceLog", out var diceLog))
            resources["diceLog"] = JsonNode.Parse(diceLog.GetRawText());

        var portrait = oldPortrait;
        if (body.TryGetProperty("portrait", out var portraitEl) && portraitEl.ValueKind == JsonValueKind.String)
            portrait = portraitEl.GetString() ?? "";

        var name = EStr(sheet, "name").Trim();
        if (name.Length == 0) name = "Новый персонаж";
        var level = Math.Clamp(EInt(sheet, "level", 1), 1, 20);
        var hp = Math.Max(0, EInt(sheet, "hp", 0));
        var hpMax = Math.Max(1, EInt(sheet, "hpmax", 10));
        var ac = Math.Max(0, EInt(sheet, "ac", 10));
        var speed = Math.Max(0, EInt(sheet, "speed", 30));
        var size = EStr(sheet, "size");
        if (string.IsNullOrWhiteSpace(size)) size = "medium";

        Exec(con, tx,
            @"UPDATE characters SET name=$name, level=$level, hp_current=$hp, hp_max=$hpMax, ac=$ac, speed=$speed,
                    size=$size, stats_json=$stats, resources_json=$resources, image_path=$image,
                    updated_at=$now, version=version+1
              WHERE id=$id AND room_id=$room",
            ("$name", name), ("$level", level), ("$hp", hp), ("$hpMax", hpMax), ("$ac", ac), ("$speed", speed),
            ("$size", size), ("$stats", sheet.GetRawText()), ("$resources", resources.ToJsonString()),
            ("$image", portrait), ("$now", Now()), ("$id", CharacterId), ("$room", RoomId));
        tx.Commit();
        return Results.Json(new { ok = true });
    }

    // ====================== Квесты ======================

    private static IResult GetQuests()
    {
        using var con = Db.Open();
        return Results.Json(ReadQuests(con, null));
    }

    private static JsonObject ReadQuests(SqliteConnection con, SqliteTransaction? tx, JsonObject? settings = null)
    {
        settings ??= ReadSettings(con, tx);
        var quests = new JsonArray();
        var ids = new HashSet<string>();

        using (var cmd = con.CreateCommand())
        {
            cmd.Transaction = tx;
            cmd.CommandText = @"SELECT q.id, q.title, q.scope, q.priority,
                  COALESCE(q.desc_public,''), COALESCE(q.country,''), COALESCE(q.city,''),
                  COALESCE(c.name,''),
                  (SELECT COALESCE(n.text,'') FROM notes n
                   WHERE n.quest_id=q.id AND n.character_id=$pc ORDER BY n.updated_at DESC LIMIT 1)
                FROM quests q
                LEFT JOIN characters c ON c.id=q.giver_npc_id
                WHERE q.room_id=$room
                ORDER BY q.created_at DESC, q.rowid DESC";
            cmd.Parameters.AddWithValue("$pc", CharacterId);
            cmd.Parameters.AddWithValue("$room", RoomId);
            using var rd = cmd.ExecuteReader();
            while (rd.Read())
            {
                var id = rd.GetString(0);
                ids.Add(id);
                var tasks = new JsonArray();
                using (var tc = con.CreateCommand())
                {
                    tc.Transaction = tx;
                    tc.CommandText = "SELECT id, text, status FROM quest_tasks WHERE quest_id=$q ORDER BY ord, rowid";
                    tc.Parameters.AddWithValue("$q", id);
                    using var trd = tc.ExecuteReader();
                    while (trd.Read())
                    {
                        tasks.Add(new JsonObject
                        {
                            ["id"] = trd.GetString(0),
                            ["text"] = trd.GetString(1),
                            ["done"] = trd.GetString(2) == "done"
                        });
                    }
                }

                quests.Add(new JsonObject
                {
                    ["id"] = id,
                    ["title"] = rd.GetString(1),
                    ["type"] = rd.GetString(3) == "side" ? "side" : "main",
                    ["scope"] = rd.GetString(2) == "party" ? "shared" : "personal",
                    ["customer"] = rd.GetString(7),
                    ["country"] = rd.GetString(5),
                    ["city"] = rd.GetString(6),
                    ["description"] = rd.GetString(4),
                    ["notes"] = rd.GetString(8),
                    ["tasks"] = tasks
                });
            }
        }

        var selected = NodeStr(settings, "ui", "quests", "selected");
        if (string.IsNullOrEmpty(selected) || !ids.Contains(selected))
            selected = ids.FirstOrDefault();

        return new JsonObject { ["quests"] = quests, ["selected"] = selected };
    }

    private static IResult PutQuests(JsonElement body)
    {
        if (body.ValueKind != JsonValueKind.Object || !body.TryGetProperty("quests", out var questsEl) || questsEl.ValueKind != JsonValueKind.Array)
            return BadRequest("Ожидался объект с массивом quests.");

        using var con = Db.Open();
        using var tx = con.BeginTransaction();
        var now = Now();

        var existing = new HashSet<string>();
        using (var cmd = con.CreateCommand())
        {
            cmd.Transaction = tx;
            cmd.CommandText = "SELECT id FROM quests WHERE room_id=$room";
            cmd.Parameters.AddWithValue("$room", RoomId);
            using var rd = cmd.ExecuteReader();
            while (rd.Read()) existing.Add(rd.GetString(0));
        }

        var seen = new HashSet<string>();
        var incomingIds = new List<string>();
        var index = 0;
        foreach (var q in questsEl.EnumerateArray())
        {
            if (q.ValueKind != JsonValueKind.Object) continue;
            var id = CleanId(EStr(q, "id"), "quest");
            if (!seen.Add(id)) continue;
            incomingIds.Add(id);

            var title = EStr(q, "title");
            var customer = EStr(q, "customer").Trim();
            var giver = EnsureNpc(con, tx, customer);
            var scope = EStr(q, "scope") == "shared" ? "party" : "personal";
            var priority = EStr(q, "type") == "side" ? "side" : "main";
            var created = now - index;

            Exec(con, tx,
                @"INSERT INTO quests
                    (id, room_id, giver_npc_id, title, desc_public, desc_hidden, scope, priority,
                     country, city, status, created_at, updated_at)
                  VALUES ($id, $room, $giver, $title, $desc, NULL, $scope, $priority, $country, $city, 'active', $created, $now)
                  ON CONFLICT(id) DO UPDATE SET
                    room_id=excluded.room_id, giver_npc_id=excluded.giver_npc_id, title=excluded.title,
                    desc_public=excluded.desc_public, scope=excluded.scope, priority=excluded.priority,
                    country=excluded.country, city=excluded.city, created_at=excluded.created_at, updated_at=excluded.updated_at",
                ("$id", id), ("$room", RoomId), ("$giver", giver), ("$title", title), ("$desc", EStr(q, "description")),
                ("$scope", scope), ("$priority", priority), ("$country", EStr(q, "country")), ("$city", EStr(q, "city")),
                ("$created", created), ("$now", now));

            Exec(con, tx, "DELETE FROM quest_tasks WHERE quest_id=$q", ("$q", id));
            var ord = 0;
            if (q.TryGetProperty("tasks", out var tasksEl) && tasksEl.ValueKind == JsonValueKind.Array)
            {
                foreach (var t in tasksEl.EnumerateArray())
                {
                    if (t.ValueKind != JsonValueKind.Object) continue;
                    var tid = CleanId(EStr(t, "id"), "task");
                    var done = t.TryGetProperty("done", out var doneEl) && doneEl.ValueKind == JsonValueKind.True;
                    Exec(con, tx,
                        "INSERT OR REPLACE INTO quest_tasks (id, quest_id, ord, text, status) VALUES ($id, $quest, $ord, $text, $status)",
                        ("$id", tid), ("$quest", id), ("$ord", ord), ("$text", EStr(t, "text")), ("$status", done ? "done" : "pending"));
                    ord++;
                }
            }

            Exec(con, tx, "DELETE FROM notes WHERE quest_id=$q AND character_id=$pc", ("$q", id), ("$pc", CharacterId));
            var notes = EStr(q, "notes");
            if (!string.IsNullOrWhiteSpace(notes))
            {
                Exec(con, tx,
                    "INSERT INTO notes (id, room_id, character_id, quest_id, text, updated_at) VALUES ($id, $room, $pc, $q, $text, $now)",
                    ("$id", "questnote-" + id), ("$room", RoomId), ("$pc", CharacterId), ("$q", id), ("$text", notes), ("$now", now));
            }

            index++;
        }

        foreach (var old in existing)
            if (!seen.Contains(old))
                Exec(con, tx, "DELETE FROM quests WHERE id=$id AND room_id=$room", ("$id", old), ("$room", RoomId));

        var settings = ReadSettings(con, tx);
        var oldSelected = NodeStr(settings, "ui", "quests", "selected");
        var selected = body.TryGetProperty("selected", out var selectedEl) && selectedEl.ValueKind == JsonValueKind.String
            ? selectedEl.GetString() : oldSelected;
        if (string.IsNullOrEmpty(selected) || !seen.Contains(selected))
            selected = incomingIds.FirstOrDefault();

        var ui = settings["ui"] as JsonObject ?? new JsonObject();
        settings["ui"] = ui;
        var questUi = ui["quests"] as JsonObject ?? new JsonObject();
        ui["quests"] = questUi;
        questUi["selected"] = selected;
        WriteSettings(con, tx, settings);

        tx.Commit();
        return Results.Json(new { ok = true, selected });
    }

    private static string? EnsureNpc(SqliteConnection con, SqliteTransaction tx, string name)
    {
        if (string.IsNullOrWhiteSpace(name)) return null;
        using (var cmd = con.CreateCommand())
        {
            cmd.Transaction = tx;
            cmd.CommandText = "SELECT id FROM characters WHERE room_id=$room AND kind='npc' AND name=$name COLLATE NOCASE LIMIT 1";
            cmd.Parameters.AddWithValue("$room", RoomId);
            cmd.Parameters.AddWithValue("$name", name);
            var found = cmd.ExecuteScalar() as string;
            if (!string.IsNullOrEmpty(found)) return found;
        }

        var id = NewId("npc");
        var now = Now();
        Exec(con, tx,
            @"INSERT INTO characters (id, room_id, kind, name, stats_json, created_at, updated_at)
              VALUES ($id, $room, 'npc', $name, '{}', $now, $now)",
            ("$id", id), ("$room", RoomId), ("$name", name), ("$now", now));
        return id;
    }

    // ====================== Фракции ======================

    private static IResult GetFactions()
    {
        using var con = Db.Open();
        return Results.Json(ReadFactions(con, null));
    }

    private static JsonObject ReadFactions(SqliteConnection con, SqliteTransaction? tx)
    {
        var settings = ReadSettings(con, tx);
        var selected = new Dictionary<string, string>();
        var selectedObj = settings["ui"]?["factions"]?["selected"] as JsonObject;
        if (selectedObj != null)
            foreach (var kv in selectedObj)
                if (kv.Value is JsonValue v && v.TryGetValue<string>(out var s)) selected[kv.Key] = s;

        var factions = new JsonArray();
        var ids = new HashSet<string>();
        using (var cmd = con.CreateCommand())
        {
            cmd.Transaction = tx;
            cmd.CommandText = "SELECT id, name FROM factions WHERE room_id=$room ORDER BY created_at, rowid";
            cmd.Parameters.AddWithValue("$room", RoomId);
            using var rd = cmd.ExecuteReader();
            while (rd.Read())
            {
                var fid = rd.GetString(0);
                var name = rd.GetString(1);
                ids.Add(fid);
                var npcs = new JsonArray();
                var npcIds = new HashSet<string>();
                string? firstNpc = null;

                using (var nc = con.CreateCommand())
                {
                    nc.Transaction = tx;
                    nc.CommandText = @"SELECT c.id, c.name, c.stats_json
                        FROM faction_members m JOIN characters c ON c.id=m.character_id
                        WHERE m.faction_id=$f AND c.kind='npc'
                        ORDER BY c.created_at, c.rowid";
                    nc.Parameters.AddWithValue("$f", fid);
                    using var nrd = nc.ExecuteReader();
                    while (nrd.Read())
                    {
                        var nid = nrd.GetString(0);
                        var stats = ParseObj(nrd.IsDBNull(2) ? null : nrd.GetString(2)) ?? new JsonObject();
                        npcIds.Add(nid);
                        firstNpc ??= nid;
                        npcs.Add(new JsonObject
                        {
                            ["id"] = nid,
                            ["name"] = nrd.GetString(1),
                            ["role"] = ObjStr(stats, "role"),
                            ["info"] = ObjStr(stats, "info")
                        });
                    }
                }

                selected.TryGetValue(fid, out var sel);
                if (string.IsNullOrEmpty(sel) || !npcIds.Contains(sel)) sel = firstNpc;
                factions.Add(new JsonObject
                {
                    ["id"] = fid,
                    ["name"] = name,
                    ["selected"] = sel,
                    ["npcs"] = npcs
                });
            }
        }

        var current = NodeStr(settings, "ui", "factions", "current");
        if (string.IsNullOrEmpty(current) || !ids.Contains(current)) current = ids.FirstOrDefault();
        return new JsonObject { ["current"] = current, ["factions"] = factions };
    }

    private static IResult PutFactions(JsonElement body)
    {
        if (body.ValueKind != JsonValueKind.Object || !body.TryGetProperty("factions", out var factionsEl) || factionsEl.ValueKind != JsonValueKind.Array)
            return BadRequest("Ожидался объект с массивом factions.");

        using var con = Db.Open();
        using var tx = con.BeginTransaction();
        var now = Now();

        var existing = new HashSet<string>();
        using (var cmd = con.CreateCommand())
        {
            cmd.Transaction = tx;
            cmd.CommandText = "SELECT id FROM factions WHERE room_id=$room";
            cmd.Parameters.AddWithValue("$room", RoomId);
            using var rd = cmd.ExecuteReader();
            while (rd.Read()) existing.Add(rd.GetString(0));
        }

        var seenFactions = new HashSet<string>();
        var seenNpcs = new HashSet<string>();
        var selectedMap = new JsonObject();
        var firstFaction = (string?)null;
        var fi = 0;
        var ni = 0;

        foreach (var f in factionsEl.EnumerateArray())
        {
            if (f.ValueKind != JsonValueKind.Object) continue;
            var fid = CleanId(EStr(f, "id"), "faction");
            if (!seenFactions.Add(fid)) continue;
            firstFaction ??= fid;
            var name = EStr(f, "name");
            if (string.IsNullOrWhiteSpace(name)) name = "Без названия";

            Exec(con, tx,
                @"INSERT INTO factions (id, room_id, name, created_at) VALUES ($id, $room, $name, $created)
                  ON CONFLICT(id) DO UPDATE SET room_id=excluded.room_id, name=excluded.name, created_at=excluded.created_at",
                ("$id", fid), ("$room", RoomId), ("$name", name), ("$created", now + fi));
            fi++;

            Exec(con, tx, "DELETE FROM faction_members WHERE faction_id=$f", ("$f", fid));
            var thisNpcIds = new HashSet<string>();
            var selected = f.TryGetProperty("selected", out var selEl) && selEl.ValueKind == JsonValueKind.String
                ? selEl.GetString() : null;

            if (f.TryGetProperty("npcs", out var npcsEl) && npcsEl.ValueKind == JsonValueKind.Array)
            {
                foreach (var n in npcsEl.EnumerateArray())
                {
                    if (n.ValueKind != JsonValueKind.Object) continue;
                    var nid = CleanId(EStr(n, "id"), "npc");
                    if (!thisNpcIds.Add(nid)) continue;
                    thisNpcIds.Add(nid);
                    var npcStats = new JsonObject
                    {
                        ["role"] = EStr(n, "role"),
                        ["info"] = EStr(n, "info")
                    };

                    Exec(con, tx,
                        @"INSERT INTO characters (id, room_id, kind, name, stats_json, created_at, updated_at)
                          VALUES ($id, $room, 'npc', $name, $stats, $created, $now)
                          ON CONFLICT(id) DO UPDATE SET name=excluded.name, stats_json=excluded.stats_json,
                              room_id=excluded.room_id, created_at=excluded.created_at, updated_at=excluded.updated_at",
                        ("$id", nid), ("$room", RoomId), ("$name", EStr(n, "name")), ("$stats", npcStats.ToJsonString()),
                        ("$created", now + ni), ("$now", now));
                    ni++;
                    seenNpcs.Add(nid);
                    Exec(con, tx,
                        "INSERT OR IGNORE INTO faction_members (faction_id, character_id) VALUES ($f, $c)",
                        ("$f", fid), ("$c", nid));
                }
            }

            if (!string.IsNullOrEmpty(selected) && thisNpcIds.Contains(selected))
                selectedMap[fid] = selected;
        }

        foreach (var old in existing)
            if (!seenFactions.Contains(old))
                Exec(con, tx, "DELETE FROM factions WHERE id=$id AND room_id=$room", ("$id", old), ("$room", RoomId));

        var settings = ReadSettings(con, tx);
        var ui = settings["ui"] as JsonObject ?? new JsonObject();
        settings["ui"] = ui;
        var factionUi = ui["factions"] as JsonObject ?? new JsonObject();
        ui["factions"] = factionUi;

        var current = body.TryGetProperty("current", out var curEl) && curEl.ValueKind == JsonValueKind.String
            ? curEl.GetString() : null;
        if (string.IsNullOrEmpty(current) || !seenFactions.Contains(current)) current = firstFaction;
        factionUi["current"] = current;
        factionUi["selected"] = selectedMap;
        WriteSettings(con, tx, settings);

        tx.Commit();
        return Results.Json(new { ok = true, current });
    }

    // ====================== Лавки ======================

    private static IResult GetShops()
    {
        using var con = Db.Open();
        return Results.Json(ReadShops(con, null));
    }

    private static JsonObject ReadShops(SqliteConnection con, SqliteTransaction? tx)
    {
        var shops = new JsonArray();
        var shopRows = new List<(string id, string name, string desc)>();
        using (var cmd = con.CreateCommand())
        {
            cmd.Transaction = tx;
            cmd.CommandText = "SELECT id, name, COALESCE(description,'') FROM shops WHERE room_id=$room ORDER BY rowid";
            cmd.Parameters.AddWithValue("$room", RoomId);
            using var rd = cmd.ExecuteReader();
            while (rd.Read()) shopRows.Add((rd.GetString(0), rd.GetString(1), rd.GetString(2)));
        }

        foreach (var shop in shopRows)
        {
            var items = new JsonArray();
            using (var cmd = con.CreateCommand())
            {
                cmd.Transaction = tx;
                cmd.CommandText = @"SELECT i.id, i.name, COALESCE(i.description,''), i.props_json, ss.price, ss.qty
                    FROM shop_stock ss JOIN items i ON i.id=ss.item_id
                    WHERE ss.shop_id=$shop ORDER BY ss.rowid, i.id";
                cmd.Parameters.AddWithValue("$shop", shop.id);
                using var rd = cmd.ExecuteReader();
                while (rd.Read())
                {
                    var props = ParseObj(rd.IsDBNull(3) ? null : rd.GetString(3)) ?? new JsonObject();
                    items.Add(new JsonObject
                    {
                        ["id"] = rd.GetString(0),
                        ["name"] = rd.GetString(1),
                        ["desc"] = rd.GetString(2),
                        ["rarity"] = ObjStr(props, "rarity") is { Length: > 0 } r ? r : "common",
                        ["price"] = rd.GetInt32(4),
                        ["stock"] = rd.GetInt32(5)
                    });
                }
            }
            shops.Add(new JsonObject { ["id"] = shop.id, ["name"] = shop.name, ["desc"] = shop.desc, ["items"] = items });
        }

        var moneyNode = ParseObj(Scalar(con, tx, "SELECT money_json FROM characters WHERE id=$id", ("$id", CharacterId)) as string) ?? new JsonObject();
        var money = new JsonObject
        {
            ["platinum"] = NodeInt(moneyNode["pp"], 0),
            ["gold"] = NodeInt(moneyNode["gp"], 0),
            ["silver"] = NodeInt(moneyNode["sp"], 0),
            ["copper"] = NodeInt(moneyNode["cp"], 0)
        };

        var inventory = new JsonObject();
        using (var cmd = con.CreateCommand())
        {
            cmd.Transaction = tx;
            cmd.CommandText = "SELECT item_id, SUM(qty) FROM inventory_items WHERE character_id=$c GROUP BY item_id";
            cmd.Parameters.AddWithValue("$c", CharacterId);
            using var rd = cmd.ExecuteReader();
            while (rd.Read()) inventory[rd.GetString(0)] = rd.GetInt32(1);
        }

        return new JsonObject { ["shops"] = shops, ["money"] = money, ["inventory"] = inventory };
    }

    private static IResult PutShops(JsonElement body)
    {
        if (body.ValueKind != JsonValueKind.Object || !body.TryGetProperty("shops", out var shopsEl) || shopsEl.ValueKind != JsonValueKind.Array)
            return BadRequest("Ожидался объект с массивом shops.");

        using var con = Db.Open();
        using var tx = con.BeginTransaction();
        var keepShops = new HashSet<string>();
        var keepItems = new HashSet<string>();

        foreach (var s in shopsEl.EnumerateArray())
        {
            if (s.ValueKind != JsonValueKind.Object) continue;
            var sid = CleanId(EStr(s, "id"), "shop");
            if (!keepShops.Add(sid)) continue;
            var sname = EStr(s, "name");
            if (string.IsNullOrWhiteSpace(sname)) sname = "Лавка";
            Exec(con, tx,
                @"INSERT INTO shops (id, room_id, name, description, last_restock_day)
                  VALUES ($id, $room, $name, $desc, 0)
                  ON CONFLICT(id) DO UPDATE SET room_id=excluded.room_id, name=excluded.name, description=excluded.description",
                ("$id", sid), ("$room", RoomId), ("$name", sname), ("$desc", EStr(s, "desc")));

            var oldItemIds = new HashSet<string>();
            using (var cmd = con.CreateCommand())
            {
                cmd.Transaction = tx;
                cmd.CommandText = "SELECT item_id FROM shop_stock WHERE shop_id=$s";
                cmd.Parameters.AddWithValue("$s", sid);
                using var rd = cmd.ExecuteReader();
                while (rd.Read()) oldItemIds.Add(rd.GetString(0));
            }

            var thisItems = new HashSet<string>();
            if (s.TryGetProperty("items", out var itemsEl) && itemsEl.ValueKind == JsonValueKind.Array)
            {
                foreach (var it in itemsEl.EnumerateArray())
                {
                    if (it.ValueKind != JsonValueKind.Object) continue;
                    var iid = CleanId(EStr(it, "id"), "item");
                    if (!thisItems.Add(iid)) continue;
                    keepItems.Add(iid);
                    var price = EInt(it, "price", 0);
                    var props = ParseObj(Scalar(con, tx, "SELECT props_json FROM items WHERE id=$id", ("$id", iid)) as string) ?? new JsonObject();
                    var rarity = EStr(it, "rarity");
                    if (rarity.Length > 0) props["rarity"] = rarity;

                    Exec(con, tx,
                        @"INSERT INTO items (id, room_id, name, description, kind, props_json, base_price)
                          VALUES ($id, $room, $name, $desc, 'misc', $props, $price)
                          ON CONFLICT(id) DO UPDATE SET room_id=excluded.room_id, name=excluded.name,
                              description=excluded.description, props_json=excluded.props_json, base_price=excluded.base_price",
                        ("$id", iid), ("$room", RoomId), ("$name", EStr(it, "name")), ("$desc", EStr(it, "desc")),
                        ("$props", props.ToJsonString()), ("$price", price));
                    Exec(con, tx,
                        @"INSERT INTO shop_stock (shop_id, item_id, price, qty) VALUES ($shop, $item, $price, 99)
                          ON CONFLICT(shop_id, item_id) DO UPDATE SET price=excluded.price",
                        ("$shop", sid), ("$item", iid), ("$price", price));
                }
            }

            foreach (var oldItem in oldItemIds)
                if (!thisItems.Contains(oldItem))
                    Exec(con, tx, "DELETE FROM shop_stock WHERE shop_id=$shop AND item_id=$item",
                        ("$shop", sid), ("$item", oldItem));
        }

        var existingShopIds = new HashSet<string>();
        using (var cmd = con.CreateCommand())
        {
            cmd.Transaction = tx;
            cmd.CommandText = "SELECT id FROM shops WHERE room_id=$room";
            cmd.Parameters.AddWithValue("$room", RoomId);
            using var rd = cmd.ExecuteReader();
            while (rd.Read()) existingShopIds.Add(rd.GetString(0));
        }
        foreach (var oldShop in existingShopIds)
            if (!keepShops.Contains(oldShop))
                Exec(con, tx, "DELETE FROM shops WHERE id=$id AND room_id=$room", ("$id", oldShop), ("$room", RoomId));

        if (body.TryGetProperty("money", out var moneyEl) && moneyEl.ValueKind == JsonValueKind.Object)
        {
            var money = ParseObj(Scalar(con, tx, "SELECT money_json FROM characters WHERE id=$id", ("$id", CharacterId)) as string) ?? new JsonObject();
            if (moneyEl.TryGetProperty("platinum", out var pp)) money["pp"] = Math.Max(0, EIntObj(moneyEl, "platinum", 0));
            if (moneyEl.TryGetProperty("gold", out _)) money["gp"] = Math.Max(0, EIntObj(moneyEl, "gold", 0));
            if (moneyEl.TryGetProperty("silver", out _)) money["sp"] = Math.Max(0, EIntObj(moneyEl, "silver", 0));
            if (moneyEl.TryGetProperty("copper", out _)) money["cp"] = Math.Max(0, EIntObj(moneyEl, "copper", 0));
            Exec(con, tx, "UPDATE characters SET money_json=$money, updated_at=$now WHERE id=$id",
                ("$money", money.ToJsonString()), ("$now", Now()), ("$id", CharacterId));
        }

        if (body.TryGetProperty("inventory", out var invEl) && invEl.ValueKind == JsonValueKind.Object)
        {
            Exec(con, tx, "DELETE FROM inventory_items WHERE character_id=$c", ("$c", CharacterId));
            foreach (var p in invEl.EnumerateObject())
            {
                var qty = Math.Max(0, EIntValue(p.Value, 0));
                if (qty == 0) continue;
                var exists = Convert.ToInt32(Scalar(con, tx, "SELECT COUNT(*) FROM items WHERE id=$id", ("$id", p.Name)) ?? 0) > 0;
                if (!exists) continue;
                Exec(con, tx,
                    "INSERT INTO inventory_items (id, character_id, item_id, qty, equipped) VALUES ($id, $c, $item, $qty, 0)",
                    ("$id", NewId("inv")), ("$c", CharacterId), ("$item", p.Name), ("$qty", qty));
            }
        }

        tx.Commit();
        return Results.Json(ReadShops(con, null));
    }

    private static IResult BuyShopItem(JsonElement body)
    {
        if (body.ValueKind != JsonValueKind.Object) return BadRequest("Ожидался JSON-объект.");
        var shopId = EStr(body, "shopId");
        var itemId = EStr(body, "itemId");
        var qty = EInt(body, "qty", 0);
        if (shopId.Length == 0 || itemId.Length == 0) return BadRequest("Не указан магазин или товар.");
        if (qty < 1 || qty > 99) return BadRequest("Количество должно быть от 1 до 99.");

        using var con = Db.Open();
        using var tx = con.BeginTransaction();

        int price, stock;
        using (var cmd = con.CreateCommand())
        {
            cmd.Transaction = tx;
            cmd.CommandText = @"SELECT ss.price, ss.qty FROM shop_stock ss JOIN shops s ON s.id=ss.shop_id
                                WHERE ss.shop_id=$shop AND ss.item_id=$item AND s.room_id=$room";
            cmd.Parameters.AddWithValue("$shop", shopId);
            cmd.Parameters.AddWithValue("$item", itemId);
            cmd.Parameters.AddWithValue("$room", RoomId);
            using var rd = cmd.ExecuteReader();
            if (!rd.Read()) return BadRequest("Этого товара нет в наличии.");
            price = rd.GetInt32(0);
            stock = rd.GetInt32(1);
        }

        if (stock < qty) return BadRequest("Недостаточно товара на складе.");
        var cost = (long)price * qty;
        var money = ParseObj(Scalar(con, tx, "SELECT money_json FROM characters WHERE id=$id", ("$id", CharacterId)) as string) ?? new JsonObject();
        var gold = NodeInt(money["gp"], 0);
        if (gold < cost) return BadRequest("Недостаточно золота!");
        money["gp"] = gold - cost;
        Exec(con, tx, "UPDATE characters SET money_json=$money, updated_at=$now WHERE id=$id",
            ("$money", money.ToJsonString()), ("$now", Now()), ("$id", CharacterId));
        Exec(con, tx, "UPDATE shop_stock SET qty=$qty WHERE shop_id=$shop AND item_id=$item",
            ("$qty", stock - qty), ("$shop", shopId), ("$item", itemId));

        string? invId = null;
        using (var cmd = con.CreateCommand())
        {
            cmd.Transaction = tx;
            cmd.CommandText = "SELECT id FROM inventory_items WHERE character_id=$c AND item_id=$item LIMIT 1";
            cmd.Parameters.AddWithValue("$c", CharacterId);
            cmd.Parameters.AddWithValue("$item", itemId);
            invId = cmd.ExecuteScalar() as string;
        }
        if (invId != null)
            Exec(con, tx, "UPDATE inventory_items SET qty=qty+$qty WHERE id=$id", ("$qty", qty), ("$id", invId));
        else
            Exec(con, tx,
                "INSERT INTO inventory_items (id, character_id, item_id, qty, equipped) VALUES ($id, $c, $item, $qty, 0)",
                ("$id", NewId("inv")), ("$c", CharacterId), ("$item", itemId), ("$qty", qty));

        tx.Commit();
        return Results.Json(ReadShops(con, null));
    }

    // ====================== Бой ======================

    private static IResult GetBattle()
    {
        using var con = Db.Open();
        using var cmd = con.CreateCommand();
        cmd.CommandText = @"SELECT b.round, b.turn_idx, b.map_state_json, s.grid_json
            FROM battles b JOIN battle_scenes s ON s.id=b.scene_id
            WHERE b.id=$id";
        cmd.Parameters.AddWithValue("$id", BattleId);
        using var rd = cmd.ExecuteReader();
        if (!rd.Read()) return Results.Json(new { state = (JsonObject?)null });

        var state = ParseObj(rd.GetString(2)) ?? new JsonObject();
        var grid = ParseObj(rd.GetString(3)) ?? new JsonObject();
        state["round"] = rd.GetInt32(0);
        state["turnIndex"] = rd.GetInt32(1);
        state["walls"] = grid["walls"]?.DeepClone() ?? new JsonArray();
        state["covers"] = grid["covers"]?.DeepClone() ?? new JsonArray();
        return Results.Json(new { state });
    }

    private static IResult PutBattle(JsonElement body)
    {
        if (body.ValueKind != JsonValueKind.Object || !body.TryGetProperty("state", out var stateEl) || stateEl.ValueKind != JsonValueKind.Object)
            return BadRequest("Ожидался объект { state }.");

        var state = ParseObj(stateEl.GetRawText()) ?? new JsonObject();
        var grid = new JsonObject
        {
            ["walls"] = state["walls"]?.DeepClone() ?? new JsonArray(),
            ["covers"] = state["covers"]?.DeepClone() ?? new JsonArray()
        };
        var round = Math.Max(1, NodeInt(state["round"], 1));
        var turn = Math.Max(0, NodeInt(state["turnIndex"], 0));
        var status = state["combatants"] is JsonArray { Count: > 0 } ? "active" : "prep";
        var now = Now();

        using var con = Db.Open();
        using var tx = con.BeginTransaction();
        Exec(con, tx,
            @"INSERT INTO battle_scenes (id, room_id, name, grid_json, created_at)
              VALUES ($id, $room, $name, $grid, $now)
              ON CONFLICT(id) DO UPDATE SET grid_json=excluded.grid_json",
            ("$id", SceneId), ("$room", RoomId), ("$name", "Основной бой"), ("$grid", grid.ToJsonString()), ("$now", now));
        Exec(con, tx,
            @"INSERT INTO battles (id, scene_id, status, round, turn_idx, map_state_json, started_at)
              VALUES ($id, $scene, $status, $round, $turn, $map, $now)
              ON CONFLICT(id) DO UPDATE SET status=excluded.status, round=excluded.round,
                    turn_idx=excluded.turn_idx, map_state_json=excluded.map_state_json",
            ("$id", BattleId), ("$scene", SceneId), ("$status", status), ("$round", round), ("$turn", turn),
            ("$map", state.ToJsonString()), ("$now", now));
        tx.Commit();
        return Results.Json(new { ok = true });
    }

    // ====================== Служебные методы ======================

    private static long Now() => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
    private static string NewId(string prefix) => prefix + "-" + Guid.NewGuid().ToString("N")[..12];

    private static string CleanId(string value, string prefix)
    {
        if (string.IsNullOrWhiteSpace(value)) return NewId(prefix);
        return value.Length <= 200 ? value : value[..200];
    }

    private static int Exec(SqliteConnection con, SqliteTransaction? tx, string sql, params (string Name, object? Value)[] args)
    {
        using var cmd = con.CreateCommand();
        if (tx != null) cmd.Transaction = tx;
        cmd.CommandText = sql;
        foreach (var a in args) cmd.Parameters.AddWithValue(a.Name, a.Value ?? DBNull.Value);
        return cmd.ExecuteNonQuery();
    }

    private static object? Scalar(SqliteConnection con, SqliteTransaction? tx, string sql, params (string Name, object? Value)[] args)
    {
        using var cmd = con.CreateCommand();
        if (tx != null) cmd.Transaction = tx;
        cmd.CommandText = sql;
        foreach (var a in args) cmd.Parameters.AddWithValue(a.Name, a.Value ?? DBNull.Value);
        return cmd.ExecuteScalar();
    }

    private static JsonObject ReadSettings(SqliteConnection con, SqliteTransaction? tx)
    {
        var raw = Scalar(con, tx, "SELECT settings_json FROM rooms WHERE id=$id", ("$id", RoomId)) as string;
        return ParseObj(raw) ?? new JsonObject();
    }

    private static void WriteSettings(SqliteConnection con, SqliteTransaction? tx, JsonObject settings)
    {
        Exec(con, tx, "UPDATE rooms SET settings_json=$s WHERE id=$id", ("$s", settings.ToJsonString()), ("$id", RoomId));
    }

    private static JsonObject? ParseObj(string? json)
    {
        try { return string.IsNullOrWhiteSpace(json) ? null : JsonNode.Parse(json) as JsonObject; }
        catch { return null; }
    }

    private static string ObjStr(JsonObject obj, string key)
    {
        if (obj[key] is JsonValue v && v.TryGetValue<string>(out var s)) return s;
        return "";
    }

    private static string? NodeStr(JsonNode? root, params string[] path)
    {
        var node = root;
        foreach (var key in path)
        {
            if (node is JsonObject obj && obj.TryGetPropertyValue(key, out var next)) node = next;
            else return null;
        }
        return node is JsonValue v && v.TryGetValue<string>(out var value) ? value : null;
    }

    private static int NodeInt(JsonNode? node, int fallback = 0)
    {
        if (node is JsonValue v)
        {
            if (v.TryGetValue<int>(out var i)) return i;
            if (v.TryGetValue<long>(out var l)) return (int)l;
            if (v.TryGetValue<double>(out var d)) return (int)d;
            if (v.TryGetValue<string>(out var s) && int.TryParse(s, NumberStyles.Integer, Inv, out var parsed)) return parsed;
        }
        return fallback;
    }

    private static string EStr(JsonElement obj, string name, string fallback = "")
    {
        if (obj.ValueKind != JsonValueKind.Object || !obj.TryGetProperty(name, out var v)) return fallback;
        return v.ValueKind switch
        {
            JsonValueKind.String => v.GetString() ?? fallback,
            JsonValueKind.Number => v.GetRawText(),
            JsonValueKind.True => "true",
            JsonValueKind.False => "false",
            _ => fallback
        };
    }

    private static int EInt(JsonElement obj, string name, int fallback = 0) =>
        obj.ValueKind == JsonValueKind.Object && obj.TryGetProperty(name, out var v) ? EIntValue(v, fallback) : fallback;

    private static int EIntObj(JsonElement obj, string name, int fallback = 0) => EInt(obj, name, fallback);

    private static int EIntValue(JsonElement v, int fallback = 0)
    {
        if (v.ValueKind == JsonValueKind.Number && v.TryGetInt32(out var n)) return n;
        if (v.ValueKind == JsonValueKind.String && int.TryParse(v.GetString(), NumberStyles.Integer, Inv, out var s)) return s;
        return fallback;
    }

    private static IResult BadRequest(string error) => Results.BadRequest(new { error });

    private static JsonDocument EmptyObject() => JsonDocument.Parse("{}");
}
