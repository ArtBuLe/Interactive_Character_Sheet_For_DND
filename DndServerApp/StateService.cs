using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization.Metadata;
using Microsoft.Data.Sqlite;

/// <summary>Ошибка API: HTTP-статус + { error, code?, ...extra }.</summary>
public sealed class ApiException : Exception
{
    public int Status { get; }
    public string? Code { get; }
    public JsonObject? Extra { get; }

    public ApiException(int status, string error, string? code = null, JsonObject? extra = null) : base(error)
    {
        Status = status;
        Code = code;
        Extra = extra;
    }

    public JsonObject ToPayload()
    {
        var payload = Extra != null ? (JsonObject)Extra.DeepClone() : new JsonObject();
        payload["error"] = Message;
        if (!string.IsNullOrEmpty(Code)) payload["code"] = Code;
        return payload;
    }
}

/// <summary>Короткие помощники для работы с JsonNode (state — свободный JSON-документ).</summary>
public static class J
{
    public static readonly JsonSerializerOptions Opts = new()
    {
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
        WriteIndented = false,
        // Нужен для сериализации JsonValue/JsonNode (иначе "must specify a TypeInfoResolver").
        TypeInfoResolver = new DefaultJsonTypeInfoResolver()
    };

    public static string Json(JsonNode? n) => n == null ? "null" : n.ToJsonString(Opts);

    public static JsonObject Obj(JsonNode? n) => n as JsonObject ?? new JsonObject();
    public static JsonArray Arr(JsonNode? n) => n as JsonArray ?? new JsonArray();

    public static JsonObject CloneObj(JsonNode? n) => n is JsonObject o ? (JsonObject)o.DeepClone() : new JsonObject();
    public static JsonArray CloneArr(JsonNode? n) => n is JsonArray a ? (JsonArray)a.DeepClone() : new JsonArray();

    public static string S(JsonNode? n, string fallback = "")
    {
        if (n == null) return fallback;
        if (n is JsonValue v)
        {
            try { if (v.TryGetValue<string>(out var s)) return s ?? fallback; } catch { }
            try { return v.ToJsonString(Opts).Trim('"'); } catch { return fallback; }
        }
        return fallback;
    }

    public static string? SN(JsonNode? n, string? fallback = null)
    {
        if (n == null) return fallback;
        var s = S(n, "");
        return s.Length == 0 ? fallback : s;
    }

    public static long L(JsonNode? n, long fallback = 0)
    {
        if (n == null) return fallback;
        try
        {
            var kind = n.GetValueKind();
            if (kind == JsonValueKind.Number)
            {
                if (n is JsonValue v)
                {
                    // ВАЖНО: JsonValuePrimitive<int>/<long>/<double> не поддерживают TryGetValue<long> для «чужого» типа,
                    // поэтому пробуем все числовые типы и только потом разбираем JSON-текст.
                    try { if (v.TryGetValue<long>(out var l)) return l; } catch { }
                    try { if (v.TryGetValue<int>(out var i)) return i; } catch { }
                    try { if (v.TryGetValue<double>(out var d)) return (long)Math.Round(d); } catch { }
                }
                var raw = n.ToJsonString();
                if (long.TryParse(raw, NumberStyles.Integer, CultureInfo.InvariantCulture, out var pl)) return pl;
                if (double.TryParse(raw, NumberStyles.Float, CultureInfo.InvariantCulture, out var pd)) return (long)Math.Round(pd);
                return fallback;
            }
            if (kind == JsonValueKind.String)
            {
                var s = S(n, "").Trim();
                return long.TryParse(s, NumberStyles.Integer, CultureInfo.InvariantCulture, out var ps) ? ps : fallback;
            }
            if (kind == JsonValueKind.True) return 1;
            if (kind == JsonValueKind.False) return 0;
        }
        catch { }
        return fallback;
    }

    public static int I(JsonNode? n, int fallback = 0) => (int)Math.Clamp(L(n, fallback), int.MinValue, int.MaxValue);

    public static double D(JsonNode? n, double fallback = 0)
    {
        if (n == null) return fallback;
        try
        {
            var kind = n.GetValueKind();
            if (kind == JsonValueKind.Number)
            {
                if (n is JsonValue v)
                {
                    try { if (v.TryGetValue<double>(out var d)) return d; } catch { }
                    try { if (v.TryGetValue<long>(out var l)) return l; } catch { }
                    try { if (v.TryGetValue<int>(out var i)) return i; } catch { }
                }
                return double.TryParse(n.ToJsonString(), NumberStyles.Float, CultureInfo.InvariantCulture, out var pd) ? pd : fallback;
            }
            if (kind == JsonValueKind.String)
                return double.TryParse(S(n, "").Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out var ps) ? ps : fallback;
            if (kind == JsonValueKind.True) return 1;
            if (kind == JsonValueKind.False) return 0;
        }
        catch { }
        return fallback;
    }

    public static bool B(JsonNode? n, bool fallback = false)
    {
        if (n == null) return fallback;
        try
        {
            var kind = n.GetValueKind();
            if (kind == JsonValueKind.True) return true;
            if (kind == JsonValueKind.False) return false;
            if (kind == JsonValueKind.Number) return Math.Abs(D(n, 0)) > 1e-9;
            if (kind == JsonValueKind.String)
            {
                var s = S(n, "").Trim().ToLowerInvariant();
                if (s == "true" || s == "1" || s == "yes" || s == "да") return true;
                if (s == "false" || s == "0" || s == "no" || s == "нет" || s.Length == 0) return false;
            }
        }
        catch { }
        return fallback;
    }

    public static List<string> StrArr(JsonNode? n)
    {
        var list = new List<string>();
        if (n is JsonArray a)
            foreach (var x in a)
            {
                var s = S(x, "");
                if (s.Length > 0) list.Add(s);
            }
        return list;
    }

    public static JsonArray FromStrings(IEnumerable<string> items)
    {
        var arr = new JsonArray();
        foreach (var s in items) arr.Add(s);
        return arr;
    }

    public static JsonNode? V(object? value)
    {
        if (value == null) return null;
        if (value is JsonNode jn) return jn.DeepClone();
        if (value is string s) return JsonValue.Create(s);
        if (value is int i) return JsonValue.Create(i);
        if (value is long l) return JsonValue.Create(l);
        if (value is double d) return JsonValue.Create(d);
        if (value is bool b) return JsonValue.Create(b);
        return JsonValue.Create(value.ToString() ?? "");
    }

    /// <summary>Структурное равенство JSON-значений (порядок ключей объектов не важен).</summary>
    public static bool Eq(JsonNode? a, JsonNode? b)
    {
        if (a is null || b is null) return a is null && b is null;
        if (a is JsonObject oa && b is JsonObject ob)
        {
            if (oa.Count != ob.Count) return false;
            foreach (var kv in oa)
            {
                if (!ob.TryGetPropertyValue(kv.Key, out var bv)) return false;
                if (!Eq(kv.Value, bv)) return false;
            }
            return true;
        }
        if (a is JsonArray aa && b is JsonArray ba)
        {
            if (aa.Count != ba.Count) return false;
            for (int i = 0; i < aa.Count; i++) if (!Eq(aa[i], ba[i])) return false;
            return true;
        }
        if (a is JsonValue va && b is JsonValue vb)
        {
            try
            {
                var ka = a.GetValueKind();
                var kb = b.GetValueKind();
                if (ka == JsonValueKind.Number && kb == JsonValueKind.Number) return Math.Abs(D(a) - D(b)) < 1e-9;
                if (ka == JsonValueKind.String && kb == JsonValueKind.String) return S(a, "") == S(b, "");
                if ((ka == JsonValueKind.True || ka == JsonValueKind.False) && (kb == JsonValueKind.True || kb == JsonValueKind.False))
                    return B(a) == B(b);
            }
            catch { }
            return a.ToJsonString(Opts) == b.ToJsonString(Opts);
        }
        return false;
    }

    public static string Clip(string? s, int max)
    {
        s ??= "";
        return s.Length <= max ? s : s[..max] + "…";
    }

    public static string NumText(JsonNode? n)
    {
        if (n == null) return "—";
        if (n is JsonValue v)
        {
            try { if (v.TryGetValue<string>(out var s)) return s; } catch { }
            try { if (v.TryGetValue<long>(out var l)) return l.ToString(); } catch { }
            try { if (v.TryGetValue<double>(out var d)) return d.ToString(System.Globalization.CultureInfo.InvariantCulture); } catch { }
            try { if (v.TryGetValue<bool>(out var b)) return b ? "да" : "нет"; } catch { }
        }
        return Clip(n.ToJsonString(Opts), 200);
    }
}

/// <summary>Запись журнала изменений (строка change_log).</summary>
public sealed class LogRow
{
    public string EntityType { get; set; } = "state";
    public string EntityId { get; set; } = "state";
    public string EntityName { get; set; } = "";
    public string Action { get; set; } = "update";
    public string Visibility { get; set; } = "master";
    public string? TargetCharacterId { get; set; }
    public string Text { get; set; } = "";
    public JsonArray Changes { get; set; } = new();
}

public static class StateService
{
    public const int StateVersion = 13;
    public static readonly object Sync = new();

    private static readonly string[] ContentArrays = { "chars", "bestiary", "factions", "quests", "shops", "scenes", "lootPools", "diceLog" };

    // =====================================================================
    //  Базовые формы state
    // =====================================================================

    public static JsonObject DefaultMap(int cols = 15, int rows = 9)
    {
        cols = Math.Clamp(cols, 8, 26);
        rows = Math.Clamp(rows, 6, 18);
        var grid = new JsonArray();
        for (int y = 0; y < rows; y++)
        {
            var sb = new StringBuilder();
            for (int x = 0; x < cols; x++)
            {
                bool border = x == 0 || y == 0 || x == cols - 1 || y == rows - 1;
                char ch = border ? '#' : '.';
                if (!border)
                {
                    if ((x == 3 || x == cols - 4) && (y == 2 || y == rows - 4)) ch = 'p';
                    if (y == rows / 2 && x == cols / 2) ch = 'r';
                    if (y == 1 && x == cols / 2) ch = 'a';
                }
                sb.Append(ch);
            }
            grid.Add(sb.ToString());
        }
        return new JsonObject { ["cols"] = cols, ["rows"] = rows, ["grid"] = grid };
    }

    public static JsonObject MakeDefaultScene(string id, string name)
    {
        return new JsonObject
        {
            ["id"] = id,
            ["name"] = name,
            ["map"] = DefaultMap(),
            ["started"] = false,
            ["round"] = 1,
            ["turnIndex"] = 0,
            ["over"] = null,
            ["tokens"] = new JsonArray(),
            ["order"] = new JsonArray(),
            ["log"] = new JsonArray()
        };
    }

    public static readonly string[] DefaultEventCategories = { "road", "town", "weather" };

    public static JsonArray DefaultEventList()
    {
        var arr = new JsonArray();
        void Add(string id, string cat, string title, string desc) => arr.Add(new JsonObject
        {
            ["id"] = id, ["cat"] = cat, ["title"] = title, ["desc"] = desc, ["img"] = null
        });
        Add("ev-road-1", "road", "Сломанная ось", "Купеческая телега перекрыла тракт. Купец просит о помощи — или это засада?");
        Add("ev-road-2", "road", "Попутчик без тени", "Весёлый бард идёт рядом, но тень его не поспевает за ним даже в полдень.");
        Add("ev-road-3", "road", "Забытый алтарь", "У обочины — замшелый алтарь. На камне свежая монета и капля крови.");
        Add("ev-town-1", "town", "Ночной базар", "На площади торгуют тем, чего нет в лавках днём. Цены — по настроению.");
        Add("ev-town-2", "town", "Слух в таверне", "Пьяный стражник клянётся, что видел, как колодец на площади дышал.");
        Add("ev-town-3", "town", "Странный покупатель", "Незнакомец в сером скупает всю соль в городе и не торгуется.");
        Add("ev-weather-1", "weather", "Гроза", "Небо темнеет за минуту. Молнии бьют в одну и ту же точку на холме.");
        Add("ev-weather-2", "weather", "Туман", "Туман поднимается от земли. В нём слышны шаги, но никого не видно.");
        Add("ev-weather-3", "weather", "Кровавая луна", "Луна наливается красным. Собаки по всему городу воют в один голос.");
        return arr;
    }

    public static JsonObject DefaultShopClock(long now) => new()
    {
        ["lastRestockAt"] = now,
        ["intervalHours"] = 24,
        ["autoRestock"] = true
    };

    public static JsonObject DefaultProgress(string name = "Кампания") => new()
    {
        ["main"] = new JsonObject { ["name"] = name, ["real"] = 0, ["shown"] = 0 }
    };

    public static JsonObject DefaultVoid() => new()
    {
        ["pool"] = new JsonArray(),
        ["ent"] = new JsonObject(),
        ["settings"] = new JsonObject { ["perDay"] = 3, ["castBase"] = 2, ["escalation"] = 2 },
        ["castLog"] = new JsonArray(),
        ["processedCasts"] = new JsonArray()
    };

    public static JsonObject DefaultEvents() => new()
    {
        ["cats"] = new JsonArray(
            new JsonObject { ["id"] = "road", ["name"] = "Дорога", ["icon"] = "wind" },
            new JsonObject { ["id"] = "town", ["name"] = "Город", ["icon"] = "home" },
            new JsonObject { ["id"] = "weather", ["name"] = "Погода", ["icon"] = "cloud" }),
        ["list"] = DefaultEventList(),
        ["last"] = null
    };

    private static JsonObject RoomEntry(RoomRec room, string role, long gameDay)
    {
        var e = new JsonObject
        {
            ["id"] = room.Id,
            ["name"] = room.Name,
            ["mode"] = room.Mode,
            ["system"] = room.System,
            ["players"] = 4,
            ["note"] = "",
            ["status"] = "active",
            ["description"] = room.Description,
            ["inviteCode"] = room.InviteCode,
            ["gameDay"] = gameDay,
            ["role"] = role
        };
        return e;
    }

    public static JsonObject BuildInitialState(RoomRec room)
    {
        var now = Db.NowMs();
        var state = new JsonObject
        {
            ["v"] = StateVersion,
            ["screen"] = "chars",
            ["playerScreen"] = "sheet",
            ["session"] = null,
            ["activeRoom"] = room.Id,
            ["diceLog"] = new JsonArray(),
            ["activeScene"] = "sc1",
            ["chars"] = new JsonArray(),
            ["bestiary"] = new JsonArray(),
            ["factions"] = new JsonArray(),
            ["quests"] = new JsonArray(),
            ["shops"] = new JsonArray(),
            ["events"] = DefaultEvents(),
            ["void"] = DefaultVoid(),
            ["progress"] = DefaultProgress(room.Name),
            ["lootPools"] = new JsonArray(),
            ["loot"] = new JsonObject { ["last"] = null },
            ["shopClock"] = DefaultShopClock(now),
            ["gameDay"] = Math.Max(1, room.GameDay)
        };
        var scene = MakeDefaultScene("sc1", "Новая сцена");
        state["scenes"] = new JsonArray(scene);
        state["combat"] = scene.DeepClone();
        state["rooms"] = new JsonArray(RoomEntry(room, "master", Math.Max(1, room.GameDay)));
        return state;
    }

    /// <summary>Нормализует одну сцену: гарантирует обязательные поля, не ломая пользовательские данные.</summary>
    public static JsonObject NormalizeScene(JsonObject src, string fallbackId)
    {
        var s = (JsonObject)src.DeepClone();
        var id = J.S(s["id"], "");
        if (id.Length == 0) { id = fallbackId; s["id"] = id; }
        if (s["name"] is not JsonValue) s["name"] = "Сцена";
        if (s["map"] is not JsonObject map) { map = DefaultMap(); s["map"] = map; }
        else
        {
            var cols = Math.Clamp(J.I(map["cols"], 15), 8, 26);
            var rows = Math.Clamp(J.I(map["rows"], 9), 6, 18);
            map["cols"] = cols; map["rows"] = rows;
            if (map["grid"] is not JsonArray grid || grid.Count == 0) map["grid"] = DefaultMap(cols, rows)["grid"]!.DeepClone();
        }
        if (s["tokens"] is not JsonArray toks) { toks = new JsonArray(); s["tokens"] = toks; }
        var ids = new List<string>();
        foreach (var t in toks.OfType<JsonObject>())
        {
            if (J.S(t["id"]).Length == 0) t["id"] = "k" + Guid.NewGuid().ToString("N")[..6];
            if (t["ref"] is not JsonValue) t["ref"] = "";
            if (t["name"] is not JsonValue) t["name"] = "Фишка";
            ids.Add(J.S(t["id"]));
        }
        var order = new List<string>();
        if (s["order"] is JsonArray oa)
            foreach (var x in oa) { var sid = J.S(x, ""); if (ids.Contains(sid) && !order.Contains(sid)) order.Add(sid); }
        foreach (var tid in ids) if (!order.Contains(tid)) order.Add(tid);
        s["order"] = J.FromStrings(order);
        s["turnIndex"] = Math.Clamp(J.I(s["turnIndex"], 0), 0, Math.Max(0, order.Count - 1));
        s["round"] = Math.Max(1, J.I(s["round"], 1));
        s["started"] = J.B(s["started"], false);
        var over = J.S(s["over"], "");
        s["over"] = over == "win" || over == "lose" ? over : null;
        if (s["log"] is not JsonArray) s["log"] = new JsonArray();
        return s;
    }

    /// <summary>Приводит загруженный из БД документ к безопасной форме (не переписывая содержимое).</summary>
    public static JsonObject ShapeLoaded(JsonObject state, RoomRec room)
    {
        var s = (JsonObject)state.DeepClone();
        s["v"] = StateVersion;
        s["activeRoom"] = room.Id;
        s["gameDay"] = Math.Max(1, J.L(s["gameDay"], room.GameDay));
        if (s["screen"] is not JsonValue) s["screen"] = "chars";
        if (s["playerScreen"] is not JsonValue) s["playerScreen"] = "sheet";
        if (s["session"] == null) s["session"] = null;
        foreach (var k in ContentArrays) if (s[k] is not JsonArray) s[k] = new JsonArray();

        // Комната: гарантируем запись о текущей комнате.
        if (s["rooms"] is not JsonArray rooms) { rooms = new JsonArray(); s["rooms"] = rooms; }
        JsonObject? own = rooms.OfType<JsonObject>().FirstOrDefault(r => J.S(r["id"]) == room.Id);
        if (own == null)
        {
            // если записей нет или они от другого прототипа — оставляем одну актуальную комнату
            s["rooms"] = new JsonArray(RoomEntry(room, "master", J.L(s["gameDay"], room.GameDay)));
        }
        else
        {
            if (own["gameDay"] == null) own["gameDay"] = J.L(s["gameDay"], room.GameDay);
            if (own["name"] == null || J.S(own["name"]).Length == 0) own["name"] = room.Name;
            if (own["inviteCode"] == null && room.InviteCode.Length > 0) own["inviteCode"] = room.InviteCode;
        }

        if (s["events"] is not JsonObject ev) { ev = DefaultEvents(); s["events"] = ev; }
        else
        {
            if (ev["cats"] is not JsonArray) ev["cats"] = new JsonArray();
            if (ev["list"] is not JsonArray) ev["list"] = new JsonArray();
            if (!ev.ContainsKey("last")) ev["last"] = null;
        }
        if (s["void"] is not JsonObject vd) { vd = DefaultVoid(); s["void"] = vd; }
        else
        {
            if (vd["pool"] is not JsonArray) vd["pool"] = new JsonArray();
            if (vd["ent"] is not JsonObject) vd["ent"] = new JsonObject();
            if (vd["settings"] is not JsonObject st) { st = new JsonObject(); vd["settings"] = st; }
            if (st["perDay"] == null) st["perDay"] = 3;
            if (st["castBase"] == null) st["castBase"] = 2;
            if (st["escalation"] == null) st["escalation"] = 2;
            if (vd["castLog"] is not JsonArray) vd["castLog"] = new JsonArray();
            if (vd["processedCasts"] is not JsonArray) vd["processedCasts"] = new JsonArray();
        }
        if (s["progress"] is not JsonObject pr) { pr = new JsonObject(); s["progress"] = pr; }
        if (pr["main"] is not JsonObject main) { main = new JsonObject(); pr["main"] = main; }
        if (main["name"] == null) main["name"] = "Кампания";
        if (main["real"] == null) main["real"] = 0;
        if (main["shown"] == null) main["shown"] = 0;
        if (s["loot"] is not JsonObject) s["loot"] = new JsonObject { ["last"] = null };
        if (s["lootPools"] is not JsonArray) s["lootPools"] = new JsonArray();
        if (s["shopClock"] is not JsonObject sc) { sc = DefaultShopClock(Db.NowMs()); s["shopClock"] = sc; }
        else
        {
            if (sc["lastRestockAt"] == null) sc["lastRestockAt"] = Db.NowMs();
            if (sc["intervalHours"] == null) sc["intervalHours"] = 24;
            if (sc["autoRestock"] == null) sc["autoRestock"] = true;
        }
        if (s["diceLog"] is JsonArray dl && dl.Count > 150)
        {
            var trimmed = new JsonArray();
            foreach (var item in dl.Skip(dl.Count - 150)) trimmed.Add(item?.DeepClone());
            s["diceLog"] = trimmed;
        }

        // Сцены и combat = scenes[activeScene]
        if (s["scenes"] is not JsonArray scenes || scenes.Count == 0)
        {
            var c = s["combat"] as JsonObject;
            scenes = new JsonArray();
            if (c != null) scenes.Add(NormalizeScene(c, J.S(c["id"], "sc1")));
            else scenes.Add(MakeDefaultScene("sc1", "Новая сцена"));
            s["scenes"] = scenes;
        }
        var normScenes = new JsonArray();
        foreach (var sco in scenes.OfType<JsonObject>()) normScenes.Add(NormalizeScene(sco, "sc" + (normScenes.Count + 1)));
        if (normScenes.Count == 0) normScenes.Add(MakeDefaultScene("sc1", "Новая сцена"));
        s["scenes"] = normScenes;
        var activeId = J.S(s["activeScene"], "");
        if (!normScenes.OfType<JsonObject>().Any(x => J.S(x["id"]) == activeId))
            activeId = J.S(((JsonObject)normScenes[0]!)["id"], "sc1");
        s["activeScene"] = activeId;
        var activeScene = normScenes.OfType<JsonObject>().First(x => J.S(x["id"]) == activeId);
        s["combat"] = activeScene.DeepClone();
        return s;
    }

    public sealed class LoadedState
    {
        public JsonObject State { get; set; } = new();
        public long Version { get; set; } = 1;
    }

    /// <summary>Читает state комнаты (при отсутствии создаёт начальное состояние).</summary>
    public static LoadedState LoadState(SqliteConnection con, RoomRec room, bool createIfMissing = true)
    {
        using (var cmd = con.CreateCommand())
        {
            cmd.CommandText = "SELECT data_json, version FROM room_states WHERE room_id = $r";
            cmd.Parameters.AddWithValue("$r", room.Id);
            using var rd = cmd.ExecuteReader();
            if (rd.Read())
            {
                var raw = rd.IsDBNull(0) ? "{}" : rd.GetString(0);
                JsonObject obj;
                try { obj = JsonNode.Parse(raw) as JsonObject ?? new JsonObject(); }
                catch { obj = new JsonObject(); }
                var shaped = ShapeLoaded(obj, room);
                return new LoadedState { State = shaped, Version = rd.GetInt64(1) };
            }
        }
        if (!createIfMissing) return new LoadedState { State = ShapeLoaded(new JsonObject(), room), Version = 0 };
        var initial = BuildInitialState(room);
        var now = Db.NowMs();
        using (var cmd = con.CreateCommand())
        {
            cmd.CommandText = "INSERT OR IGNORE INTO room_states (room_id, data_json, version, updated_at) VALUES ($r, $j, 1, $now)";
            cmd.Parameters.AddWithValue("$r", room.Id);
            cmd.Parameters.AddWithValue("$j", initial.ToJsonString(J.Opts));
            cmd.Parameters.AddWithValue("$now", now);
            cmd.ExecuteNonQuery();
        }
        return new LoadedState { State = initial, Version = 1 };
    }

    public static void SaveStateRow(SqliteConnection con, string roomId, JsonObject state, long version, long now)
    {
        using var cmd = con.CreateCommand();
        cmd.CommandText = @"INSERT INTO room_states (room_id, data_json, version, updated_at) VALUES ($r, $j, $v, $now)
                            ON CONFLICT(room_id) DO UPDATE SET data_json = excluded.data_json, version = excluded.version, updated_at = excluded.updated_at";
        cmd.Parameters.AddWithValue("$r", roomId);
        cmd.Parameters.AddWithValue("$j", state.ToJsonString(J.Opts));
        cmd.Parameters.AddWithValue("$v", version);
        cmd.Parameters.AddWithValue("$now", now);
        cmd.ExecuteNonQuery();
    }

    // =====================================================================
    //  Автоматика: смена дня / авто-ресток / пассивная пустота
    // =====================================================================

    /// <summary>Проверяет shopClock и при необходимости начисляет дни, ресток и пассивную пустоту. Вызывать не чаще раза за запрос.</summary>
    public static bool RunTick(JsonObject state, RoomRec room, List<LogRow> logs, long now, out long gameDay)
    {
        gameDay = Math.Max(1, J.L(state["gameDay"], room.GameDay));
        var sc = J.Obj(state["shopClock"]);
        if (sc.Count == 0) { sc = DefaultShopClock(now); state["shopClock"] = sc; }
        long last = J.L(sc["lastRestockAt"], now);
        double intervalHours = J.D(sc["intervalHours"], 24);
        if (intervalHours <= 0) intervalHours = 24;
        bool auto = J.B(sc["autoRestock"], true);
        if (!auto || last <= 0) return false;
        long intervalMs = (long)Math.Round(intervalHours * 3600_000d);
        if (intervalMs <= 0) return false;
        long elapsed = now - last;
        if (elapsed < intervalMs) return false;
        long days = elapsed / intervalMs;
        if (days < 1) return false;
        days = Math.Min(days, 3650);

        long oldDay = gameDay;
        gameDay += days;
        sc["lastRestockAt"] = last + days * intervalMs;
        sc["intervalHours"] = intervalHours;
        sc["autoRestock"] = true;
        state["gameDay"] = gameDay;
        if (state["rooms"] is JsonArray rooms && rooms.Count > 0 && rooms[0] is JsonObject re)
            re["gameDay"] = gameDay;

        // Лавки: полный сток.
        foreach (var shop in J.Arr(state["shops"]).OfType<JsonObject>())
        {
            var items = J.Arr(shop["items"]);
            long beforeAvail = 0, totalSum = 0;
            bool changed = false;
            foreach (var it in items.OfType<JsonObject>())
            {
                int total = Math.Max(0, J.I(it["total"], 0));
                int avail = Math.Max(0, J.I(it["avail"], 0));
                beforeAvail += avail; totalSum += total;
                if (avail != total) { it["avail"] = total; changed = true; }
            }
            if (changed)
            {
                var row = new LogRow
                {
                    EntityType = "shop", EntityId = J.S(shop["id"], "shop"), EntityName = J.S(shop["name"], "Лавка"),
                    Action = "update", Visibility = "master",
                    Text = $"Лавка «{J.S(shop["name"], "Лавка")}» пополнила запасы (день {gameDay})."
                };
                row.Changes.Add(Ch("avail", "Наличие", beforeAvail, totalSum));
                logs.Add(row);
            }
        }

        // Пассивная пустота всем PC.
        var vd = J.Obj(state["void"]);
        if (state["void"] is not JsonObject) { vd = DefaultVoid(); state["void"] = vd; }
        var st = J.Obj(vd["settings"]);
        double perDay = Math.Max(0, J.D(st["perDay"], 3));
        var ent = vd["ent"] as JsonObject;
        if (ent == null) { ent = new JsonObject(); vd["ent"] = ent; }
        double add = perDay * days;
        if (add > 0)
        {
            foreach (var c in J.Arr(state["chars"]).OfType<JsonObject>())
            {
                var cid = J.S(c["id"]); if (cid.Length == 0) continue;
                var cname = J.S(c["name"], cid);
                if (ent[cid] is not JsonObject e) { e = new JsonObject { ["pct"] = 0, ["shownPct"] = 0, ["quests"] = new JsonArray() }; ent[cid] = e; }
                double oldPct = Math.Clamp(J.D(e["pct"], 0), 0, 100);
                double oldShown = Math.Clamp(e["shownPct"] != null ? J.D(e["shownPct"], oldPct) : oldPct, 0, 100);
                double newPct = Math.Clamp(oldPct + add, 0, 100);
                double newShown = Math.Clamp(oldShown + add, 0, 100);
                e["pct"] = newPct; e["shownPct"] = newShown;
                if (e["quests"] is not JsonArray) e["quests"] = new JsonArray();
                if (newPct == oldPct && newShown == oldShown) continue;
                logs.Add(Ch("pct", "Заражение пустотой (истинное)", oldPct, newPct) is JsonObject chMaster
                    ? new LogRow
                    {
                        EntityType = "void", EntityId = cid, EntityName = cname, Action = "update", Visibility = "master",
                        TargetCharacterId = null,
                        Text = $"Пустота усиливается: «{cname}» +{J.NumText(add)}% за {days} дн. (истинное заражение {J.NumText(oldPct)}% → {J.NumText(newPct)}%).",
                        Changes = new JsonArray(chMaster)
                    }
                    : new LogRow());
                if (newShown != oldShown)
                {
                    logs.Add(new LogRow
                    {
                        EntityType = "void", EntityId = cid, EntityName = cname, Action = "update", Visibility = "player",
                        TargetCharacterId = cid,
                        Text = $"Пустота усиливается: +{J.NumText(add)}% за {days} дн. ({J.NumText(oldShown)}% → {J.NumText(newShown)}%).",
                        Changes = new JsonArray(Ch("shownPct", "Заражение пустотой", oldShown, newShown))
                    });
                }
            }
        }

        // Смена дня — общая запись.
        logs.Add(new LogRow
        {
            EntityType = "time", EntityId = "gameDay", EntityName = "Календарь", Action = "update", Visibility = "room",
            Text = $"Наступил игровой день {gameDay} (прошло {days} дн.). Лавки пополнили запасы, пустота усилилась.",
            Changes = new JsonArray(Ch("gameDay", "Игровой день", oldDay, gameDay))
        });

        state["gameDay"] = gameDay;
        return true;
    }

    private static JsonObject Ch(string field, string label, JsonNode? before, JsonNode? after) => new()
    {
        ["field"] = field, ["label"] = label, ["before"] = before?.DeepClone(), ["after"] = after?.DeepClone()
    };

    private static JsonObject Ch(string field, string label, object? before, object? after) => new()
    {
        ["field"] = field, ["label"] = label, ["before"] = J.V(before), ["after"] = J.V(after)
    };

    // =====================================================================
    //  Пустота: обработка новых castLog (эскалация)
    // =====================================================================

    /// <summary>
    /// Для новых записей void.castLog (id которых ещё нет в processedCasts) начисляет заражение:
    /// gain = castBase + (число предыдущих кастов того же charId+spell) * escalation.
    /// Возвращает множество charId, для которых были начисления (их diff пустоты подавляется).
    /// </summary>
    public static HashSet<string> ProcessPendingCasts(JsonObject state, string? actorId, long now, List<LogRow> logs)
    {
        var castChars = new HashSet<string>();
        if (state["void"] is not JsonObject vd) return castChars;
        if (vd["castLog"] is not JsonArray castLog) return castChars;
        var processed = new JsonArray();
        var processedSet = new HashSet<string>();
        foreach (var x in J.Arr(vd["processedCasts"])) { var id = J.S(x, ""); if (id.Length > 0 && processedSet.Add(id)) processed.Add(id); }
        var st = J.Obj(vd["settings"]);
        double castBase = Math.Max(0, J.D(st["castBase"], 2));
        double escalation = Math.Max(0, J.D(st["escalation"], 2));
        var ent = vd["ent"] as JsonObject;
        if (ent == null) { ent = new JsonObject(); vd["ent"] = ent; }
        var counts = new Dictionary<string, int>();
        var names = new Dictionary<string, string>();
        foreach (var c in J.Arr(state["chars"]).OfType<JsonObject>()) names[J.S(c["id"])] = J.S(c["name"], J.S(c["id"]));
        foreach (var b in J.Arr(state["bestiary"]).OfType<JsonObject>()) if (!names.ContainsKey(J.S(b["id"]))) names[J.S(b["id"])] = J.S(b["name"], J.S(b["id"]));

        bool changed = false;
        foreach (var raw in castLog)
        {
            if (raw is not JsonObject entry) continue;
            var cid = J.S(entry["charId"]);
            var spell = J.S(entry["spell"]);
            var key = cid + "\u0001" + spell;
            int prev; counts.TryGetValue(key, out prev);
            var id = J.S(entry["id"]);
            if (id.Length == 0)
            {
                id = "cast-" + Guid.NewGuid().ToString("N")[..12];
                entry["id"] = id;
                changed = true;
            }
            if (processedSet.Contains(id))
            {
                counts[key] = prev + 1;
                continue;
            }
            // Новая запись: помечаем обработанной в любом случае.
            processed.Add(id); processedSet.Add(id);
            counts[key] = prev + 1;
            changed = true;
            if (cid.Length == 0)
            {
                entry["gain"] = 0;
                continue;
            }
            double gain = castBase + prev * escalation;
            var cname = names.TryGetValue(cid, out var n) ? n : cid;
            if (ent[cid] is not JsonObject e) { e = new JsonObject { ["pct"] = 0, ["shownPct"] = 0, ["quests"] = new JsonArray() }; ent[cid] = e; }
            double oldPct = Math.Clamp(J.D(e["pct"], 0), 0, 100);
            double oldShown = Math.Clamp(e["shownPct"] != null ? J.D(e["shownPct"], oldPct) : oldPct, 0, 100);
            double newPct = Math.Clamp(oldPct + gain, 0, 100);
            double newShown = Math.Clamp(oldShown + gain, 0, 100);
            e["pct"] = newPct; e["shownPct"] = newShown;
            if (e["quests"] is not JsonArray) e["quests"] = new JsonArray();
            entry["gain"] = gain;
            if (entry["at"] == null) entry["at"] = now;
            castChars.Add(cid);

            logs.Add(new LogRow
            {
                EntityType = "void", EntityId = cid, EntityName = cname, Action = "update", Visibility = "master",
                TargetCharacterId = null,
                Text = $"«{cname}» применяет «{spell}»: истинное заражение +{J.NumText(gain)}% ({J.NumText(oldPct)}% → {J.NumText(newPct)}%).",
                Changes = new JsonArray(
                    Ch("spell", "Заклинание", "", spell),
                    Ch("pct", "Заражение пустотой (истинное)", oldPct, newPct))
            });
            logs.Add(new LogRow
            {
                EntityType = "void", EntityId = cid, EntityName = cname, Action = "update", Visibility = "player",
                TargetCharacterId = cid,
                Text = $"«{cname}» применяет «{spell}»: пустота +{J.NumText(gain)}% ({J.NumText(oldShown)}% → {J.NumText(newShown)}%).",
                Changes = new JsonArray(
                    Ch("spell", "Заклинание", "", spell),
                    Ch("shownPct", "Заражение пустотой", oldShown, newShown))
            });
        }
        if (changed)
        {
            vd["processedCasts"] = processed;
            vd["castLog"] = castLog;
        }
        return castChars;
    }

    // =====================================================================
    //  Санитизация state для игрока
    // =====================================================================

    public static JsonObject? FindChar(JsonObject state, string? id)
    {
        if (string.IsNullOrEmpty(id)) return null;
        return J.Arr(state["chars"]).OfType<JsonObject>().FirstOrDefault(c => J.S(c["id"]) == id);
    }

    public static JsonObject? FindBestiary(JsonObject state, string? id)
    {
        if (string.IsNullOrEmpty(id)) return null;
        return J.Arr(state["bestiary"]).OfType<JsonObject>().FirstOrDefault(c => J.S(c["id"]) == id);
    }

    /// <summary>Свой PC игрока: из сессии, если он принадлежит пользователю, иначе первый PC этого владельца.</summary>
    public static string? ResolveOwnChar(JsonObject state, string userId, string? sessionCharId)
    {
        var chars = J.Arr(state["chars"]).OfType<JsonObject>().ToList();
        if (!string.IsNullOrEmpty(sessionCharId))
        {
            var sc = chars.FirstOrDefault(c => J.S(c["id"]) == sessionCharId);
            if (sc != null && J.S(sc["ownerId"]) == userId) return sessionCharId;
        }
        var own = chars.FirstOrDefault(c => J.S(c["ownerId"]) == userId);
        if (own == null) return null;
        var id = J.S(own["id"]);
        return id.Length > 0 ? id : null;
    }

    private static JsonObject? FindQuest(JsonObject state, string? id) =>
        string.IsNullOrEmpty(id) ? null : J.Arr(state["quests"]).OfType<JsonObject>().FirstOrDefault(q => J.S(q["id"]) == id);

    public static string AttitudeLabel(int value) => value <= -50 ? "враждебен" : value <= -20 ? "насторожен" : value < 20 ? "нейтрален" : value < 50 ? "дружелюбен" : "предан";

    private static int AttitudeTo(JsonObject best, string? ownCharId)
    {
        if (best["attitude"] is JsonObject a && ownCharId != null)
            return (int)Math.Clamp(J.L(a[ownCharId], 0), -100, 100);
        return 0;
    }

    private static (string Band, int Pct) HpApprox(JsonObject c)
    {
        long cur = J.L(c["hpCur"], 0), max = J.L(c["hpMax"], 0);
        if (cur <= 0) return ("при смерти", 0);
        if (max <= 0) return ("ранен", 0);
        int pct = (int)Math.Round(Math.Clamp((double)cur / max, 0, 1) * 100, MidpointRounding.AwayFromZero);
        return (cur >= max ? "цел" : "ранен", pct);
    }

    /// <summary>Доступен ли квест игроку (выдан, не отменён; личный — только своим персонажам).</summary>
    public static bool IsQuestVisibleTo(JsonObject q, string? ownCharId)
    {
        if (!J.B(q["issued"], false)) return false;
        var status = J.S(q["status"], "active");
        if (status == "cancelled") return false;
        var scope = J.S(q["scope"], "common");
        var charIds = J.StrArr(q["charIds"]);
        if (scope == "personal") return ownCharId != null && charIds.Contains(ownCharId);
        // common/party — общий; неизвестный scope с адресным списком считаем личным.
        if (scope != "common" && scope != "party" && charIds.Count > 0) return ownCharId != null && charIds.Contains(ownCharId);
        return true;
    }

    private static bool IsPersonalQuest(JsonObject q)
    {
        var scope = J.S(q["scope"], "common");
        if (scope == "personal") return true;
        return scope != "common" && scope != "party" && J.StrArr(q["charIds"]).Count > 0;
    }

    /// <summary>Полная санитизация документа для игрока. Секреты мастера, чужие листы и служебные поля не попадают в ответ.</summary>
    public static JsonObject SanitizeForPlayer(JsonObject full, RoomRec room, string userId, string username, string? ownCharId)
    {
        var res = new JsonObject();
        res["v"] = StateVersion;
        res["screen"] = J.S(full["screen"], "chars");
        res["playerScreen"] = J.S(full["playerScreen"], "sheet");
        res["session"] = new JsonObject
        {
            ["roomId"] = room.Id,
            ["role"] = "player",
            ["characterId"] = ownCharId,
            ["userId"] = userId,
            ["username"] = username
        };
        res["activeRoom"] = room.Id;
        long gameDay = Math.Max(1, J.L(full["gameDay"], room.GameDay));
        res["gameDay"] = gameDay;

        // --- rooms: только собственная комната, без inviteCode ---
        var roomEntry = J.Arr(full["rooms"]).OfType<JsonObject>().FirstOrDefault(r => J.S(r["id"]) == room.Id)
                        ?? J.Arr(full["rooms"]).OfType<JsonObject>().FirstOrDefault();
        JsonObject ro;
        if (roomEntry != null) ro = (JsonObject)roomEntry.DeepClone();
        else
        {
            ro = new JsonObject
            {
                ["id"] = room.Id, ["name"] = room.Name, ["mode"] = room.Mode, ["system"] = room.System,
                ["description"] = room.Description, ["players"] = 4, ["note"] = "", ["status"] = "active"
            };
        }
        ro.Remove("inviteCode");
        ro.Remove("invite_code");
        ro.Remove("masterId");
        ro.Remove("master_id");
        ro["id"] = room.Id;
        ro["role"] = "player";
        ro["gameDay"] = gameDay;
        res["rooms"] = new JsonArray(ro);

        // --- chars: свой полностью, чужие — только публичные поля для party-экрана ---
        var charNames = new Dictionary<string, string>();
        foreach (var c in J.Arr(full["chars"]).OfType<JsonObject>())
        {
            var cid = J.S(c["id"]);
            charNames[cid] = J.S(c["name"], cid);
        }
        var outChars = new JsonArray();
        foreach (var c in J.Arr(full["chars"]).OfType<JsonObject>())
        {
            var cid = J.S(c["id"]);
            if (ownCharId != null && cid == ownCharId)
            {
                outChars.Add(c.DeepClone());
                continue;
            }
            var p = new JsonObject();
            foreach (var k in new[] { "id", "name", "race", "cls", "subclass", "level", "portrait", "img", "conditions" })
                if (c.ContainsKey(k)) p[k] = c[k]?.DeepClone();
            if (!p.ContainsKey("level")) p["level"] = 1;
            var (band, pct) = HpApprox(c);
            p["hpBand"] = band;
            p["hpApproxPct"] = pct;
            // приблизительная пустота (только показываемое значение)
            if (J.Obj(full["void"])["ent"] is JsonObject entAllChars && entAllChars[cid] is JsonObject ce)
            {
                double shown = ce["shownPct"] != null ? J.D(ce["shownPct"], 0) : J.D(ce["pct"], 0);
                p["voidApprox"] = Math.Clamp((int)Math.Round(shown), 0, 100);
            }
            outChars.Add(p);
        }
        res["chars"] = outChars;

        // --- фракции: известные/открытые этому PC, только доступные участники ---
        var visibleNpcIds = new HashSet<string>();
        var outFactions = new JsonArray();
        foreach (var f in J.Arr(full["factions"]).OfType<JsonObject>())
        {
            bool known = J.B(f["known"], false);
            var visTo = J.StrArr(f["visibleTo"]);
            if (!known && !(ownCharId != null && visTo.Contains(ownCharId))) continue;
            var fo = new JsonObject();
            // goals и visibleTo — мастерские поля, игроку не отдаются (решение lead).
            foreach (var k in new[] { "id", "name", "img", "known", "country", "city", "info" })
                if (f.ContainsKey(k)) fo[k] = f[k]?.DeepClone();
            var membersOut = new JsonArray();
            foreach (var m in J.Arr(f["members"]).OfType<JsonObject>())
            {
                var npcId = J.S(m["npc"]);
                bool open = J.B(m["open"], false);
                var players = J.StrArr(m["players"]);
                if (!open && !(ownCharId != null && players.Contains(ownCharId))) continue;
                if (npcId.Length == 0) continue;
                visibleNpcIds.Add(npcId);
                var mo = new JsonObject
                {
                    ["npc"] = npcId,
                    ["open"] = open,
                    ["players"] = J.FromStrings(players)
                };
                var be = FindBestiary(full, npcId);
                if (be != null)
                {
                    mo["name"] = J.S(be["name"], npcId);
                    int att = AttitudeTo(be, ownCharId);
                    mo["attitude"] = att;
                    mo["attitudeLabel"] = AttitudeLabel(att);
                }
                membersOut.Add(mo);
            }
            fo["members"] = membersOut;
            outFactions.Add(fo);
        }
        res["factions"] = outFactions;

        // --- бестиарий: открытые через фракции + участники активного боя ---
        var combatIds = new HashSet<string>();
        foreach (var t in J.Arr(J.Obj(full["combat"])["tokens"]).OfType<JsonObject>())
        {
            var r = J.S(t["ref"]);
            if (r.StartsWith("best:")) combatIds.Add(r.Substring(5));
            else if (r.StartsWith("bestiary:")) combatIds.Add(r.Substring(9));
        }
        var outBestiary = new JsonArray();
        foreach (var b in J.Arr(full["bestiary"]).OfType<JsonObject>())
        {
            var bid = J.S(b["id"]);
            bool inCombat = combatIds.Contains(bid);
            bool viaFaction = visibleNpcIds.Contains(bid);
            if (!inCombat && !viaFaction) continue;
            var bo = new JsonObject();
            foreach (var k in new[] { "id", "name", "kind", "type", "cr", "portrait", "img", "publicDesc", "hpMax", "hpCur", "ac" })
                if (b.ContainsKey(k)) bo[k] = b[k]?.DeepClone();
            if (inCombat)
            {
                // боевым токенам нужны способности/атаки/защиты; fullDesc остаётся тайной мастера
                foreach (var k in new[] { "speed", "abilities", "attacks", "traits", "defenses" })
                    if (b.ContainsKey(k)) bo[k] = b[k]?.DeepClone();
            }
            int att = AttitudeTo(b, ownCharId);
            bo["attitude"] = att;
            bo["attitudeLabel"] = AttitudeLabel(att);
            outBestiary.Add(bo);
        }
        res["bestiary"] = outBestiary;

        // --- квесты: выданные, не отменённые; личные — только свои ---
        var outQuests = new JsonArray();
        foreach (var q in J.Arr(full["quests"]).OfType<JsonObject>())
        {
            if (!IsQuestVisibleTo(q, ownCharId)) continue;
            var qo = (JsonObject)q.DeepClone();
            // secretDesc — только если мастер явно открыл (secretHidden=false)
            if (J.B(q["secretHidden"], true)) qo.Remove("secretDesc");
            // charInfo — только своя запись
            var ci = q["charInfo"] as JsonObject;
            var ownCi = new JsonObject();
            if (ci != null && ownCharId != null && ci.TryGetPropertyValue(ownCharId, out var ownInfo))
                ownCi[ownCharId] = ownInfo?.DeepClone();
            qo["charInfo"] = ownCi;
            // notes: если это карта заметок по персонажам — только своя; playerNotes — только своя
            if (q["notes"] is JsonObject)
            {
                var no = new JsonObject();
                if (ownCharId != null && ((JsonObject)q["notes"]!).TryGetPropertyValue(ownCharId, out var nv)) no[ownCharId] = nv?.DeepClone();
                qo["notes"] = no;
            }
            if (q["playerNotes"] is JsonObject pn)
            {
                var pno = new JsonObject();
                if (ownCharId != null && pn.TryGetPropertyValue(ownCharId, out var pv))
                {
                    pno[ownCharId] = pv?.DeepClone();
                    if (q["notes"] is not JsonObject) qo["notes"] = pv?.DeepClone();
                }
                qo["playerNotes"] = pno;
            }
            outQuests.Add(qo);
        }
        res["quests"] = outQuests;

        // --- лавки: публичные поля без служебных ---
        var outShops = new JsonArray();
        foreach (var sh in J.Arr(full["shops"]).OfType<JsonObject>())
        {
            var so = new JsonObject();
            foreach (var k in new[] { "id", "name", "icon", "description" })
                if (sh.ContainsKey(k)) so[k] = sh[k]?.DeepClone();
            var itemsOut = new JsonArray();
            foreach (var it in J.Arr(sh["items"]).OfType<JsonObject>())
            {
                var io = new JsonObject();
                foreach (var k in new[] { "id", "name", "desc", "price", "avail", "total", "icon", "img" })
                    if (it.ContainsKey(k)) io[k] = it[k]?.DeepClone();
                itemsOut.Add(io);
            }
            so["items"] = itemsOut;
            outShops.Add(so);
        }
        res["shops"] = outShops;

        // --- события и лут-пулы игроку не отдаются ---
        res["events"] = new JsonObject { ["cats"] = new JsonArray(), ["list"] = new JsonArray(), ["last"] = null };
        res["lootPools"] = new JsonArray();
        res["loot"] = J.Obj(full["loot"]).Count > 0 ? J.Obj(full["loot"]).DeepClone() : new JsonObject { ["last"] = null };

        // --- пустота: только свой PC, pct = shownPct ---
        var fv = J.Obj(full["void"]);
        var v = new JsonObject();
        v["pool"] = fv["pool"] is JsonArray ? fv["pool"]!.DeepClone() : new JsonArray();
        v["settings"] = fv["settings"] is JsonObject ? fv["settings"]!.DeepClone() : new JsonObject { ["perDay"] = 3, ["castBase"] = 2, ["escalation"] = 2 };
        var entOut = new JsonObject();
        if (ownCharId != null && fv["ent"] is JsonObject entAll && entAll[ownCharId] is JsonObject oe)
        {
            var e = (JsonObject)oe.DeepClone();
            double shown = Math.Clamp(e["shownPct"] != null ? J.D(e["shownPct"], 0) : J.D(e["pct"], 0), 0, 100);
            e["shownPct"] = shown;
            e["pct"] = shown;
            if (e["quests"] is not JsonArray) e["quests"] = new JsonArray();
            entOut[ownCharId] = e;
        }
        v["ent"] = entOut;
        var ownCastLog = new JsonArray();
        foreach (var l in J.Arr(fv["castLog"]).OfType<JsonObject>())
            if (ownCharId != null && J.S(l["charId"]) == ownCharId) ownCastLog.Add(l.DeepClone());
        v["castLog"] = ownCastLog;
        v["processedCasts"] = new JsonArray();
        res["void"] = v;

        // --- прогресс: без real ---
        var prog = fv2(full["progress"]);
        var main = J.Obj(prog["main"]);
        main.Remove("real");
        prog["main"] = main;
        res["progress"] = prog;

        // --- сцены/бой: полностью (нужны для боя) ---
        res["activeScene"] = J.S(full["activeScene"], "sc1");
        res["scenes"] = J.Arr(full["scenes"]).DeepClone();
        res["combat"] = J.Obj(full["combat"]).Count > 0 ? J.Obj(full["combat"]).DeepClone() : new JsonObject();
        res["diceLog"] = J.Arr(full["diceLog"]).DeepClone();
        res["shopClock"] = J.Obj(full["shopClock"]).Count > 0 ? J.Obj(full["shopClock"]).DeepClone() : DefaultShopClock(Db.NowMs());
        return res;
    }

    private static JsonObject fv2(JsonNode? n)
    {
        var p = n is JsonObject o ? (JsonObject)o.DeepClone() : new JsonObject();
        if (p["main"] is not JsonObject) p["main"] = new JsonObject { ["name"] = "Кампания" };
        return p;
    }

    // =====================================================================
    //  PUT игроком: валидируемое слияние разрешённых частей
    // =====================================================================

    // ---- Канонические сигнатуры боя ----
    // Клиентский repairState/fixAb добавляет abilities[].self=false и res=null, канонизирует res/act/portrait/log.
    // Сравниваем бой по канонической сигнатуре, чтобы неизменённый (после клиентской нормализации) combat
    // не считался боевым действием и не приводил к 403 вне своего хода.

    private static JsonArray ResSig(JsonNode? res)
    {
        var arr = new JsonArray();
        foreach (var r in J.Arr(res).OfType<JsonObject>())
            arr.Add(new JsonObject
            {
                ["n"] = J.S(r["n"], "Ресурс"),
                ["used"] = Math.Max(0, J.I(r["used"], 0)),
                ["max"] = Math.Max(1, J.I(r["max"], 1))
            });
        return arr;
    }

    private static JsonArray AbilitiesSig(JsonNode? abilities)
    {
        var arr = new JsonArray();
        foreach (var a in J.Arr(abilities).OfType<JsonObject>())
        {
            var cost = J.S(a["cost"], "a");
            if (cost != "a" && cost != "b" && cost != "r" && cost != "f") cost = "a";
            var o = new JsonObject
            {
                ["n"] = J.S(a["n"], "Способность"),
                ["cost"] = cost,
                ["desc"] = J.S(a["desc"], ""),
                ["self"] = J.B(a["self"], false)
            };
            var dmg = J.S(a["dmg"], ""); if (dmg.Length > 0) o["dmg"] = dmg;
            var heal = J.S(a["heal"], ""); if (heal.Length > 0) o["heal"] = heal;
            var grant = J.S(a["grant"], ""); if (grant.Length > 0) o["grant"] = grant;
            o["res"] = a["res"] != null ? JsonValue.Create(J.I(a["res"], 0)) : null;
            arr.Add(o);
        }
        return arr;
    }

    private static JsonObject PortraitSig(JsonNode? p)
    {
        var po = J.Obj(p);
        return new JsonObject { ["icon"] = J.S(po["icon"], "user"), ["img"] = po["img"]?.DeepClone() };
    }

    private static JsonNode? CondSig(JsonNode? c)
    {
        if (c == null) return null;
        var kind = c.GetValueKind();
        if (kind == JsonValueKind.Null) return null;
        if (kind == JsonValueKind.String) return JsonValue.Create(J.S(c, ""));
        return c.DeepClone();
    }

    private static JsonArray TokensSig(JsonNode? tokens)
    {
        var arr = new JsonArray();
        foreach (var t in J.Arr(tokens).OfType<JsonObject>().OrderBy(x => J.S(x["id"], ""), StringComparer.Ordinal))
        {
            var act = J.Obj(t["act"]);
            arr.Add(new JsonObject
            {
                ["id"] = J.S(t["id"], ""), ["ref"] = J.S(t["ref"], ""), ["side"] = J.S(t["side"], "party"),
                ["name"] = J.S(t["name"], "Фишка"),
                ["x"] = J.I(t["x"], 0), ["y"] = J.I(t["y"], 0),
                ["hp"] = J.I(t["hp"], 0), ["hpMax"] = J.I(t["hpMax"], 10), ["ac"] = J.I(t["ac"], 10),
                ["init"] = J.I(t["init"], 10), ["speed"] = J.I(t["speed"], 30), ["moveUsed"] = J.I(t["moveUsed"], 0),
                ["act"] = new JsonObject { ["a"] = J.B(act["a"], false), ["b"] = J.B(act["b"], false), ["r"] = J.B(act["r"], false) },
                ["res"] = ResSig(t["res"]), ["abilities"] = AbilitiesSig(t["abilities"]),
                ["portrait"] = PortraitSig(t["portrait"]), ["conditions"] = CondSig(t["conditions"])
            });
        }
        return arr;
    }

    private static JsonObject CombatSignature(JsonObject scene)
    {
        var log = new JsonArray();
        foreach (var l in J.Arr(scene["log"]).OfType<JsonObject>())
            log.Add(new JsonObject { ["t"] = J.S(l["t"], ""), ["c"] = J.S(l["c"], "") });
        return new JsonObject
        {
            ["started"] = J.B(scene["started"], false),
            ["over"] = J.S(scene["over"], ""),
            ["round"] = Math.Max(1, J.I(scene["round"], 1)),
            ["turnIndex"] = Math.Max(0, J.I(scene["turnIndex"], 0)),
            ["order"] = J.FromStrings(J.StrArr(scene["order"])),
            ["tokens"] = TokensSig(scene["tokens"]),
            ["log"] = log
        };
    }

    /// <summary>Неизменяемые/защищённые боевые поля токена (канонические — терпимы к self=false/res=null от клиента).</summary>
    private static JsonObject FixedTokenSig(JsonObject t, bool own)
    {
        var o = new JsonObject
        {
            ["id"] = J.S(t["id"], ""), ["ref"] = J.S(t["ref"], ""), ["side"] = J.S(t["side"], "party"),
            ["hpMax"] = J.I(t["hpMax"], 10), ["ac"] = J.I(t["ac"], 10), ["init"] = J.I(t["init"], 10), ["speed"] = J.I(t["speed"], 30),
            ["abilities"] = AbilitiesSig(t["abilities"]), ["res"] = ResSig(t["res"])
        };
        if (!own)
        {
            o["name"] = J.S(t["name"], "Фишка");
            o["x"] = J.I(t["x"], 0); o["y"] = J.I(t["y"], 0);
            o["portrait"] = PortraitSig(t["portrait"]);
        }
        return o;
    }

    /// <summary>Оставляет от сцены только боевые поля, разрешённые игроку (карта/название/started не меняются).</summary>
    private static JsonObject ApplyPlayerCombat(JsonObject oldCombat, JsonObject newCombat, string oldActive, string? ownCharId)
    {
        GuardPlayerCombat(oldCombat, newCombat, ownCharId);
        var applied = (JsonObject)oldCombat.DeepClone();
        applied["id"] = oldActive;
        foreach (var k in new[] { "tokens", "order", "turnIndex", "round", "over", "log" })
            if (newCombat.ContainsKey(k)) applied[k] = newCombat[k]?.DeepClone();
        return NormalizeScene(applied, oldActive);
    }

    private static void GuardPlayerCombat(JsonObject oldC, JsonObject newC, string? ownCharId)
    {
        if (ownCharId == null)
            throw new ApiException(403, "У вас нет персонажа для действий в бою.", "no_character");
        if (!J.B(oldC["started"], false))
            throw new ApiException(403, "Бой ещё не начат — действия в бою доступны только в свой ход.");
        if (!J.B(newC["started"], false))
            throw new ApiException(403, "Начинать, сбрасывать или завершать бой может только мастер.");

        var oldOrder = J.StrArr(oldC["order"]);
        var newOrder = J.StrArr(newC["order"]);
        if (!oldOrder.SequenceEqual(newOrder))
            throw new ApiException(403, "Игрок не может менять порядок инициативы.");
        var oldTokens = J.Arr(oldC["tokens"]).OfType<JsonObject>().ToList();
        var newTokens = J.Arr(newC["tokens"]).OfType<JsonObject>().ToList();
        if (oldTokens.Count != newTokens.Count ||
            oldTokens.Any(t => newTokens.All(n => J.S(n["id"]) != J.S(t["id"]))))
            throw new ApiException(403, "Игрок не может добавлять или удалять фишки.");

        var own = oldTokens.FirstOrDefault(t => J.S(t["ref"]) == "char:" + ownCharId);
        if (own == null)
            throw new ApiException(403, "Ваша фишка не участвует в бою.");
        var ownId = J.S(own["id"]);
        var oldIdx = Math.Clamp(J.I(oldC["turnIndex"], 0), 0, Math.Max(0, oldOrder.Count - 1));
        var curTokId = oldOrder.Count > 0 ? oldOrder[oldIdx] : null;
        if (curTokId == null || curTokId != ownId)
            throw new ApiException(403, "Сейчас не ваш ход.");

        var newOwn = newTokens.First(t => J.S(t["id"]) == ownId);

        // Чужие фишки: можно только здоровье/состояния/сброс действий при передаче хода; позицию и статы — нельзя.
        // Сравнение каноническое (abilities[].self=false/res=null от клиентской нормализации не считаются изменением).
        foreach (var ot in oldTokens.Where(t => J.S(t["id"]) != ownId))
        {
            var nt = newTokens.First(t => J.S(t["id"]) == J.S(ot["id"]));
            if (!J.Eq(FixedTokenSig(ot, false), FixedTokenSig(nt, false)))
                throw new ApiException(403, $"Игрок не может изменять чужую фишку «{J.S(ot["name"], "без имени")}» (кроме здоровья и состояний).");
        }

        // Своя фишка: можно позицию, движение, действия, ресурсы, здоровье, состояния (и косметику name/portrait/img).
        // Боевые параметры (ac/speed/hpMax/abilities/ref) менять нельзя.
        if (J.S(newOwn["ref"], "") != "char:" + ownCharId)
            throw new ApiException(403, "Нельзя менять привязку своей фишки к другому персонажу.");
        if (!J.Eq(FixedTokenSig(own, true), FixedTokenSig(newOwn, true)))
            throw new ApiException(403, "Игрок не может менять боевые параметры своей фишки (кроме позиции, действий, ресурсов и здоровья).");

        int oldX = J.I(own["x"], 0), oldY = J.I(own["y"], 0);
        int newX = J.I(newOwn["x"], oldX), newY = J.I(newOwn["y"], oldY);
        int oldUsed = Math.Max(0, J.I(own["moveUsed"], 0));
        int newUsed = Math.Max(0, J.I(newOwn["moveUsed"], oldUsed));
        int speed = Math.Max(0, J.I(own["speed"], 30));
        bool wrappedTurn = J.I(newC["round"], 1) > J.I(oldC["round"], 1) && J.I(newC["turnIndex"], oldIdx) == oldIdx;

        if (newX != oldX || newY != oldY)
        {
            var map = J.Obj(oldC["map"]);
            int cols = Math.Clamp(J.I(map["cols"], 15), 8, 26);
            int rows = Math.Clamp(J.I(map["rows"], 9), 6, 18);
            if (newX < 0 || newY < 0 || newX >= cols || newY >= rows)
                throw new ApiException(403, "Нельзя выйти за пределы карты.");
            string Cell(int x, int y)
            {
                if (map["grid"] is not JsonArray grid || y < 0 || y >= grid.Count) return "#";
                var row = J.S(grid[y], "");
                return x >= 0 && x < row.Length ? row[x].ToString() : ".";
            }
            var ch = Cell(newX, newY);
            if (ch == "#" || ch == "p" || ch == "~")
                throw new ApiException(403, "Нельзя переместиться в стену или препятствие.");
            foreach (var ot in newTokens.Where(t => J.S(t["id"]) != ownId && J.L(t["hp"], 1) > 0))
                if (J.I(ot["x"], -1) == newX && J.I(ot["y"], -1) == newY)
                    throw new ApiException(403, "Клетка занята другой фишкой.");
            int cost = Math.Max(Math.Abs(newX - oldX), Math.Abs(newY - oldY)) * 5;
            if (cost > speed - oldUsed)
                throw new ApiException(403, "Недостаточно скорости для такого перемещения.");
            if (newUsed < oldUsed + cost)
                throw new ApiException(403, "Некорректный расход перемещения.");
            if (newUsed > speed)
                throw new ApiException(403, "Превышен лимит скорости за ход.");
        }
        else if (newUsed < oldUsed && !wrappedTurn)
        {
            throw new ApiException(403, "Нельзя сбрасывать израсходованное перемещение вне передачи хода.");
        }

        int newIdx = J.I(newC["turnIndex"], oldIdx);
        if (newIdx < 0 || newIdx >= Math.Max(1, oldOrder.Count))
            throw new ApiException(403, "Некорректный индекс хода.");
        if (J.I(newC["round"], 1) < J.I(oldC["round"], 1))
            throw new ApiException(403, "Нельзя уменьшать номер раунда.");
    }

    /// <summary>
    /// PUT игроком. Берём полный старый документ и накатываем только разрешённое:
    /// свой PC (с учётом editAllowed и защищённых полей), задачи/заметки доступных квестов,
    /// боевые действия в активной сцене и новые записи void.castLog. Всё остальное игнорируется.
    /// </summary>
    public static JsonObject MergePlayerState(JsonObject oldState, JsonObject incoming, RoomRec room, string userId, string? ownCharId, long now)
    {
        var newState = (JsonObject)oldState.DeepClone();

        // ---------- 1. Свой персонаж ----------
        if (ownCharId != null)
        {
            var oldOwn = FindChar(oldState, ownCharId);
            var newOwn = FindChar(newState, ownCharId);
            var inOwn = J.Arr(incoming["chars"]).OfType<JsonObject>().FirstOrDefault(c => J.S(c["id"]) == ownCharId);
            if (oldOwn != null && newOwn != null && inOwn != null)
            {
                bool editAllowed = J.B(oldOwn["editAllowed"], true);
                // Первичное сохранение анкеты, созданной игроком в полном листе: до этого персонаж
                // хранит только дефолты BuildNewCharacter, поэтому один раз разрешаем задать
                // уровень/опыт/монеты/бонус владения из анкеты. Все последующие PUT их снова защищают.
                bool firstLegacySheet = !oldOwn.ContainsKey("legacySheet") && inOwn.ContainsKey("legacySheet");
                if (editAllowed)
                {
                    // Защищённые поля: id, ownerId, editAllowed, level, xp, coins, prof — только мастер/покупки.
                    var locked = new HashSet<string> { "id", "ownerId", "editAllowed", "level", "xp", "coins", "prof" };
                    foreach (var kv in inOwn)
                    {
                        if (locked.Contains(kv.Key) && !firstLegacySheet) continue;
                        newOwn[kv.Key] = kv.Value?.DeepClone();
                    }
                }
                else
                {
                    foreach (var k in new[] { "notes", "inventory", "img" })
                        if (inOwn.ContainsKey(k)) newOwn[k] = inOwn[k]?.DeepClone();
                }
                newOwn["id"] = ownCharId;
                newOwn["ownerId"] = J.S(oldOwn["ownerId"], userId);
                newOwn["editAllowed"] = editAllowed;
                // Страховка: защищённые поля всегда остаются старыми (level/xp/coins не поднимаются в обход мастера/покупок).
                if (!firstLegacySheet || !editAllowed)
                {
                    foreach (var k in new[] { "level", "xp", "coins", "prof" })
                    {
                        if (oldOwn.ContainsKey(k)) newOwn[k] = oldOwn[k]?.DeepClone();
                        else newOwn.Remove(k);
                    }
                }
            }
        }

        // ---------- 2. Квесты: только tasks[].state и заметки для себя ----------
        var inQuests = J.Arr(incoming["quests"]).OfType<JsonObject>().GroupBy(q => J.S(q["id"])).Where(g => g.Key.Length > 0).ToDictionary(g => g.Key, g => g.First());
        foreach (var oldQ in J.Arr(oldState["quests"]).OfType<JsonObject>())
        {
            var qid = J.S(oldQ["id"]);
            if (!IsQuestVisibleTo(oldQ, ownCharId)) continue;
            if (!inQuests.TryGetValue(qid, out var inQ)) continue;
            var newQ = FindQuest(newState, qid);
            if (newQ == null) continue;

            // tasks[].state — по id задания (fallback по индексу)
            var oldTasks = J.Arr(oldQ["tasks"]).OfType<JsonObject>().ToList();
            var inTasks = J.Arr(inQ["tasks"]).OfType<JsonObject>().ToList();
            var newTasks = J.Arr(newQ["tasks"]).OfType<JsonObject>().ToList();
            for (int i = 0; i < oldTasks.Count && i < newTasks.Count; i++)
            {
                var ot = oldTasks[i];
                var oid = J.S(ot["id"]);
                var inT = (!string.IsNullOrEmpty(oid) ? inTasks.FirstOrDefault(t => J.S(t["id"]) == oid) : null) ?? (i < inTasks.Count ? inTasks[i] : null);
                if (inT == null || inT["state"] is not JsonValue) continue;
                var st = J.S(inT["state"], "").Trim();
                if (st.Length == 0 || st.Length > 32) continue;
                newTasks[i]["state"] = st;
            }

            // notes: поддерживаем и строку (личная заметка), и карту {charId: text}
            if (inQ.ContainsKey("notes"))
            {
                var inNotes = inQ["notes"];
                if (inNotes is JsonObject inObj)
                {
                    if (ownCharId != null && inObj.TryGetPropertyValue(ownCharId, out var val) && val is JsonValue)
                    {
                        var oldNotes = newQ["notes"];
                        var notesObj = oldNotes is JsonObject no ? no : new JsonObject();
                        notesObj[ownCharId] = val.DeepClone();
                        newQ["notes"] = notesObj;
                    }
                }
                else if (inNotes is JsonValue sv && sv.TryGetValue<string>(out var sval))
                {
                    var oldNotes = newQ["notes"];
                    if (oldNotes is JsonObject no)
                    {
                        if (ownCharId != null) no[ownCharId] = sval;
                    }
                    else if (ownCharId != null)
                    {
                        // Личная заметка игрока не должна утекать другим: храним в playerNotes[charId].
                        var pn = newQ["playerNotes"] is JsonObject pno ? pno : new JsonObject();
                        pn[ownCharId] = sval;
                        newQ["playerNotes"] = pn;
                    }
                }
            }
        }

        // ---------- 3. Бой: только активная сцена, с серверными guard'ами ----------
        var oldCombat = J.Obj(oldState["combat"]);
        var oldActive = J.S(oldState["activeScene"], J.S(oldCombat["id"], "sc1"));
        JsonObject? candidate = incoming["combat"] as JsonObject;
        if (candidate == null && incoming["scenes"] is JsonArray inScenes)
            candidate = inScenes.OfType<JsonObject>().FirstOrDefault(s => J.S(s["id"]) == oldActive);
        if (candidate != null)
        {
            var cand = NormalizeScene((JsonObject)candidate.DeepClone(), oldActive);
            cand["id"] = oldActive;
            // Каноническое сравнение: если бой фактически не менялся (клиент лишь добавил self=false/res=null и т.п.) —
            // не запускаем guard и не считаем это боевым действием (иначе PUT заметок вне своего хода падал 403).
            if (!J.Eq(CombatSignature(oldCombat), CombatSignature(cand)))
            {
                var applied = ApplyPlayerCombat(oldCombat, cand, oldActive, ownCharId);
                if (oldState["scenes"] is JsonArray oldScenes)
                {
                    var scenesOut = new JsonArray();
                    bool replaced = false;
                    foreach (var sc in oldScenes.OfType<JsonObject>())
                    {
                        if (J.S(sc["id"]) == oldActive) { scenesOut.Add(applied.DeepClone()); replaced = true; }
                        else scenesOut.Add(sc.DeepClone());
                    }
                    if (!replaced) scenesOut.Add(applied.DeepClone());
                    newState["scenes"] = scenesOut;
                }
                newState["combat"] = applied.DeepClone();
                newState["activeScene"] = oldActive;
            }
        }

        // ---------- 4. Пустота: только новые castLog своего PC ----------
var oldVoid = J.Obj(oldState["void"]);
var newVoid = J.Obj(newState["void"]);
// Герой может сам менять только показываемое значение Ползунком в своём листе
// (как в исходном листе Site.html). Истинное pct и назначенные побочки остаются за мастером.
if (ownCharId != null)
{
    var ownCharOld = FindChar(oldState, ownCharId);
    bool canEditVoidShown = ownCharOld == null || J.B(ownCharOld["editAllowed"], true);
    var incomingVoidEnt = J.Obj(J.Obj(incoming["void"])["ent"]);
    if (canEditVoidShown && incomingVoidEnt[ownCharId] is JsonObject inOwnVoid && inOwnVoid["shownPct"] != null)
    {
        if (newVoid["ent"] is not JsonObject newEnt) { newEnt = new JsonObject(); newVoid["ent"] = newEnt; }
        if (newEnt[ownCharId] is not JsonObject ownVoidTarget)
        {
            ownVoidTarget = new JsonObject { ["pct"] = 0, ["shownPct"] = 0, ["quests"] = new JsonArray() };
            newEnt[ownCharId] = ownVoidTarget;
        }
        double shownV = Math.Clamp(J.D(inOwnVoid["shownPct"], J.D(ownVoidTarget["shownPct"], 0)), 0, 100);
        ownVoidTarget["shownPct"] = Math.Round(shownV);
    }
}
var oldLog = J.Arr(oldVoid["castLog"]).OfType<JsonObject>().ToList();
        var oldIds = new HashSet<string>(oldLog.Select(l => J.S(l["id"])).Where(x => x.Length > 0));
        if (ownCharId != null && J.Obj(incoming["void"])["castLog"] is JsonArray inCast)
        {
            if (newVoid["castLog"] is not JsonArray newLog) { newLog = new JsonArray(); newVoid["castLog"] = newLog; }
            int added = 0;
            foreach (var raw in inCast)
            {
                if (raw is not JsonObject e) continue;
                if (J.S(e["charId"]) != ownCharId) continue; // чужой PC кастовать нельзя
                var spell = J.S(e["spell"], "").Trim();
                if (spell.Length == 0) continue;
                var eid = J.S(e["id"], "");
                if (eid.Length == 0) eid = "cast-" + Guid.NewGuid().ToString("N")[..12];
                if (oldIds.Contains(eid)) continue; // повторная отправка уже обработанного cast-id
                var ne = (JsonObject)e.DeepClone();
                ne["id"] = eid;
                ne["charId"] = ownCharId;
                ne["spell"] = spell;
                if (ne["at"] == null) ne["at"] = now;
                newLog.Add(ne);
                oldIds.Add(eid);
                if (++added >= 50) break;
            }
        }
        newVoid["processedCasts"] = J.CloneArr(oldVoid["processedCasts"]);

        // Всё остальное (bestiary, factions, shops, events, lootPools, progress, rooms, gameDay,
        // diceLog, void.settings/pool/ent, чужие PC) уже взято из oldState и не изменено.
        return newState;
    }

    /// <summary>
    /// Синхронизация HP между токенами всех сцен, листами PC и бестиарием:
    ///  - токен char:&lt;id&gt; ↔ chars[id].hpCur/hpMax;
    ///  - токен best:&lt;id&gt; ↔ bestiary[id].hpCur/hpMax (если на существо ссылается ровно один токен);
    ///  - изменение листа/бестиария переносится на все токены, чьи HP не менялись в этом же PUT;
    ///  - в конце combat снова становится точной копией scenes[activeScene].
    /// </summary>
    public static void SyncCombatHp(JsonObject oldState, JsonObject newState)
    {
        Dictionary<string, JsonObject> Index(JsonNode? arr) => J.Arr(arr).OfType<JsonObject>()
            .GroupBy(x => J.S(x["id"])).Where(g => g.Key.Length > 0).ToDictionary(g => g.Key, g => g.First());

        var oldScenes = J.Arr(oldState["scenes"]).OfType<JsonObject>().ToList();
        var newScenes = J.Arr(newState["scenes"]).OfType<JsonObject>().ToList();
        var oldCombat = J.Obj(oldState["combat"]);
        var oldScenesById = new Dictionary<string, JsonObject>();
        foreach (var s in oldScenes) { var sid = J.S(s["id"]); if (sid.Length > 0) oldScenesById[sid] = s; }
        var oldCombatId = J.S(oldCombat["id"], "");
        if (oldCombatId.Length > 0 && !oldScenesById.ContainsKey(oldCombatId)) oldScenesById[oldCombatId] = oldCombat;
        var oldTok = new Dictionary<string, JsonObject>();
        foreach (var s in oldScenesById.Values)
            foreach (var t in J.Arr(s["tokens"]).OfType<JsonObject>())
                oldTok[J.S(s["id"]) + "\u0001" + J.S(t["id"])] = t;

        var oldChars = Index(oldState["chars"]);
        var newChars = Index(newState["chars"]);
        var oldBest = Index(oldState["bestiary"]);
        var newBest = Index(newState["bestiary"]);

        // Сколько токенов ссылается на каждое существо (для однозначной синхронизации bestiary ↔ token).
        var bestTokenCount = new Dictionary<string, int>();
        foreach (var s in newScenes)
            foreach (var t in J.Arr(s["tokens"]).OfType<JsonObject>())
            {
                var r = J.S(t["ref"]);
                if (r.StartsWith("best:")) { var bid = r.Substring(5); bestTokenCount[bid] = bestTokenCount.GetValueOrDefault(bid) + 1; }
            }

        // Переносит изменение HP между токеном (hp/hpMax) и источником (hpCur/hpMax):
        // если изменён только токен — обновляем источник; если только источник — токен; если оба — не трогаем.
        void SyncPair(JsonObject ot, JsonObject nt, JsonObject osrc, JsonObject nsrc)
        {
            int oldSrcMax = J.I(osrc["hpMax"], 10), newSrcMax = J.I(nsrc["hpMax"], oldSrcMax);
            int oldTokMax = J.I(ot["hpMax"], oldSrcMax), newTokMax = J.I(nt["hpMax"], oldTokMax);
            if (newSrcMax != oldSrcMax && newTokMax == oldTokMax)
            {
                newTokMax = Math.Max(1, newSrcMax);
                nt["hpMax"] = newTokMax;
            }
            else if (newTokMax != oldTokMax && newSrcMax == oldSrcMax)
            {
                newSrcMax = Math.Max(1, newTokMax);
                nsrc["hpMax"] = newSrcMax;
                newTokMax = newSrcMax;
            }

            int oldSrcHp = J.I(osrc["hpCur"], 0), newSrcHp = J.I(nsrc["hpCur"], oldSrcHp);
            int oldTokHp = J.I(ot["hp"], 0), newTokHp = J.I(nt["hp"], oldTokHp);
            bool tokChanged = newTokHp != oldTokHp;
            bool srcChanged = newSrcHp != oldSrcHp;
            if (tokChanged && !srcChanged)
            {
                nsrc["hpCur"] = Math.Clamp(newTokHp, 0, Math.Max(0, newSrcMax));
            }
            else if (srcChanged && !tokChanged)
            {
                nt["hp"] = Math.Clamp(newSrcHp, 0, Math.Max(1, newTokMax));
            }
            else if (newSrcMax != oldSrcMax || newTokMax != oldTokMax)
            {
                nt["hp"] = Math.Clamp(J.I(nt["hp"], newTokHp), 0, Math.Max(1, newTokMax));
                nsrc["hpCur"] = Math.Clamp(J.I(nsrc["hpCur"], newSrcHp), 0, Math.Max(0, newSrcMax));
            }
        }

        // Все сцены (включая неактивные): токен ↔ лист PC / бестиарий.
        foreach (var sc in newScenes)
        {
            var sid = J.S(sc["id"]);
            foreach (var nt in J.Arr(sc["tokens"]).OfType<JsonObject>())
            {
                if (!oldTok.TryGetValue(sid + "\u0001" + J.S(nt["id"]), out var ot)) continue; // новый токен не перезаписываем
                var r = J.S(nt["ref"]);
                if (r.StartsWith("char:"))
                {
                    var cid = r.Substring(5);
                    if (oldChars.TryGetValue(cid, out var oc) && newChars.TryGetValue(cid, out var nc)) SyncPair(ot, nt, oc, nc);
                }
                else if (r.StartsWith("best:"))
                {
                    var bid = r.Substring(5);
                    if (bestTokenCount.GetValueOrDefault(bid, 0) != 1) continue;
                    if (oldBest.TryGetValue(bid, out var ob) && newBest.TryGetValue(bid, out var nb)) SyncPair(ot, nt, ob, nb);
                }
            }
        }

        // combat всегда = scenes[activeScene].
        var activeId = J.S(newState["activeScene"], "");
        var activeScene = newScenes.FirstOrDefault(s => J.S(s["id"]) == activeId) ?? newScenes.FirstOrDefault();
        if (activeScene != null) newState["combat"] = activeScene.DeepClone();
    }
    // =====================================================================
    //  PUT мастером: полная замена с защитой служебных полей
    // =====================================================================

    private static void NormalizeScenesForMaster(JsonObject oldState, JsonObject newState)
    {
        var oldCombat = J.Obj(oldState["combat"]);
        var oldActive = J.S(oldState["activeScene"], J.S(oldCombat["id"], "sc1"));
        var oldScenes = J.Arr(oldState["scenes"]).OfType<JsonObject>().ToList();
        var inScenes = (newState["scenes"] as JsonArray)?.OfType<JsonObject>().ToList() ?? new List<JsonObject>();
        var inCombat = newState["combat"] as JsonObject;
        var inActive = J.S(newState["activeScene"], "");

        var scenes = new List<JsonObject>();
        foreach (var sc in inScenes) scenes.Add(NormalizeScene(sc, "sc" + (scenes.Count + 1)));

        string active;
        if (inActive.Length > 0 && scenes.Any(s => J.S(s["id"]) == inActive)) active = inActive;
        else if (inActive.Length == 0 && inCombat != null && J.S(inCombat["id"]).Length > 0 &&
                 (scenes.Count == 0 || scenes.Any(s => J.S(s["id"]) == J.S(inCombat["id"])))) active = J.S(inCombat["id"]);
        else if (scenes.Any(s => J.S(s["id"]) == oldActive)) active = oldActive;
        else if (scenes.Count > 0) active = J.S(scenes[0]["id"]);
        else active = oldActive.Length > 0 ? oldActive : "sc1";

        var oldSceneForNew = oldScenes.FirstOrDefault(s => J.S(s["id"]) == active);
        if (oldSceneForNew == null && active == oldActive) oldSceneForNew = oldCombat;
        var inScene = scenes.FirstOrDefault(s => J.S(s["id"]) == active);

        JsonObject chosen;
        if (inCombat != null)
        {
            if (inScene != null)
            {
                // combat считается актуальным для активной сцены, только если его id совпадает с activeScene.
                // Иначе это «застрявшее» зеркало другой сцены (например, клиент переключил activeScene) — берём сцену из scenes.
                bool combatMatchesActive = J.S(inCombat["id"], "") == active;
                if (!combatMatchesActive)
                {
                    chosen = inScene;
                }
                else
                {
                // Каноническое сравнение: клиентская нормализация (self=false/res=null и т.п.) не считается изменением боя.
                bool combatChanged = !J.Eq(CombatSignature(inCombat), CombatSignature(oldCombat));
                bool sceneChanged = oldSceneForNew == null || !J.Eq(CombatSignature(inScene), CombatSignature(oldSceneForNew));
                if (active == oldActive)
                {
                    // Если оба источника изменились и расходятся — приоритет у combat (как в контракте:
                    // combat записывается в scenes[activeScene]); если изменился только один — берём его.
                    chosen = combatChanged ? inCombat : (sceneChanged ? inScene : inCombat);
                }
                else
                {
                    // Переключили активную сцену: устаревший combat не должен затирать новую сцену.
                    chosen = (combatChanged && !sceneChanged) ? inCombat : inScene;
                }
                }
            }
            else chosen = inCombat;
        }
        else if (inScene != null) chosen = inScene;
        else chosen = oldSceneForNew ?? (active == oldActive ? oldCombat : null) ?? MakeDefaultScene(active, "Сцена");

        var chosenClone = NormalizeScene((JsonObject)chosen.DeepClone(), active);
        chosenClone["id"] = active;
        var scenesOut = new JsonArray();
        bool placed = false;
        foreach (var sc in scenes)
        {
            if (J.S(sc["id"]) == active) { scenesOut.Add(chosenClone.DeepClone()); placed = true; }
            else scenesOut.Add(sc);
        }
        if (!placed) scenesOut.Add(chosenClone.DeepClone());
        newState["scenes"] = scenesOut;
        newState["activeScene"] = active;
        newState["combat"] = chosenClone.DeepClone();
    }

    /// <summary>
    /// PUT мастером. Полная замена документа, но:
    ///  - нельзя сменить id комнаты, inviteCode, владельца существующих PC, роль;
    ///  - нельзя откатить gameDay назад (тик уже применён к oldState);
    ///  - combat/scenes синхронизируются, комнаты/служебные журналы защищены;
    ///  - ownerId новых PC — только участник комнаты; остальным по умолчанию становится мастер.
    /// </summary>
    public static JsonObject BuildMasterState(JsonObject oldState, JsonObject incoming, RoomRec room, HashSet<string> memberIds, string actorId, long now)
    {
        var newState = (JsonObject)incoming.DeepClone();
        newState["v"] = StateVersion;
        newState["activeRoom"] = room.Id;
        newState["session"] = null;

        long oldDay = Math.Max(1, J.L(oldState["gameDay"], room.GameDay));
        long inDay = incoming.ContainsKey("gameDay") ? J.L(incoming["gameDay"], oldDay) : oldDay;
        long newDay = Math.Max(oldDay, Math.Max(1, inDay));
        newState["gameDay"] = newDay;

        // --- комнаты: одна запись, id/inviteCode/role неизменяемы ---
        var oldRoomEntry = J.Arr(oldState["rooms"]).OfType<JsonObject>().FirstOrDefault(r => J.S(r["id"]) == room.Id)
                           ?? J.Arr(oldState["rooms"]).OfType<JsonObject>().FirstOrDefault();
        JsonObject roomEntry;
        if (incoming["rooms"] is JsonArray inRooms && inRooms.Count > 0 && inRooms[0] is JsonObject ir)
            roomEntry = (JsonObject)ir.DeepClone();
        else if (oldRoomEntry != null) roomEntry = (JsonObject)oldRoomEntry.DeepClone();
        else roomEntry = RoomEntry(room, "master", newDay);
        if (incoming["rooms"] is JsonArray inRooms2 && inRooms2.Count > 1)
        {
            // мультикомнатность в state не поддерживаем: в документе всегда только своя комната
            roomEntry = (JsonObject)inRooms2[0]!.DeepClone();
        }
        if (J.S(roomEntry["name"], "").Trim().Length == 0) roomEntry["name"] = room.Name;
        var modeIn = J.S(roomEntry["mode"], room.Mode).ToLowerInvariant();
        roomEntry["mode"] = modeIn == "oneshot" ? "oneshot" : "campaign";
        if (J.S(roomEntry["system"], "").Trim().Length == 0) roomEntry["system"] = room.System;
        if (roomEntry["description"] == null) roomEntry["description"] = room.Description;
        roomEntry["id"] = room.Id;
        roomEntry["inviteCode"] = room.InviteCode;
        roomEntry["role"] = "master";
        roomEntry["gameDay"] = newDay;
        if (roomEntry["players"] == null) roomEntry["players"] = oldRoomEntry?["players"]?.DeepClone() ?? 4;
        if (roomEntry["status"] == null) roomEntry["status"] = "active";
        newState["rooms"] = new JsonArray(roomEntry);

        // --- контентные массивы: полная замена (отсутствует => пусто) ---
        foreach (var k in new[] { "chars", "bestiary", "factions", "quests", "shops", "lootPools" })
            if (incoming[k] is not JsonArray) newState[k] = new JsonArray();

        // --- персонажи: защита ownerId, уникальные id ---
        var oldChars = J.Arr(oldState["chars"]).OfType<JsonObject>().ToList();
        var seenCharIds = new HashSet<string>();
        var charsOut = new JsonArray();
        foreach (var c in J.Arr(newState["chars"]).OfType<JsonObject>())
        {
            var cObj = (JsonObject)c.DeepClone();
            var cid = J.S(cObj["id"], "");
            if (cid.Length == 0) { cid = "c-" + Guid.NewGuid().ToString("N")[..8]; cObj["id"] = cid; }
            if (!seenCharIds.Add(cid))
                throw new ApiException(400, $"Дублирующийся id персонажа: {cid}");
            var oldC = oldChars.FirstOrDefault(x => J.S(x["id"]) == cid);
            if (oldC != null)
            {
                // владелец существующего PC не меняется
                if (oldC.ContainsKey("ownerId")) cObj["ownerId"] = oldC["ownerId"]?.DeepClone();
                else cObj.Remove("ownerId");
            }
            else
            {
                var owner = J.S(cObj["ownerId"], "");
                if (owner.Length == 0 || !memberIds.Contains(owner)) owner = actorId;
                cObj["ownerId"] = owner;
                if (cObj["editAllowed"] == null) cObj["editAllowed"] = true;
            }
            charsOut.Add(cObj);
        }
        newState["chars"] = charsOut;

        // --- бестиарий: гарантируем id ---
        var seenBest = new HashSet<string>();
        foreach (var b in J.Arr(newState["bestiary"]).OfType<JsonObject>())
        {
            var bid = J.S(b["id"], "");
            if (bid.Length == 0) { bid = "npc-" + Guid.NewGuid().ToString("N")[..8]; b["id"] = bid; }
            if (!seenBest.Add(bid)) throw new ApiException(400, $"Дублирующийся id существа: {bid}");
        }

        // --- события ---
        if (incoming["events"] is JsonObject inEv)
        {
            var ev = (JsonObject)inEv.DeepClone();
            if (ev["cats"] is not JsonArray) ev["cats"] = new JsonArray();
            if (ev["list"] is not JsonArray) ev["list"] = new JsonArray();
            if (!ev.ContainsKey("last")) ev["last"] = null;
            newState["events"] = ev;
        }
        else newState["events"] = new JsonObject { ["cats"] = new JsonArray(), ["list"] = new JsonArray(), ["last"] = null };

        // --- лут и прогресс ---
        if (incoming["loot"] is not JsonObject) newState["loot"] = new JsonObject { ["last"] = null };
        if (incoming["progress"] is JsonObject inPr)
        {
            var pr = (JsonObject)inPr.DeepClone();
            if (pr["main"] is not JsonObject main) { main = new JsonObject(); pr["main"] = main; }
            if (main["name"] == null) main["name"] = "Кампания";
            if (main["real"] == null) main["real"] = 0;
            if (main["shown"] == null) main["shown"] = 0;
            newState["progress"] = pr;
        }
        else newState["progress"] = DefaultProgress(room.Name);

        // --- часы лавок: lastRestockAt можно осознанно перевести в прошлое (для проверки авто-рестока) ---
        var oldClock = J.Obj(oldState["shopClock"]);
        if (incoming["shopClock"] is JsonObject inClock)
        {
            var sc = (JsonObject)inClock.DeepClone();
            if (sc["lastRestockAt"] == null) sc["lastRestockAt"] = oldClock["lastRestockAt"]?.DeepClone() ?? now;
            if (sc["intervalHours"] == null) sc["intervalHours"] = oldClock["intervalHours"]?.DeepClone() ?? 24;
            if (sc["autoRestock"] == null) sc["autoRestock"] = oldClock["autoRestock"]?.DeepClone() ?? true;
            double intervalH = J.D(sc["intervalHours"], 24);
            if (intervalH <= 0) intervalH = 24;
            sc["intervalHours"] = intervalH;
            sc["lastRestockAt"] = J.L(sc["lastRestockAt"], now);
            sc["autoRestock"] = J.B(sc["autoRestock"], true);
            newState["shopClock"] = sc;
        }
        else newState["shopClock"] = oldClock.Count > 0 ? (JsonObject)oldClock.DeepClone() : DefaultShopClock(now);

        // --- пустота: обработанные касты монотонны; castLog/pool/settings можно править, но не терять processed ---
        var oldVoid = J.Obj(oldState["void"]);
        var vd = incoming["void"] is JsonObject iv ? (JsonObject)iv.DeepClone() : (JsonObject)oldVoid.DeepClone();
        if (vd["pool"] is not JsonArray) vd["pool"] = oldVoid["pool"]?.DeepClone() ?? new JsonArray();
        if (vd["ent"] is not JsonObject) vd["ent"] = oldVoid["ent"]?.DeepClone() ?? new JsonObject();
        if (vd["castLog"] is not JsonArray) vd["castLog"] = oldVoid["castLog"]?.DeepClone() ?? new JsonArray();
        var oldSettings = J.Obj(oldVoid["settings"]);
        if (vd["settings"] is JsonObject ns)
        {
            foreach (var k in new[] { "perDay", "castBase", "escalation" })
                if (ns[k] == null) ns[k] = oldSettings[k]?.DeepClone() ?? 0;
        }
        else vd["settings"] = oldSettings.Count > 0 ? (JsonObject)oldSettings.DeepClone() : new JsonObject { ["perDay"] = 3, ["castBase"] = 2, ["escalation"] = 2 };
        var processedUnion = new JsonArray();
        var procSeen = new HashSet<string>();
        foreach (var x in J.Arr(oldVoid["processedCasts"])) { var id = J.S(x, ""); if (id.Length > 0 && procSeen.Add(id)) processedUnion.Add(id); }
        foreach (var x in J.Arr(vd["processedCasts"])) { var id = J.S(x, ""); if (id.Length > 0 && procSeen.Add(id)) processedUnion.Add(id); }
        vd["processedCasts"] = processedUnion;
        newState["void"] = vd;

        // --- журнал бросков: серверный, при отсутствии в PUT сохраняем старый ---
        if (incoming["diceLog"] is JsonArray inDice)
        {
            var dl = new JsonArray();
            foreach (var x in inDice.Skip(Math.Max(0, inDice.Count - 150))) dl.Add(x?.DeepClone());
            newState["diceLog"] = dl;
        }
        else newState["diceLog"] = J.CloneArr(oldState["diceLog"]);

        // --- сцены/бой ---
        NormalizeScenesForMaster(oldState, newState);
        if (newState["screen"] is not JsonValue) newState["screen"] = "chars";
        if (newState["playerScreen"] is not JsonValue) newState["playerScreen"] = "sheet";
        return newState;
    }

    // =====================================================================
    //  Changelog: серверный diff old → new и запись/чтение
    // =====================================================================

    private static readonly Dictionary<string, string> CharLabels = new()
    {
        ["hpCur"] = "Текущее здоровье", ["hpMax"] = "Максимум здоровья", ["hpTemp"] = "Временные ХП",
        ["ac"] = "Класс доспеха", ["speed"] = "Скорость", ["level"] = "Уровень", ["xp"] = "Опыт",
        ["prof"] = "Бонус владения", ["abilities"] = "Характеристики", ["inventory"] = "Инвентарь",
        ["notes"] = "Заметки", ["coins"] = "Монеты", ["conditions"] = "Состояния", ["spells"] = "Заклинания",
        ["attacks"] = "Атаки", ["editAllowed"] = "Разрешение редактирования", ["name"] = "Имя",
        ["race"] = "Вид", ["cls"] = "Класс", ["subclass"] = "Подкласс", ["background"] = "Предыстория",
        ["align"] = "Мировоззрение", ["hitDice"] = "Кости хитов", ["dicenow"] = "Текущие кости хитов",
        ["diemax"] = "Максимум костей хитов", ["die"] = "Кость хитов", ["inspiration"] = "Вдохновение",
        ["deathS"] = "Спасброски от смерти", ["saveProfs"] = "Владение спасбросками",
        ["skillProfs"] = "Навыки", ["expertise"] = "Компетентность", ["features"] = "Особенности",
        ["traits"] = "Черты", ["ideals"] = "Идеалы", ["bonds"] = "Привязанности", ["flaws"] = "Слабости",
        ["equipment"] = "Снаряжение", ["languages"] = "Языки", ["shield"] = "Щит", ["exh"] = "Истощение",
        ["init"] = "Инициатива", ["goals"] = "Цели", ["look"] = "Внешность", ["bio"] = "Биография",
        ["atkText"] = "Атаки (текст)", ["size"] = "Размер", ["portrait"] = "Портрет", ["img"] = "Изображение",
        ["combat"] = "Боевые ресурсы", ["defenses"] = "Защиты", ["att"] = "Настройки атаки",
        ["ownerId"] = "Владелец"
    };

    private static readonly Dictionary<string, string> QuestLabels = new()
    {
        ["title"] = "Название", ["kind"] = "Тип", ["scope"] = "Область", ["charIds"] = "Персонажи",
        ["priority"] = "Приоритет", ["status"] = "Статус", ["issued"] = "Выдан", ["secretHidden"] = "Секрет скрыт",
        ["publicDesc"] = "Публичное описание", ["secretDesc"] = "Секретное описание", ["reward"] = "Награда",
        ["giver"] = "Заказчик", ["country"] = "Страна", ["city"] = "Город", ["img"] = "Изображение",
        ["tasks"] = "Задания", ["charInfo"] = "Личная информация", ["notes"] = "Заметки", ["playerNotes"] = "Заметки игроков"
    };

    private static readonly Dictionary<string, string> FactionLabels = new()
    {
        ["name"] = "Название", ["known"] = "Известна", ["country"] = "Страна", ["city"] = "Город",
        ["goals"] = "Цели", ["info"] = "Описание", ["members"] = "Состав", ["visibleTo"] = "Видна персонажам", ["img"] = "Изображение"
    };

    private static readonly Dictionary<string, string> BestiaryLabels = new()
    {
        ["name"] = "Имя", ["kind"] = "Вид карточки", ["type"] = "Тип", ["cr"] = "CR", ["hpMax"] = "Максимум здоровья",
        ["hpCur"] = "Текущее здоровье", ["ac"] = "Класс доспеха", ["speed"] = "Скорость", ["abilities"] = "Характеристики",
        ["attacks"] = "Атаки", ["traits"] = "Особенности", ["fullDesc"] = "Полное описание", ["publicDesc"] = "Публичное описание",
        ["attitude"] = "Отношение", ["defenses"] = "Защиты", ["img"] = "Изображение", ["portrait"] = "Портрет"
    };

    private static readonly Dictionary<string, string> ShopLabels = new()
    {
        ["name"] = "Название", ["icon"] = "Иконка", ["description"] = "Описание", ["restockMode"] = "Режим пополнения", ["items"] = "Товары"
    };

    private static readonly string[] QuestSecretKeys = { "secretDesc", "secretHidden", "charInfo", "notes", "playerNotes" };
    private static readonly string[] QuestSafeKeys = { "title", "kind", "scope", "charIds", "priority", "status", "issued", "publicDesc", "reward", "giver", "country", "city", "img", "tasks" };
    private static readonly string[] FactionSafeKeys = { "name", "known", "country", "city", "goals", "info", "img" };

    private static JsonArray FieldChanges(JsonObject? oldO, JsonObject? newO, IEnumerable<string> keys, Dictionary<string, string> labels, HashSet<string>? exclude = null)
    {
        var arr = new JsonArray();
        foreach (var k in keys)
        {
            if (exclude != null && exclude.Contains(k)) continue;
            JsonNode? before = oldO != null && oldO.ContainsKey(k) ? oldO[k] : null;
            JsonNode? after = newO != null && newO.ContainsKey(k) ? newO[k] : null;
            if (J.Eq(before, after)) continue;
            arr.Add(Ch(k, labels.TryGetValue(k, out var lbl) ? lbl : k, before, after));
        }
        return arr;
    }

    private static List<string> LabelsOf(JsonArray changes)
    {
        var list = new List<string>();
        foreach (var c in changes.OfType<JsonObject>())
        {
            var l = J.S(c["label"], J.S(c["field"], ""));
            if (l.Length > 0 && !list.Contains(l)) list.Add(l);
        }
        return list;
    }

    private static string JoinLabels(JsonArray changes, int max = 6)
    {
        var l = LabelsOf(changes);
        if (l.Count == 0) return "изменения";
        var s = string.Join(", ", l.Take(max));
        if (l.Count > max) s += $" и ещё {l.Count - max}";
        return s;
    }

    private static JsonArray AddChange(JsonArray arr, string field, string label, JsonNode? before, JsonNode? after)
    {
        arr.Add(Ch(field, label, before, after));
        return arr;
    }

    /// <summary>Строит осмысленные записи change_log по реальным различиям old → new (не более ~24 записей).</summary>
    public static List<LogRow> BuildDiff(JsonObject oldState, JsonObject newState, string actorName, HashSet<string> skipVoidChars)
    {
        var logs = new List<LogRow>();
        var oldChars = J.Arr(oldState["chars"]).OfType<JsonObject>().GroupBy(c => J.S(c["id"])).Where(g => g.Key.Length > 0).ToDictionary(g => g.Key, g => g.First());
        var newChars = J.Arr(newState["chars"]).OfType<JsonObject>().GroupBy(c => J.S(c["id"])).Where(g => g.Key.Length > 0).ToDictionary(g => g.Key, g => g.First());
        var charKeys = CharLabels.Keys.ToArray();

        // ----- Персонажи -----
        foreach (var kv in newChars)
        {
            var cid = kv.Key; var nc = kv.Value;
            var name = J.S(nc["name"], cid);
            var owner = J.S(nc["ownerId"], "");
            bool owned = owner.Length > 0;
            var vis = owned ? "player" : "master";
            string? target = owned ? cid : null;
            if (!oldChars.TryGetValue(cid, out var oc))
            {
                var ch = new JsonArray(
                    Ch("name", "Имя", null, nc["name"]?.DeepClone()),
                    Ch("race", "Вид", null, nc["race"]?.DeepClone()),
                    Ch("cls", "Класс", null, nc["cls"]?.DeepClone()),
                    Ch("level", "Уровень", null, nc["level"]?.DeepClone()),
                    Ch("hpCur", "Текущее здоровье", null, nc["hpCur"]?.DeepClone()),
                    Ch("hpMax", "Максимум здоровья", null, nc["hpMax"]?.DeepClone()),
                    Ch("ac", "Класс доспеха", null, nc["ac"]?.DeepClone()));
                logs.Add(new LogRow
                {
                    EntityType = "char", EntityId = cid, EntityName = name, Action = "create", Visibility = vis, TargetCharacterId = target,
                    Text = $"Добавлен персонаж «{name}».", Changes = ch
                });
                continue;
            }
            var changes = FieldChanges(oc, nc, charKeys, CharLabels);
            if (changes.Count == 0) continue;
            logs.Add(new LogRow
            {
                EntityType = "char", EntityId = cid, EntityName = name, Action = "update", Visibility = vis, TargetCharacterId = target,
                Text = $"{(string.IsNullOrEmpty(actorName) ? "Изменён" : actorName + ": изменён")} персонаж «{name}»: {JoinLabels(changes)}.",
                Changes = changes
            });
        }
        foreach (var kv in oldChars)
        {
            if (newChars.ContainsKey(kv.Key)) continue;
            var oc = kv.Value; var name = J.S(oc["name"], kv.Key);
            var owner = J.S(oc["ownerId"], "");
            bool owned = owner.Length > 0;
            logs.Add(new LogRow
            {
                EntityType = "char", EntityId = kv.Key, EntityName = name, Action = "delete",
                Visibility = owned ? "player" : "master", TargetCharacterId = owned ? kv.Key : null,
                Text = $"Персонаж «{name}» удалён.",
                Changes = new JsonArray(Ch("deleted", "Персонаж удалён", name, null))
            });
        }

        // ----- Квесты -----
        var oldQ = J.Arr(oldState["quests"]).OfType<JsonObject>().GroupBy(q => J.S(q["id"])).Where(g => g.Key.Length > 0).ToDictionary(g => g.Key, g => g.First());
        var newQ = J.Arr(newState["quests"]).OfType<JsonObject>().GroupBy(q => J.S(q["id"])).Where(g => g.Key.Length > 0).ToDictionary(g => g.Key, g => g.First());
        var questKeys = QuestLabels.Keys.ToArray();
        void AddQuestScoped(JsonObject q, JsonArray safeChanges, bool isCreate)
        {
            if (safeChanges.Count == 0) return;
            var title = J.S(q["title"], "Квест");
            bool issued = J.B(q["issued"], false) && J.S(q["status"], "active") != "cancelled";
            if (!issued) return;
            var text = $"{(isCreate ? "Выдан" : "Изменён")} квест «{title}»: {JoinLabels(safeChanges)}.";
            if (IsPersonalQuest(q))
            {
                foreach (var cid in J.StrArr(q["charIds"]).Distinct())
                    logs.Add(new LogRow
                    {
                        EntityType = "quest", EntityId = J.S(q["id"]), EntityName = title, Action = isCreate ? "create" : "update",
                        Visibility = "player", TargetCharacterId = cid, Text = text, Changes = (JsonArray)safeChanges.DeepClone()
                    });
            }
            else
            {
                logs.Add(new LogRow
                {
                    EntityType = "quest", EntityId = J.S(q["id"]), EntityName = title, Action = isCreate ? "create" : "update",
                    Visibility = "room", Text = text, Changes = (JsonArray)safeChanges.DeepClone()
                });
            }
        }
        foreach (var kv in newQ)
        {
            var qid = kv.Key; var nq = kv.Value; var title = J.S(nq["title"], "Квест");
            if (!oldQ.TryGetValue(qid, out var oq))
            {
                var all = FieldChanges(null, nq, questKeys, QuestLabels);
                var safe = FieldChanges(null, nq, QuestSafeKeys, QuestLabels);
                logs.Add(new LogRow
                {
                    EntityType = "quest", EntityId = qid, EntityName = title, Action = "create", Visibility = "master",
                    Text = $"Добавлен квест «{title}»: {JoinLabels(all)}.", Changes = all
                });
                AddQuestScoped(nq, safe, true);
                continue;
            }
            var allChanges = FieldChanges(oq, nq, questKeys, QuestLabels);
            if (allChanges.Count == 0) continue;
            bool issuedBecame = !J.B(oq["issued"], false) && J.B(nq["issued"], false);
            logs.Add(new LogRow
            {
                EntityType = "quest", EntityId = qid, EntityName = title, Action = "update", Visibility = "master",
                Text = $"{(issuedBecame ? "Квест выдан" : "Изменён квест")} «{title}»: {JoinLabels(allChanges)}.", Changes = allChanges
            });
            var safeChanges = FieldChanges(oq, nq, QuestSafeKeys, QuestLabels);
            AddQuestScoped(nq, safeChanges, false);
        }
        foreach (var kv in oldQ)
        {
            if (newQ.ContainsKey(kv.Key)) continue;
            var oq = kv.Value; var title = J.S(oq["title"], "Квест");
            logs.Add(new LogRow
            {
                EntityType = "quest", EntityId = kv.Key, EntityName = title, Action = "delete", Visibility = "master",
                Text = $"Квест «{title}» удалён.",
                Changes = new JsonArray(Ch("deleted", "Квест удалён", title, null))
            });
        }

        // ----- Фракции -----
        var oldF = J.Arr(oldState["factions"]).OfType<JsonObject>().GroupBy(f => J.S(f["id"])).Where(g => g.Key.Length > 0).ToDictionary(g => g.Key, g => g.First());
        var newF = J.Arr(newState["factions"]).OfType<JsonObject>().GroupBy(f => J.S(f["id"])).Where(g => g.Key.Length > 0).ToDictionary(g => g.Key, g => g.First());
        var factionKeys = FactionLabels.Keys.ToArray();
        void AddFactionScoped(JsonObject nf, JsonArray safe)
        {
            if (safe.Count == 0) return;
            var fname = J.S(nf["name"], "Фракция");
            if (J.B(nf["known"], false))
                logs.Add(new LogRow
                {
                    EntityType = "faction", EntityId = J.S(nf["id"]), EntityName = fname, Action = "update", Visibility = "room",
                    Text = $"Фракция «{fname}»: {JoinLabels(safe)}.", Changes = (JsonArray)safe.DeepClone()
                });
            else
                foreach (var cid in J.StrArr(nf["visibleTo"]).Distinct())
                    logs.Add(new LogRow
                    {
                        EntityType = "faction", EntityId = J.S(nf["id"]), EntityName = fname, Action = "update", Visibility = "player",
                        TargetCharacterId = cid, Text = $"Фракция «{fname}»: {JoinLabels(safe)}.", Changes = (JsonArray)safe.DeepClone()
                    });
        }
        foreach (var kv in newF)
        {
            var fid = kv.Key; var nf = kv.Value; var fname = J.S(nf["name"], "Фракция");
            if (!oldF.TryGetValue(fid, out var of))
            {
                var all = FieldChanges(null, nf, factionKeys, FactionLabels);
                logs.Add(new LogRow
                {
                    EntityType = "faction", EntityId = fid, EntityName = fname, Action = "create", Visibility = "master",
                    Text = $"Добавлена фракция «{fname}»: {JoinLabels(all)}.", Changes = all
                });
                AddFactionScoped(nf, FieldChanges(null, nf, FactionSafeKeys, FactionLabels));
                continue;
            }
            var allChanges = FieldChanges(of, nf, factionKeys, FactionLabels);
            if (allChanges.Count == 0) continue;
            logs.Add(new LogRow
            {
                EntityType = "faction", EntityId = fid, EntityName = fname, Action = "update", Visibility = "master",
                Text = $"Изменена фракция «{fname}»: {JoinLabels(allChanges)}.", Changes = allChanges
            });
            AddFactionScoped(nf, FieldChanges(of, nf, FactionSafeKeys, FactionLabels));
        }
        foreach (var kv in oldF)
        {
            if (newF.ContainsKey(kv.Key)) continue;
            var of = kv.Value; var fname = J.S(of["name"], "Фракция");
            logs.Add(new LogRow
            {
                EntityType = "faction", EntityId = kv.Key, EntityName = fname, Action = "delete", Visibility = "master",
                Text = $"Фракция «{fname}» удалена.",
                Changes = new JsonArray(Ch("deleted", "Фракция удалена", fname, null))
            });
        }

        // ----- Бестиарий (только мастеру) -----
        var oldB = J.Arr(oldState["bestiary"]).OfType<JsonObject>().GroupBy(b => J.S(b["id"])).Where(g => g.Key.Length > 0).ToDictionary(g => g.Key, g => g.First());
        var newB = J.Arr(newState["bestiary"]).OfType<JsonObject>().GroupBy(b => J.S(b["id"])).Where(g => g.Key.Length > 0).ToDictionary(g => g.Key, g => g.First());
        var bestKeys = BestiaryLabels.Keys.ToArray();
        foreach (var kv in newB)
        {
            var bid = kv.Key; var nb = kv.Value; var bname = J.S(nb["name"], bid);
            if (!oldB.TryGetValue(bid, out var ob))
            {
                var ch = new JsonArray(
                    Ch("name", "Имя", null, nb["name"]?.DeepClone()),
                    Ch("kind", "Вид карточки", null, nb["kind"]?.DeepClone()),
                    Ch("type", "Тип", null, nb["type"]?.DeepClone()),
                    Ch("cr", "CR", null, nb["cr"]?.DeepClone()),
                    Ch("hpMax", "Максимум здоровья", null, nb["hpMax"]?.DeepClone()),
                    Ch("ac", "Класс доспеха", null, nb["ac"]?.DeepClone()),
                    Ch("publicDesc", "Публичное описание", null, nb["publicDesc"]?.DeepClone()));
                logs.Add(new LogRow
                {
                    EntityType = "bestiary", EntityId = bid, EntityName = bname, Action = "create", Visibility = "master",
                    Text = $"Бестиарий: добавлено «{bname}» ({J.S(nb["kind"], "Существо")}, CR {J.S(nb["cr"], "?")}).", Changes = ch
                });
                continue;
            }
            var changes = FieldChanges(ob, nb, bestKeys, BestiaryLabels);
            if (changes.Count == 0) continue;
            logs.Add(new LogRow
            {
                EntityType = "bestiary", EntityId = bid, EntityName = bname, Action = "update", Visibility = "master",
                Text = $"Бестиарий: изменено «{bname}»: {JoinLabels(changes)}.", Changes = changes
            });
        }
        foreach (var kv in oldB)
        {
            if (newB.ContainsKey(kv.Key)) continue;
            var bname = J.S(kv.Value["name"], kv.Key);
            logs.Add(new LogRow
            {
                EntityType = "bestiary", EntityId = kv.Key, EntityName = bname, Action = "delete", Visibility = "master",
                Text = $"Бестиарий: удалено «{bname}».",
                Changes = new JsonArray(Ch("deleted", "Существо удалено", bname, null))
            });
        }

        // ----- Лавки (только мастеру; покупки/ресток пишутся отдельно) -----
        var oldS = J.Arr(oldState["shops"]).OfType<JsonObject>().GroupBy(s => J.S(s["id"])).Where(g => g.Key.Length > 0).ToDictionary(g => g.Key, g => g.First());
        var newS = J.Arr(newState["shops"]).OfType<JsonObject>().GroupBy(s => J.S(s["id"])).Where(g => g.Key.Length > 0).ToDictionary(g => g.Key, g => g.First());
        var shopKeys = ShopLabels.Keys.ToArray();
        foreach (var kv in newS)
        {
            var sid = kv.Key; var ns = kv.Value; var sname = J.S(ns["name"], "Лавка");
            if (!oldS.TryGetValue(sid, out var os))
            {
                logs.Add(new LogRow
                {
                    EntityType = "shop", EntityId = sid, EntityName = sname, Action = "create", Visibility = "master",
                    Text = $"Добавлена лавка «{sname}» ({J.Arr(ns["items"]).Count} тов.).",
                    Changes = new JsonArray(Ch("name", "Название", null, sname), Ch("items", "Товары", null, J.Arr(ns["items"]).DeepClone()))
                });
                continue;
            }
            var changes = FieldChanges(os, ns, shopKeys, ShopLabels);
            if (changes.Count == 0) continue;
            logs.Add(new LogRow
            {
                EntityType = "shop", EntityId = sid, EntityName = sname, Action = "update", Visibility = "master",
                Text = $"Изменена лавка «{sname}»: {JoinLabels(changes)}.", Changes = changes
            });
        }
        foreach (var kv in oldS)
        {
            if (newS.ContainsKey(kv.Key)) continue;
            var sname = J.S(kv.Value["name"], "Лавка");
            logs.Add(new LogRow
            {
                EntityType = "shop", EntityId = kv.Key, EntityName = sname, Action = "delete", Visibility = "master",
                Text = $"Лавка «{sname}» удалена.", Changes = new JsonArray(Ch("deleted", "Лавка удалена", sname, null))
            });
        }

        // ----- Пустота -----
        var oldEnt = J.Obj(J.Obj(oldState["void"])["ent"]);
        var newEnt = J.Obj(J.Obj(newState["void"])["ent"]);
        var entIds = oldEnt.Select(kv => kv.Key).Union(newEnt.Select(kv => kv.Key)).ToList();
        foreach (var cid in entIds)
        {
            if (skipVoidChars.Contains(cid)) continue;
            var oe = oldEnt[cid] as JsonObject;
            var ne = newEnt[cid] as JsonObject;
            if (oe == null && ne == null) continue;
            double op = oe != null ? Math.Clamp(J.D(oe["pct"], 0), 0, 100) : 0;
            double np = ne != null ? Math.Clamp(J.D(ne["pct"], 0), 0, 100) : 0;
            double os = oe != null ? Math.Clamp(oe["shownPct"] != null ? J.D(oe["shownPct"], op) : op, 0, 100) : 0;
            double ns = ne != null ? Math.Clamp(ne["shownPct"] != null ? J.D(ne["shownPct"], np) : np, 0, 100) : 0;
            bool pctChanged = Math.Abs(op - np) > 1e-9;
            bool shownChanged = Math.Abs(os - ns) > 1e-9;
            bool questsChanged = !J.Eq(oe?["quests"], ne?["quests"]);
            if (!pctChanged && !shownChanged && !questsChanged) continue;
            var cname = FindChar(oldState, cid)?["name"] is JsonNode cn ? J.S(cn) : FindChar(newState, cid)?["name"] is JsonNode cn2 ? J.S(cn2) : (FindBestiary(oldState, cid)?["name"] is JsonNode bn ? J.S(bn) : cid);
            bool isPc = oldChars.ContainsKey(cid) || newChars.ContainsKey(cid);
            var masterChanges = new JsonArray();
            if (pctChanged) masterChanges.Add(Ch("pct", "Заражение пустотой (истинное)", op, np));
            if (shownChanged) masterChanges.Add(Ch("shownPct", "Заражение пустотой (показываемое)", os, ns));
            if (questsChanged) masterChanges.Add(Ch("quests", "Побочки пустоты", oe?["quests"]?.DeepClone(), ne?["quests"]?.DeepClone()));
            logs.Add(new LogRow
            {
                EntityType = "void", EntityId = cid, EntityName = cname, Action = "update", Visibility = "master",
                Text = $"Пустота: «{cname}» — {JoinLabels(masterChanges)}.",
                Changes = masterChanges
            });
            if (isPc && (shownChanged || questsChanged))
            {
                var playerChanges = new JsonArray();
                if (shownChanged) playerChanges.Add(Ch("shownPct", "Заражение пустотой", os, ns));
                if (questsChanged) playerChanges.Add(Ch("quests", "Побочки пустоты", oe?["quests"]?.DeepClone(), ne?["quests"]?.DeepClone()));
                logs.Add(new LogRow
                {
                    EntityType = "void", EntityId = cid, EntityName = cname, Action = "update", Visibility = "player",
                    TargetCharacterId = cid,
                    Text = $"Пустота: «{cname}» — {JoinLabels(playerChanges)}.",
                    Changes = playerChanges
                });
            }
        }

        // ----- Бой (раунд/ход/участники/HP) -----
        var oldC = J.Obj(oldState["combat"]);
        var newC = J.Obj(newState["combat"]);
        var oldActiveScene = J.S(oldState["activeScene"], J.S(oldC["id"], "sc1"));
        var newActiveScene = J.S(newState["activeScene"], J.S(newC["id"], "sc1"));
        if (oldActiveScene != newActiveScene)
        {
            var oldName = J.Arr(oldState["scenes"]).OfType<JsonObject>().FirstOrDefault(s => J.S(s["id"]) == oldActiveScene)?["name"] is JsonNode on ? J.S(on) : oldActiveScene;
            var newName = J.S(newC["name"], newActiveScene);
            logs.Add(new LogRow
            {
                EntityType = "scene", EntityId = newActiveScene, EntityName = newName, Action = "update", Visibility = "room",
                Text = $"Активная сцена: «{oldName}» → «{newName}».",
                Changes = new JsonArray(Ch("activeScene", "Активная сцена", oldName, newName))
            });
        }
        var combatChanges = new JsonArray();
        var oldRound = Math.Max(1, J.I(oldC["round"], 1)); var newRound = Math.Max(1, J.I(newC["round"], 1));
        if (oldRound != newRound) combatChanges.Add(Ch("round", "Раунд", oldRound, newRound));
        var oldOrder = J.StrArr(oldC["order"]); var newOrder = J.StrArr(newC["order"]);
        int oldIdx = Math.Clamp(J.I(oldC["turnIndex"], 0), 0, Math.Max(0, oldOrder.Count - 1));
        int newIdx = Math.Clamp(J.I(newC["turnIndex"], 0), 0, Math.Max(0, newOrder.Count - 1));
        string TurnName(JsonArray tokens, List<string> order, int idx)
        {
            if (order.Count == 0) return "—";
            var tid = order[Math.Clamp(idx, 0, order.Count - 1)];
            return J.Arr(tokens).OfType<JsonObject>().FirstOrDefault(t => J.S(t["id"]) == tid)?["name"] is JsonNode n ? J.S(n) : tid;
        }
        var oldTurnName = TurnName(J.Arr(oldC["tokens"]), oldOrder, oldIdx);
        var newTurnName = TurnName(J.Arr(newC["tokens"]), newOrder, newIdx);
        if (oldIdx != newIdx || oldTurnName != newTurnName)
        {
            combatChanges.Add(Ch("turnIndex", "Индекс хода", oldIdx, newIdx));
            combatChanges.Add(Ch("turn", "Ход", oldTurnName, newTurnName));
        }
        if (!J.Eq(oldC["started"], newC["started"])) combatChanges.Add(Ch("started", "Бой начат", oldC["started"]?.DeepClone(), newC["started"]?.DeepClone()));
        if (!J.Eq(oldC["over"], newC["over"])) combatChanges.Add(Ch("over", "Исход боя", oldC["over"]?.DeepClone(), newC["over"]?.DeepClone()));
        var oldTokens = J.Arr(oldC["tokens"]).OfType<JsonObject>().GroupBy(t => J.S(t["id"])).Where(g => g.Key.Length > 0).ToDictionary(g => g.Key, g => g.First());
        var newTokens = J.Arr(newC["tokens"]).OfType<JsonObject>().GroupBy(t => J.S(t["id"])).Where(g => g.Key.Length > 0).ToDictionary(g => g.Key, g => g.First());
        foreach (var kv in newTokens)
        {
            if (!oldTokens.TryGetValue(kv.Key, out var ot))
            {
                combatChanges.Add(Ch("tokens.add", "Добавлен участник", null, J.S(kv.Value["name"], kv.Key)));
                continue;
            }
            var nt = kv.Value;
            var tname = J.S(nt["name"], kv.Key);
            if (J.I(ot["hp"], 0) != J.I(nt["hp"], 0))
                combatChanges.Add(Ch("hp:" + kv.Key, "Здоровье: " + tname, J.I(ot["hp"], 0), J.I(nt["hp"], 0)));
            if (!J.Eq(ot["conditions"], nt["conditions"]))
                combatChanges.Add(Ch("conditions:" + kv.Key, "Состояния: " + tname, ot["conditions"]?.DeepClone(), nt["conditions"]?.DeepClone()));
        }
        foreach (var kv in oldTokens)
        {
            if (newTokens.ContainsKey(kv.Key)) continue;
            combatChanges.Add(Ch("tokens.remove", "Удалён участник", J.S(kv.Value["name"], kv.Key), null));
        }
        if (combatChanges.Count > 0)
        {
            var sceneName = J.S(newC["name"], "Бой");
            logs.Add(new LogRow
            {
                EntityType = "combat", EntityId = "combat", EntityName = sceneName, Action = "update", Visibility = "room",
                Text = $"Бой «{sceneName}»: {JoinLabels(combatChanges)}.", Changes = combatChanges
            });
        }

        // ----- Комната / день / прогресс -----
        var oldRoomE = J.Arr(oldState["rooms"]).OfType<JsonObject>().FirstOrDefault();
        var newRoomE = J.Arr(newState["rooms"]).OfType<JsonObject>().FirstOrDefault();
        if (oldRoomE != null && newRoomE != null)
        {
            var rc = new JsonArray();
            foreach (var k in new[] { "name", "description", "system", "mode" })
                if (!J.Eq(oldRoomE[k], newRoomE[k])) rc.Add(Ch(k, k == "name" ? "Название комнаты" : k == "description" ? "Описание комнаты" : k == "system" ? "Система" : "Режим", oldRoomE[k]?.DeepClone(), newRoomE[k]?.DeepClone()));
            if (rc.Count > 0)
                logs.Add(new LogRow
                {
                    EntityType = "room", EntityId = J.S(newRoomE["id"], ""), EntityName = J.S(newRoomE["name"], "Комната"), Action = "update", Visibility = "room",
                    Text = $"Комната: {JoinLabels(rc)}.", Changes = rc
                });
        }
        long oldDay = J.L(oldState["gameDay"], 1), newDay = J.L(newState["gameDay"], 1);
        if (oldDay != newDay)
            logs.Add(new LogRow
            {
                EntityType = "time", EntityId = "gameDay", EntityName = "Календарь", Action = "update", Visibility = "room",
                Text = $"Игровой день: {oldDay} → {newDay}.", Changes = new JsonArray(Ch("gameDay", "Игровой день", oldDay, newDay))
            });
        var oldPr = J.Obj(J.Obj(oldState["progress"])["main"]);
        var newPr = J.Obj(J.Obj(newState["progress"])["main"]);
        var prChanges = new JsonArray();
        foreach (var k in new[] { "name", "real", "shown" })
            if (!J.Eq(oldPr[k], newPr[k])) prChanges.Add(Ch(k, k == "name" ? "Название прогресса" : k == "real" ? "Истинный прогресс" : "Показываемый прогресс", oldPr[k]?.DeepClone(), newPr[k]?.DeepClone()));
        if (prChanges.Count > 0)
            logs.Add(new LogRow
            {
                EntityType = "progress", EntityId = "main", EntityName = J.S(newPr["name"], "Прогресс кампании"), Action = "update", Visibility = "master",
                Text = $"Прогресс кампании: {JoinLabels(prChanges)}.", Changes = prChanges
            });

        // Ограничение: не более 24 записей diff за одно сохранение.
        if (logs.Count > 24) logs = logs.Take(24).ToList();
        return logs;
    }

    /// <summary>Пишет записи в change_log. Ошибки FK не должны ломать сохранение state — логируем и пропускаем.</summary>
    public static void WriteLogs(SqliteConnection con, string roomId, string? actorId, IEnumerable<LogRow> logs, long? nowMs = null)
    {
        long now = nowMs ?? Db.NowMs();
        int count = 0;
        foreach (var l in logs)
        {
            if (l == null || count >= 60) continue;
            if (l.Action == "update" && l.Changes.Count == 0) continue;
            try
            {
                using var cmd = con.CreateCommand();
                cmd.CommandText = @"INSERT INTO change_log
                    (room_id, actor_id, entity_type, entity_id, entity_name, action, text, diff_json, visibility, target_character_id, created_at)
                    VALUES ($room, $actor, $etype, $eid, $ename, $action, $text, $diff, $vis, $target, $now)";
                cmd.Parameters.AddWithValue("$room", roomId);
                cmd.Parameters.AddWithValue("$actor", (object?)actorId ?? DBNull.Value);
                cmd.Parameters.AddWithValue("$etype", J.Clip(l.EntityType, 40));
                cmd.Parameters.AddWithValue("$eid", J.Clip(l.EntityId, 120));
                cmd.Parameters.AddWithValue("$ename", J.Clip(l.EntityName, 200));
                cmd.Parameters.AddWithValue("$action", l.Action is "create" or "delete" ? l.Action : "update");
                cmd.Parameters.AddWithValue("$text", J.Clip(l.Text, 1000));
                cmd.Parameters.AddWithValue("$diff", l.Changes.ToJsonString(J.Opts));
                cmd.Parameters.AddWithValue("$vis", l.Visibility is "player" or "room" ? l.Visibility : "master");
                cmd.Parameters.AddWithValue("$target", (object?)l.TargetCharacterId ?? DBNull.Value);
                cmd.Parameters.AddWithValue("$now", now);
                cmd.ExecuteNonQuery();
                count++;
            }
            catch (SqliteException ex)
            {
                Console.Error.WriteLine("[changelog] запись пропущена: " + ex.Message);
            }
        }
    }

    public static JsonObject GetChangelog(SqliteConnection con, string roomId, string role, string? ownCharId, int limit)
    {
        limit = limit <= 0 ? 100 : Math.Min(limit, 500);
        var sql = @"SELECT l.id, l.created_at,
                           COALESCE(NULLIF(u.display_name, ''), u.username, 'Система'),
                           CASE WHEN l.actor_id IS NULL THEN 'system' WHEN l.actor_id = r.master_id THEN 'master' ELSE 'player' END,
                           l.entity_type, l.entity_id, COALESCE(l.entity_name, ''), l.action, COALESCE(l.text, ''), l.diff_json
                    FROM change_log l
                    LEFT JOIN users u ON u.id = l.actor_id
                    JOIN rooms r ON r.id = l.room_id
                    WHERE l.room_id = $room";
        if (role != "master")
            sql += " AND l.visibility IN ('room','player') AND (l.target_character_id IS NULL OR l.target_character_id = $char)";
        sql += " ORDER BY l.created_at DESC, l.id DESC LIMIT $lim";
        var entries = new JsonArray();
        using var cmd = con.CreateCommand();
        cmd.CommandText = sql;
        cmd.Parameters.AddWithValue("$room", roomId);
        cmd.Parameters.AddWithValue("$char", (object?)ownCharId ?? "");
        cmd.Parameters.AddWithValue("$lim", limit);
        using var rd = cmd.ExecuteReader();
        while (rd.Read())
        {
            var changes = new JsonArray();
            try
            {
                if (JsonNode.Parse(rd.GetString(9)) is JsonArray arr)
                    foreach (var x in arr) changes.Add(x?.DeepClone());
            }
            catch { }
            var action = rd.GetString(7);
            var entityName = rd.GetString(6);
            var text = rd.GetString(8);
            if (string.IsNullOrWhiteSpace(text))
            {
                var labels = LabelsOf(changes);
                text = (entityName.Length > 0 ? entityName + ": " : "") + (labels.Count > 0 ? string.Join(", ", labels) : action);
            }
            entries.Add(new JsonObject
            {
                ["id"] = rd.GetInt64(0),
                ["at"] = rd.GetInt64(1),
                ["actorName"] = rd.GetString(2),
                ["actorRole"] = rd.GetString(3),
                ["entityType"] = rd.GetString(4),
                ["entityId"] = rd.GetString(5),
                ["entityName"] = entityName,
                ["action"] = action,
                ["text"] = text,
                ["changes"] = changes
            });
        }
        return new JsonObject { ["entries"] = entries };
    }
}
