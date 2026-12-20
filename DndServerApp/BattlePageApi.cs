using System.Net;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.Data.Sqlite;

/// <summary>
/// Боевой экран (Battle Page): отдельное состояние боя комнаты, не ломающее общий state комнаты.
/// Мастер полностью управляет картой и составом; игрок — только своими героями и боевыми эффектами.
/// </summary>
public static class BattlePageApi
{
    private const int Cols = 18, Rows = 11;
    private static readonly string[] CoverTypes = { "table", "counter", "barrel", "crate", "pillar", "tree" };

    private sealed class LoadedBattle
    {
        public JsonObject State { get; set; } = new();
        public long Version { get; set; } = 1;
    }

    public static void EnsureSchema()
    {
        using var con = Db.Open();
        using var cmd = con.CreateCommand();
        cmd.CommandText = @"CREATE TABLE IF NOT EXISTS room_battle_pages (
            room_id TEXT PRIMARY KEY REFERENCES rooms(id) ON DELETE CASCADE,
            data_json TEXT NOT NULL,
            version INTEGER NOT NULL DEFAULT 1,
            updated_at INTEGER NOT NULL
        )";
        cmd.ExecuteNonQuery();
    }

    private static IResult Json(JsonObject o) => Results.Json(o, J.Opts);

    private static (AuthSession Sess, RoomRec Room, string Role) Access(SqliteConnection con, HttpContext ctx, string roomId)
    {
        var sess = Auth.Require(ctx);
        var user = Db.GetUserById(con, sess.UserId) ?? throw new ApiException(401, "Пользователь не найден. Войдите снова.");
        var room = Db.GetRoom(con, roomId) ?? throw new ApiException(404, "Комната не найдена.");
        var role = Db.GetRoomRole(con, roomId, user.Id) ?? throw new ApiException(403, "Вы не участник этой комнаты.");
        return (sess, room, role);
    }

    public static void Map(WebApplication app)
    {
        app.MapGet("/api/rooms/{roomId}/battle", GetBattle);
        app.MapPut("/api/rooms/{roomId}/battle", PutBattle);
        app.MapPost("/api/rooms/{roomId}/battle/recruit", RecruitFromRoster);
    }

    // =====================================================================
    //  Чтение / первичное создание поля боя
    // =====================================================================

    private static IResult GetBattle(HttpContext ctx, string roomId)
    {
        using var con = Db.Open();
        var (sess, room, role) = Access(con, ctx, roomId);
        lock (StateService.Sync)
        {
            var loaded = LoadOrInit(con, room);
            var payload = new JsonObject
            {
                ["ok"] = true,
                ["version"] = loaded.Version,
                ["role"] = role,
                ["userId"] = sess.UserId,
                ["state"] = loaded.State.DeepClone()
            };
            if (role == "master")
            {
                var roomState = StateService.LoadState(con, room).State;
                payload["roster"] = new JsonObject
                {
                    ["chars"] = J.CloneArr(roomState["chars"]),
                    ["bestiary"] = J.CloneArr(roomState["bestiary"])
                };
            }
            payload["charId"] = role == "master" ? null : StateService.ResolveOwnChar(StateService.LoadState(con, room).State, sess.UserId, sess.CharacterId);
            return Json(payload);
        }
    }

    private static LoadedBattle LoadOrInit(SqliteConnection con, RoomRec room)
    {
        using (var cmd = con.CreateCommand())
        {
            cmd.CommandText = "SELECT data_json, version FROM room_battle_pages WHERE room_id = $r";
            cmd.Parameters.AddWithValue("$r", room.Id);
            using var rd = cmd.ExecuteReader();
            if (rd.Read())
            {
                JsonObject? obj = null;
                try { obj = JsonNode.Parse(rd.GetString(0)) as JsonObject; } catch { }
                if (obj != null) return new LoadedBattle { State = obj, Version = rd.GetInt64(1) };
            }
        }

        var roomState = StateService.LoadState(con, room).State;
        var seed = BuildSeedFromRoomState(roomState);
        long now = Db.NowMs();
        using (var cmd = con.CreateCommand())
        {
            cmd.CommandText = @"INSERT INTO room_battle_pages (room_id, data_json, version, updated_at)
                                VALUES ($r, $j, 1, $now)
                                ON CONFLICT(room_id) DO UPDATE SET data_json = excluded.data_json, version = excluded.version, updated_at = excluded.updated_at";
            cmd.Parameters.AddWithValue("$r", room.Id);
            cmd.Parameters.AddWithValue("$j", seed.ToJsonString(J.Opts));
            cmd.Parameters.AddWithValue("$now", now);
            cmd.ExecuteNonQuery();
        }
        Console.WriteLine("[battle] создано поле боя для комнаты " + room.Id + ": " + J.S(seed["phase"], "active") + ", участников " + J.Arr(seed["combatants"]).Count);
        return new LoadedBattle { State = seed, Version = 1 };
    }

    private static void SaveBattle(SqliteConnection con, string roomId, JsonObject state, long version, long now)
    {
        using var cmd = con.CreateCommand();
        cmd.CommandText = @"INSERT INTO room_battle_pages (room_id, data_json, version, updated_at) VALUES ($r, $j, $v, $now)
                            ON CONFLICT(room_id) DO UPDATE SET data_json = excluded.data_json, version = excluded.version, updated_at = excluded.updated_at";
        cmd.Parameters.AddWithValue("$r", roomId);
        cmd.Parameters.AddWithValue("$j", state.ToJsonString(J.Opts));
        cmd.Parameters.AddWithValue("$v", version);
        cmd.Parameters.AddWithValue("$now", now);
        cmd.ExecuteNonQuery();
    }

    // =====================================================================
    //  Первый перенос боя из старой state.combat (чтобы не потерять текущую сцену)
    // =====================================================================

    private static JsonObject EmptyBattle(string phase = "prep") => new()
    {
        ["phase"] = phase,
        ["sceneName"] = "Поле боя",
        ["round"] = 1,
        ["turnIndex"] = 0,
        ["walls"] = new JsonArray(),
        ["covers"] = new JsonArray(),
        ["combatants"] = new JsonArray(),
        ["log"] = new JsonArray()
    };

    private static JsonObject BuildSeedFromRoomState(JsonObject roomState)
    {
        if (roomState["combat"] is not JsonObject combat) return EmptyBattle();
        var tokens = J.Arr(combat["tokens"]).OfType<JsonObject>().ToList();
        if (tokens.Count == 0) return EmptyBattle();

        var map = J.Obj(combat["map"]);
        var grid = J.Arr(map["grid"]);
        int cols = Math.Clamp(J.I(map["cols"], 15), 1, Cols);
        int rows = Math.Clamp(J.I(map["rows"], 9), 1, Rows);
        int ox = Math.Max(0, (Cols - cols) / 2), oy = Math.Max(0, (Rows - rows) / 2);

        var walls = new JsonArray();
        var covers = new JsonArray();
        var wallKeys = new HashSet<string>();
        for (int y = 0; y < rows && y < grid.Count; y++)
        {
            var row = J.S(grid[y], "");
            for (int x = 0; x < cols && x < row.Length; x++)
            {
                char ch = row[x];
                if (ch == '#')
                {
                    if (wallKeys.Add((x + ox) + "," + (y + oy))) walls.Add(new JsonArray(x + ox, y + oy));
                }
                else if (ch == 'p' || ch == 'r')
                {
                    covers.Add(new JsonObject { ["x"] = x + ox, ["y"] = y + oy, ["type"] = ch == 'p' ? "pillar" : "table" });
                }
            }
        }

        var outcome = new JsonObject
        {
            ["phase"] = J.B(combat["started"], true) ? "active" : "prep",
            ["sceneName"] = J.S(combat["name"], "Поле боя"),
            ["round"] = Math.Max(1, J.I(combat["round"], 1)),
            ["turnIndex"] = Math.Max(0, J.I(combat["turnIndex"], 0)),
            ["walls"] = walls,
            ["covers"] = covers,
            ["combatants"] = new JsonArray(),
            ["log"] = new JsonArray()
        };

        foreach (var tok in tokens)
        {
            var c = ConvertLegacyToken(tok, roomState, ox, oy);
            if (c != null) J.Arr(outcome["combatants"]).Add(c);
        }
        if (J.Arr(outcome["combatants"]).Count == 0) return EmptyBattle();
        if (J.I(outcome["turnIndex"], 0) >= J.Arr(outcome["combatants"]).Count) outcome["turnIndex"] = 0;

        // Журнал старой сцены переносим в новый формат (свежие записи сверху).
        var oldLog = J.Arr(combat["log"]);
        var log = new JsonArray();
        for (int i = oldLog.Count - 1; i >= 0 && log.Count < 80; i--)
        {
            if (oldLog[i] is not JsonObject le) continue;
            string text = J.S(le["t"], "");
            if (text.Length == 0) continue;
            string html = WebUtility.HtmlEncode(text);
            if (J.S(le["c"], "") == "lg-round") html = "<b>" + html + "</b>";
            log.Add(new JsonObject { ["r"] = Math.Max(1, J.I(le["r"], 1)), ["h"] = html });
        }
        outcome["log"] = log;
        return outcome;
    }

    private static JsonObject? ConvertLegacyToken(JsonObject tok, JsonObject roomState, int ox, int oy)
    {
        string id = J.S(tok["id"], "");
        if (id.Length == 0) return null;
        string refv = J.S(tok["ref"], "");
        JsonObject? hero = null;
        JsonObject? creature = null;
        string kind = "custom";
        if (refv.StartsWith("char:"))
        {
            hero = J.Arr(roomState["chars"]).OfType<JsonObject>().FirstOrDefault(c => J.S(c["id"]) == refv.Substring(5));
            kind = "hero";
        }
        else if (refv.StartsWith("best:"))
        {
            creature = J.Arr(roomState["bestiary"]).OfType<JsonObject>().FirstOrDefault(c => J.S(c["id"]) == refv.Substring(5));
            kind = "creature";
        }

        int hpMax = Math.Max(1, J.I(tok["hpMax"], 1));
        int hp = Math.Clamp(J.I(tok["hp"], hpMax), 0, hpMax);
        int x = Math.Clamp(J.I(tok["x"], 0) + ox, 0, Cols - 1);
        int y = Math.Clamp(J.I(tok["y"], 0) + oy, 0, Rows - 1);
        int initMod = hero != null
            ? J.I(hero["init"], 0)
            : creature != null ? (int)Math.Floor((J.I(J.Obj(creature["abilities"])["dex"], 10) - 10) / 2.0) : 0;
        var act = J.Obj(tok["act"]);
        var c = new JsonObject
        {
            ["id"] = "t" + id,
            ["name"] = J.S(tok["name"], "Участник"),
            ["side"] = J.S(tok["side"], "party") == "party" ? "ally" : "enemy",
            ["kind"] = kind,
            ["ref"] = refv,
            ["hp"] = hp, ["hpMax"] = hpMax,
            ["ac"] = Math.Max(1, J.I(tok["ac"], 10)),
            ["init"] = J.I(tok["init"], 0),
            ["speed"] = Math.Max(0, J.I(tok["speed"], 30)),
            ["x"] = x, ["y"] = y, ["startX"] = x, ["startY"] = y,
            ["actions"] = new JsonObject { ["action"] = J.B(act["a"]), ["bonus"] = J.B(act["b"]), ["reaction"] = J.B(act["r"]) },
            ["moved"] = Math.Max(0, J.I(tok["moveUsed"], 0)),
            ["tempAc"] = 0,
            ["initMod"] = initMod,
            ["conditions"] = new JsonArray(),
            ["saves"] = BuildSaves(hero, creature),
            ["weapons"] = BuildWeapons(hero, creature),
            ["abilities"] = BuildAbilities(tok),
            ["spells"] = new JsonArray()
        };
        if (hero != null)
        {
            string ownerId = J.S(hero["ownerId"], "");
            if (ownerId.Length > 0) c["ownerId"] = ownerId;
            c["charId"] = J.S(hero["id"], "");
            FillSpells(c, hero, tok);
        }
        if (creature != null) c["bestId"] = J.S(creature["id"], "");
        return c;
    }

    private static JsonObject BuildSaves(JsonObject? hero, JsonObject? creature)
    {
        var saves = new JsonObject();
        var scores = hero != null ? J.Obj(hero["abilities"]) : creature != null ? J.Obj(creature["abilities"]) : new JsonObject();
        var profs = new HashSet<string>();
        if (hero != null) foreach (var p in J.Arr(hero["saveProfs"])) profs.Add(J.S(p, ""));
        int prof = Math.Max(1, J.I(hero?["prof"], 2));
        foreach (var ab in new[] { "str", "dex", "con", "int", "wis", "cha" })
        {
            int score = J.I(scores[ab], 10);
            int mod = (int)Math.Floor((score - 10) / 2.0);
            saves[ab] = mod + (profs.Contains(ab) ? prof : 0);
        }
        return saves;
    }

    private static int ParseIntPrefix(string? raw, int fallback = 0)
    {
        if (string.IsNullOrWhiteSpace(raw)) return fallback;
        var m = Regex.Match(raw, @"[+-]?\d+");
        return m.Success && int.TryParse(m.Value, out int n) ? n : fallback;
    }

    private static int ParseRangeFeet(string note, string type = "")
    {
        var m = Regex.Match(note ?? "", @"(\d+)\s*фт", RegexOptions.IgnoreCase);
        if (m.Success && int.TryParse(m.Groups[1].Value, out int n)) return n;
        return 5;
    }

    private static string DamageTypeRu(string raw) => string.IsNullOrWhiteSpace(raw) ? "" : char.ToUpper(raw.Trim()[0]) + raw.Trim().Substring(1);

    private static JsonObject? WeaponFromAttack(JsonObject a)
    {
        string name = J.S(a["name"], "");
        if (name.Length == 0) return null;
        string bonus = J.S(a["bonus"], "+0");
        string dmg = J.S(a["dmg"], "");
        if (dmg.Length == 0) return null;
        // Атаки вида «СЛ 14» — это спасбросковые способности, а не броски оружия.
        if (!bonus.TrimStart().StartsWith("+") && bonus.TrimStart() != "−" && bonus.TrimStart() != "-") return null;
        string note = J.S(a["note"], "");
        return new JsonObject
        {
            ["name"] = name,
            ["atk"] = ParseIntPrefix(bonus, 0),
            ["dmg"] = dmg,
            ["range"] = ParseRangeFeet(note),
            ["type"] = DamageTypeRu(J.S(a["dmgType"], ""))
        };
    }

    private static JsonArray BuildWeapons(JsonObject? hero, JsonObject? creature)
    {
        var arr = new JsonArray();
        var source = hero?["attacks"] ?? creature?["attacks"];
        foreach (var a in J.Arr(source).OfType<JsonObject>())
        {
            var w = WeaponFromAttack(a);
            if (w != null) arr.Add(w);
        }
        return arr;
    }

    private static string CostFromLegacy(string raw) => raw switch
    {
        "b" => "bonus",
        "r" => "reaction",
        "f" => "free",
        _ => "action"
    };

    private static JsonArray BuildAbilities(JsonObject tok)
    {
        var arr = new JsonArray();
        var res = J.Arr(tok["res"]);
        foreach (var a in J.Arr(tok["abilities"]).OfType<JsonObject>())
        {
            string name = J.S(a["n"], "");
            if (name.Length == 0) continue;
            int rIdx = J.I(a["res"], -1);
            int max = 1, used = 0;
            if (rIdx >= 0 && rIdx < res.Count && res[rIdx] is JsonObject ro)
            {
                max = Math.Max(1, J.I(ro["max"], 1));
                used = Math.Clamp(J.I(ro["used"], 0), 0, max);
            }
            var ab = new JsonObject
            {
                ["name"] = name,
                ["uses"] = max - used,
                ["max"] = max,
                ["cost"] = CostFromLegacy(J.S(a["cost"], "a")),
                ["desc"] = J.S(a["desc"], "")
            };
            string heal = J.S(a["heal"], "");
            if (heal.Length > 0) ab["heal"] = heal;
            arr.Add(ab);
        }
        return arr;
    }

    private static int AbilityMod(JsonObject scores, string key) => (int)Math.Floor((J.I(scores[key], 10) - 10) / 2.0);

    private static string DetectSave(string note)
    {
        string n = (note ?? "").ToUpperInvariant();
        // Короткие обозначения характеристик должны быть отдельными словами:
        // иначе «телепорт» содержит «ТЕЛ» и превращается в спасбросок Телосложения.
        string[] keys = { "str", "dex", "con", "int", "wis", "cha" };
        string[] marks = { "СИЛ", "ЛОВ", "ТЕЛ", "ИНТ", "МДР", "ХАР" };
        for (int i = 0; i < keys.Length; i++)
            if (Regex.IsMatch(n, @"(?<![А-ЯЁA-Z])" + marks[i] + @"(?![А-ЯЁA-Z])")) return keys[i];
        return "";
    }

    private static JsonArray? BuildSpells(JsonObject hero, string name, string note, int level, string rangeText)
    {
        // Используется только для превращения спасбросковых атак из списка attacks.
        return null;
    }

    private static JsonObject? SpellFromAttack(JsonObject a, int prof, int castMod)
    {
        string name = J.S(a["name"], "");
        string dmg = J.S(a["dmg"], "");
        if (name.Length == 0 || dmg.Length == 0) return null;
        string note = J.S(a["note"], "");
        string save = DetectSave(note);
        if (save.Length == 0) return null;
        return MakeSpell(name, 0, dmg, note, save, ParseRangeFeet(note), prof, castMod);
    }

    private static JsonObject MakeSpell(string name, int lvl, string dmg, string note, string save, int range, int prof, int castMod)
    {
        var s = new JsonObject
        {
            ["name"] = name,
            ["lvl"] = lvl,
            ["range"] = range
        };
        if (dmg.Length > 0) s["dmg"] = dmg;
        if (save.Length > 0) s["save"] = save;
        if (dmg.Length > 0 && save.Length == 0 && !IsHealSpellName(name)) s["atk"] = castMod + prof;
        if (IsHealSpellName(name) && dmg.Length > 0)
        {
            s.Remove("atk");
            s.Remove("save");
            s["heal"] = dmg;
            s.Remove("dmg");
        }
        if (note.Length > 0) s["desc"] = note;
        return s;
    }

    private static bool IsHealSpellName(string name)
    {
        string n = name.ToLowerInvariant();
        return n.Contains("леч") || n.Contains("исцел") || n.Contains("оживл");
    }

    private static void FillSpells(JsonObject target, JsonObject hero, JsonObject tok)
    {
        var scores = J.Obj(hero["abilities"]);
        int prof = Math.Max(1, J.I(hero["prof"], 2));
        string castAb = J.S(J.Obj(hero["spells"])["ability"], "");
        int castMod = castAb.Length > 0 ? AbilityMod(scores, castAb) : 0;
        int spellDc = 8 + prof + castMod;
        target["spellDC"] = spellDc;

        var spells = new JsonArray();
        var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        // Огненный снаряд и подобные атаки уже есть в списке оружия — не дублируем их заклинанием.
        foreach (var w in J.Arr(target["weapons"]).OfType<JsonObject>()) names.Add(J.S(w["name"], ""));
        foreach (var a in J.Arr(hero["attacks"]).OfType<JsonObject>())
        {
            var sp = SpellFromAttack(a, prof, castMod);
            if (sp != null && names.Add(J.S(sp["name"], ""))) spells.Add(sp);
        }

        var list = J.Arr(J.Obj(hero["spells"])["list"]).OfType<JsonObject>();
        foreach (var raw in list)
        {
            string name = J.S(raw["name"], "").Trim();
            if (name.Length == 0) continue;
            if (names.Contains(name)) continue;
            int lvl = J.I(raw["lvl"], 0);
            string note = J.S(raw["note"], "");
            string rangeRaw = J.S(raw["range"], "");
            int range = 60;
            var rm = Regex.Match(rangeRaw, @"(\d+)");
            if (rm.Success && int.TryParse(rm.Groups[1].Value, out int rv)) range = rv;
            else if (rangeRaw.Contains("себя")) range = 0;
            else if (rangeRaw.Contains("касание")) range = 5;
            string dmg = "";
            var dm = Regex.Match(note, @"(\d+d\d+(?:\s*[+-]\s*\d+)?)");
            if (dm.Success) dmg = Regex.Replace(dm.Groups[1].Value, @"\s+", "");
            string save = DetectSave(note);
            var sp = MakeSpell(name, lvl, dmg, note, save, range, prof, castMod);
            names.Add(name);
            spells.Add(sp);
        }
        target["spells"] = spells;

        // Ячейки заклинаний: max из листа, used — из ресурсов старой сцены.
        var slots = new JsonObject();
        var slotMax = J.Arr(J.Obj(hero["spells"])["slots"]);
        var res = J.Arr(tok["res"]);
        for (int i = 0; i < slotMax.Count; i++)
        {
            int max = Math.Max(0, J.I(slotMax[i], 0));
            if (max <= 0) continue;
            int used = 0;
            string resName = "Ячейки " + (i + 1) + " круга";
            var ro = res.OfType<JsonObject>().FirstOrDefault(x => J.S(x["n"], "").StartsWith("Ячейки " + (i + 1) + " ", StringComparison.OrdinalIgnoreCase));
            if (ro != null) used = Math.Clamp(J.I(ro["used"], 0), 0, max);
            slots[(i + 1).ToString()] = new JsonObject { ["used"] = used, ["max"] = max };
        }
        if (slots.Count > 0) target["slots"] = slots;
    }

    // =====================================================================
    //  Запись: мастер — полностью, игрок — только разрешённые боевые поля
    // =====================================================================

    private static JsonObject NormalizeBattleState(JsonObject input, string fallbackPhase)
    {
        var st = new JsonObject
        {
            ["phase"] = J.S(input["phase"], fallbackPhase) == "prep" ? "prep" : "active",
            ["sceneName"] = Clip(J.S(input["sceneName"], "Поле боя"), 120),
            ["round"] = Math.Clamp(J.I(input["round"], 1), 1, 9999),
            ["turnIndex"] = Math.Clamp(J.I(input["turnIndex"], 0), 0, 500),
            ["combatants"] = new JsonArray()
        };

        var wallArr = new JsonArray();
        var wallKeys = new HashSet<string>();
        foreach (var w in J.Arr(input["walls"]))
        {
            if (w is not JsonArray wa || wa.Count < 2) continue;
            int x = J.I(wa[0], -1), y = J.I(wa[1], -1);
            if (x < 0 || y < 0 || x >= Cols || y >= Rows) continue;
            if (wallKeys.Add(x + "," + y)) wallArr.Add(new JsonArray(x, y));
        }
        st["walls"] = wallArr;

        var coverArr = new JsonArray();
        var coverKeys = new HashSet<string>();
        foreach (var cv in J.Arr(input["covers"]).OfType<JsonObject>())
        {
            int x = J.I(cv["x"], -1), y = J.I(cv["y"], -1);
            string type = J.S(cv["type"], "");
            if (x < 0 || y < 0 || x >= Cols || y >= Rows || !CoverTypes.Contains(type)) continue;
            string key = x + "," + y;
            if (wallKeys.Contains(key) || !coverKeys.Add(key)) continue;
            coverArr.Add(new JsonObject { ["x"] = x, ["y"] = y, ["type"] = type });
        }
        st["covers"] = coverArr;

        var combs = new JsonArray();
        var ids = new HashSet<string>();
        foreach (var raw in J.Arr(input["combatants"]).OfType<JsonObject>())
        {
            if (combs.Count >= 100) break;
            var c = (JsonObject)raw.DeepClone();
            string id = J.S(c["id"], "");
            if (id.Length == 0 || !ids.Add(id)) continue;
            c["id"] = id;
            c["name"] = Clip(J.S(c["name"], "Участник"), 80);
            c["side"] = J.S(c["side"], "enemy") == "ally" ? "ally" : "enemy";
            c["hpMax"] = Math.Clamp(J.I(c["hpMax"], 1), 1, 100000);
            c["hp"] = Math.Clamp(J.I(c["hp"], 1), 0, J.I(c["hpMax"], 1));
            c["ac"] = Math.Clamp(J.I(c["ac"], 10), 1, 100);
            c["init"] = Math.Clamp(J.I(c["init"], 0), -100, 1000);
            c["speed"] = Math.Clamp(J.I(c["speed"], 30), 0, 1000);
            c["x"] = Math.Clamp(J.I(c["x"], 0), 0, Cols - 1);
            c["y"] = Math.Clamp(J.I(c["y"], 0), 0, Rows - 1);
            c["startX"] = Math.Clamp(J.I(c["startX"], J.I(c["x"], 0)), 0, Cols - 1);
            c["startY"] = Math.Clamp(J.I(c["startY"], J.I(c["y"], 0)), 0, Rows - 1);
            c["moved"] = Math.Max(0, J.I(c["moved"], 0));
            c["tempAc"] = Math.Clamp(J.I(c["tempAc"], 0), -100, 100);
            if (c["initMod"] != null) c["initMod"] = Math.Clamp(J.I(c["initMod"], 0), -100, 100);
            var actions = J.Obj(c["actions"]);
            c["actions"] = new JsonObject { ["action"] = J.B(actions["action"]), ["bonus"] = J.B(actions["bonus"]), ["reaction"] = J.B(actions["reaction"]) };
            if (c["conditions"] is not JsonArray) c["conditions"] = new JsonArray();
            if (c["saves"] is not JsonObject) c["saves"] = new JsonObject();
            if (c["weapons"] is not JsonArray) c["weapons"] = new JsonArray();
            if (c["abilities"] is not JsonArray) c["abilities"] = new JsonArray();
            if (c["spells"] is not JsonArray) c["spells"] = new JsonArray();
            combs.Add(c);
        }
        st["combatants"] = combs;
        var log = new JsonArray();
        foreach (var le in J.Arr(input["log"]).OfType<JsonObject>())
        {
            if (log.Count >= 80) break;
            log.Add(new JsonObject { ["r"] = Math.Clamp(J.I(le["r"], 1), 1, 9999), ["h"] = Clip(J.S(le["h"], ""), 1200) });
        }
        st["log"] = log;

        if (J.Arr(combs).Count == 0) st["turnIndex"] = 0;
        else if (J.I(st["turnIndex"], 0) >= J.Arr(combs).Count) st["turnIndex"] = 0;
        return st;
    }

    private static string Clip(string s, int max) => s.Length <= max ? s : s.Substring(0, max);

    private static JsonObject? ActiveOf(JsonObject state)
    {
        var list = J.Arr(state["combatants"]).OfType<JsonObject>().ToList();
        if (list.Count == 0) return null;
        var ordered = list.Select((c, i) => (c, i)).OrderByDescending(x => J.I(x.c["init"], 0)).ThenBy(x => x.i).Select(x => x.c).ToList();
        int ti = Math.Clamp(J.I(state["turnIndex"], 0), 0, ordered.Count - 1);
        return ordered[ti];
    }

    private static string NodeKey(JsonNode? n) => n == null ? "null" : n.ToJsonString(J.Opts);

    private static JsonObject MergePlayerBattle(JsonObject oldState, JsonObject incoming, string userId)
    {
        // Неизменяемые части карты.
        if (!J.Eq(oldState["phase"], incoming["phase"]) || !J.Eq(oldState["walls"], incoming["walls"]) || !J.Eq(oldState["covers"], incoming["covers"]))
            throw new ApiException(403, "Карту, стены и фазу боя меняет только мастер.");

        var oldList = J.Arr(oldState["combatants"]).OfType<JsonObject>().ToList();
        var inList = J.Arr(incoming["combatants"]).OfType<JsonObject>().ToList();
        var oldById = oldList.ToDictionary(c => J.S(c["id"], ""), c => c);
        if (oldList.Count != inList.Count || inList.Any(c => !oldById.ContainsKey(J.S(c["id"], ""))))
            throw new ApiException(403, "Состав участников боя меняет только мастер.");

        var active = ActiveOf(oldState);
        // Игрок вправе менять бой только в свой ход и только в пределах своего хода.
        // Раньше проверка срабатывала лишь при смене turnIndex, поэтому во время хода
        // врага можно было (например, прямым запросом к API) передвинуть своего героя.
        bool activeMine = active != null && J.S(active["ownerId"], "") == userId;
        if (!activeMine)
            throw new ApiException(403, "Сейчас не ваш ход.");
        bool turnChanged = J.I(oldState["round"], 1) != J.I(incoming["round"], 1) || J.I(oldState["turnIndex"], 0) != J.I(incoming["turnIndex"], 0);
        if (turnChanged)
        {
            // Игрок не может произвольно назначать, чей ход следующий: только передать ход
            // следующему живому участнику той же очереди (как это делает кнопка «Закончить ход»).
            var ordered = oldList.Select((c, i) => (c, i))
                .OrderByDescending(x => J.I(x.c["init"], 0)).ThenBy(x => x.i)
                .Select(x => x.c).ToList();
            int n = ordered.Count;
            int i = Math.Clamp(J.I(oldState["turnIndex"], 0), 0, Math.Max(0, n - 1));
            int nextI = i, nextRound = J.I(oldState["round"], 1), steps = 0;
            bool anyAlive = ordered.Any(x => J.I(x["hp"], 0) > 0);
            if (anyAlive)
            {
                do
                {
                    nextI = (nextI + 1) % n;
                    steps++;
                    if (nextI == 0) nextRound++;
                } while (J.I(ordered[nextI]["hp"], 0) <= 0 && steps < n);
            }
            if (!anyAlive || nextI != J.I(incoming["turnIndex"], 0) || nextRound != J.I(incoming["round"], 1))
                throw new ApiException(403, "Нельзя произвольно менять очередь ходов. Завершите свой ход — и очередь перейдёт дальше.");
        }

        var result = (JsonObject)oldState.DeepClone();
        result["round"] = incoming["round"]!.DeepClone();
        result["turnIndex"] = incoming["turnIndex"]!.DeepClone();
        result["log"] = J.CloneArr(incoming["log"]);

        var outList = new JsonArray();
        foreach (var inc in inList)
        {
            string id = J.S(inc["id"], "");
            var old = oldById[id];
            bool own = J.S(old["ownerId"], "") == userId;
            if (own)
            {
                // Своему герою игрок может менять только игровые поля; личность, атрибуты и вооружение — из БД.
                var merged = (JsonObject)inc.DeepClone();
                foreach (var key in new[] { "id", "name", "side", "kind", "ref", "charId", "bestId", "hpMax", "ac", "speed", "init", "initMod" })
                    if (old[key] != null) merged[key] = old[key]!.DeepClone(); else merged.Remove(key);
                outList.Add(merged);
            }
            else
            {
                // Чужим участникам игрок может менять только хиты, КЗ-эффекты и состояния (результат атаки/заклинания).
                var merged = (JsonObject)old.DeepClone();
                merged["hp"] = inc["hp"]?.DeepClone();
                merged["tempAc"] = inc["tempAc"]?.DeepClone();
                merged["conditions"] = J.CloneArr(inc["conditions"]);
                merged["hpMax"] = old["hpMax"]?.DeepClone();
                outList.Add(merged);
            }
        }
        result["combatants"] = outList;
        // Мастерские поля всегда остаются как были.
        result["phase"] = oldState["phase"]!.DeepClone();
        result["sceneName"] = oldState["sceneName"]?.DeepClone();
        result["walls"] = J.CloneArr(oldState["walls"]);
        result["covers"] = J.CloneArr(oldState["covers"]);
        return result;
    }

    private static async Task<IResult> PutBattle(HttpContext ctx, string roomId)
    {
        var sess = Auth.Require(ctx);
        var body = await ApiBody.ReadAsync(ctx);
        if (body["state"] is not JsonObject incoming)
            throw new ApiException(400, "Поле state должно быть JSON-объектом.");
        long? clientVersion = null;
        if (body["version"] != null)
        {
            var raw = J.S(body["version"], "");
            if (long.TryParse(raw, out var cv)) clientVersion = cv;
        }

        using var con = Db.Open();
        var room = Db.GetRoom(con, roomId) ?? throw new ApiException(404, "Комната не найдена.");
        var role = Db.GetRoomRole(con, roomId, sess.UserId) ?? throw new ApiException(403, "Вы не участник этой комнаты.");
        lock (StateService.Sync)
        {
            var loaded = LoadOrInit(con, room);
            if (clientVersion.HasValue && clientVersion.Value != loaded.Version)
            {
                throw new ApiException(409, "Состояние боя уже изменилось на сервере. Загружена свежая версия.", "conflict", new JsonObject
                {
                    ["version"] = loaded.Version,
                    ["state"] = loaded.State.DeepClone(),
                    ["role"] = role
                });
            }
            var normalized = NormalizeBattleState(incoming, J.S(loaded.State["phase"], "prep") == "prep" ? "prep" : "active");
            var savedState = role == "master" ? normalized : MergePlayerBattle(loaded.State, normalized, sess.UserId);
            long version = loaded.Version + 1;
            long now = Db.NowMs();
            SaveBattle(con, roomId, savedState, version, now);
            return Json(new JsonObject
            {
                ["ok"] = true,
                ["version"] = version,
                ["role"] = role,
                ["state"] = savedState.DeepClone()
            });
        }
    }

    // =====================================================================
    //  Добавление героя / существа из справочника комнаты (только мастер, подготовка)
    // =====================================================================

    private static (int X, int Y) FindFreeCell(JsonObject state, int preferX, int preferY)
    {
        bool Free(int x, int y)
        {
            if (x < 0 || y < 0 || x >= Cols || y >= Rows) return false;
            foreach (var w in J.Arr(state["walls"]))
                if (w is JsonArray wa && wa.Count >= 2 && J.I(wa[0], -1) == x && J.I(wa[1], -1) == y) return false;
            foreach (var cv in J.Arr(state["covers"]).OfType<JsonObject>())
                if (J.I(cv["x"], -1) == x && J.I(cv["y"], -1) == y) return false;
            foreach (var c in J.Arr(state["combatants"]).OfType<JsonObject>())
                if (J.I(c["x"], -1) == x && J.I(c["y"], -1) == y) return false;
            return true;
        }
        if (Free(preferX, preferY)) return (preferX, preferY);
        var candidates = new List<(int x, int y, int d)>();
        for (int y = 0; y < Rows; y++)
            for (int x = 0; x < Cols; x++)
                if (Free(x, y)) candidates.Add((x, y, Math.Abs(x - Cols / 2) + Math.Abs(y - Rows / 2)));
        if (candidates.Count == 0) throw new ApiException(409, "На поле нет свободной клетки.");
        var pick = candidates.OrderBy(c => c.d).ThenBy(c => c.y).ThenBy(c => c.x).First();
        return (pick.x, pick.y);
    }

    private static async Task<IResult> RecruitFromRoster(HttpContext ctx, string roomId)
    {
        var body = await ApiBody.ReadAsync(ctx);
        string kind = J.S(body["kind"], "");
        string rid = J.S(body["id"], "");
        if (rid.Length == 0) throw new ApiException(400, "Не указан участник справочника.");
        int reqX = J.I(body["x"], -1);
        int reqY = J.I(body["y"], -1);

        using var con = Db.Open();
        var (sess, room, role) = Access(con, ctx, roomId);
        if (role != "master") throw new ApiException(403, "Добавлять участников из справочника может только мастер.");

        lock (StateService.Sync)
        {
            var loaded = LoadOrInit(con, room);
            if (J.S(loaded.State["phase"], "prep") != "prep")
                throw new ApiException(409, "Новых участников из справочника можно добавлять только при подготовке к бою.");
            var roomState = StateService.LoadState(con, room).State;
            var fake = new JsonObject();
            string name;
            int hp, hpMax, ac, speed, initMod;

            if (kind == "hero")
            {
                var ch = J.Arr(roomState["chars"]).OfType<JsonObject>().FirstOrDefault(c => J.S(c["id"], "") == rid)
                    ?? throw new ApiException(404, "Герой не найден.");
                if (J.Arr(loaded.State["combatants"]).OfType<JsonObject>().Any(c => J.S(c["charId"], "") == rid))
                    throw new ApiException(409, "Этот герой уже есть на поле боя.");
                name = J.S(ch["name"], "Герой");
                hpMax = Math.Max(1, J.I(ch["hpMax"], 10));
                hp = Math.Clamp(J.I(ch["hpCur"], hpMax), 0, hpMax);
                ac = Math.Max(1, J.I(ch["ac"], 10));
                speed = Math.Max(0, J.I(ch["speed"], 30));
                initMod = J.I(ch["init"], 0);
                fake["ref"] = "char:" + rid;
                fake["side"] = "party";
            }
            else if (kind == "bestiary" || kind == "creature")
            {
                var b = J.Arr(roomState["bestiary"]).OfType<JsonObject>().FirstOrDefault(c => J.S(c["id"], "") == rid)
                    ?? throw new ApiException(404, "Существо не найдено.");
                name = J.S(b["name"], "Существо");
                hpMax = Math.Max(1, J.I(b["hpMax"], J.I(b["hp"], 10)));
                hp = hpMax;
                ac = Math.Max(1, J.I(b["ac"], 10));
                speed = Math.Max(0, J.I(b["speed"], 30));
                initMod = (int)Math.Floor((J.I(J.Obj(b["abilities"])["dex"], 10) - 10) / 2.0);
                fake["ref"] = "best:" + rid;
                fake["side"] = "enemy";
            }
            else throw new ApiException(400, "Неизвестный тип участника.");

            string rawId;
            do { rawId = Guid.NewGuid().ToString("N").Substring(0, 8); }
            while (J.Arr(loaded.State["combatants"]).OfType<JsonObject>().Any(c => J.S(c["id"], "") == "t" + rawId));
            fake["id"] = rawId;
            fake["name"] = name;
            fake["hp"] = hp; fake["hpMax"] = hpMax;
            fake["ac"] = ac; fake["speed"] = speed;
            fake["init"] = 10 + initMod;
            fake["x"] = 0; fake["y"] = 0;
            fake["act"] = new JsonObject();

            var token = ConvertLegacyToken(fake, roomState, 0, 0) ?? throw new ApiException(500, "Не удалось собрать участника.");
            token["init"] = Random.Shared.Next(1, 21) + initMod;
            token["initMod"] = initMod;
            var cell = FindFreeCell(loaded.State, reqX, reqY);
            token["x"] = cell.X; token["y"] = cell.Y;
            token["startX"] = cell.X; token["startY"] = cell.Y;
            J.Arr(loaded.State["combatants"]).Add(token);
            loaded.State["turnIndex"] = 0;
            loaded.State["round"] = 1;

            long version = loaded.Version + 1;
            SaveBattle(con, roomId, loaded.State, version, Db.NowMs());
            return Json(new JsonObject
            {
                ["ok"] = true,
                ["version"] = version,
                ["tokenId"] = J.S(token["id"], ""),
                ["state"] = loaded.State.DeepClone()
            });
        }
    }
}
