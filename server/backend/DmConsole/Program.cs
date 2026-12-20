using System.Net.Http.Json;
using System.Text;
using System.Text.Json;

Console.OutputEncoding = Encoding.UTF8;

var baseUrl = args.Length > 0 ? args[0] : "http://localhost:5000";
using var http = new HttpClient { BaseAddress = new Uri(baseUrl), Timeout = TimeSpan.FromSeconds(20) };

Console.WriteLine($"Клиент мастера → {baseUrl}");

try
{
    var ping = await http.GetFromJsonAsync<DbPing>("/api/db/ping");
    Console.WriteLine($"БД: {ping?.Database}, пользователь: {ping?.User}\n");
}
catch (Exception ex)
{
    Console.WriteLine($"Сервер недоступен: {ex.Message}\nЗапустите Server и повторите.");
    return;
}

var campaignId = await PickCampaign();
if (campaignId is null) return;

var last = new List<NpcRow>();

while (true)
{
    Console.WriteLine();
    Console.WriteLine("=== МАСТЕР: НПС ===");
    Console.WriteLine("1) Список НПС       5) Жив/мёртв");
    Console.WriteLine("2) Карточка НПС     6) Удалить");
    Console.WriteLine("3) Создать НПС      7) Фракции");
    Console.WriteLine("4) Редактировать    8) Сменить кампанию");
    Console.WriteLine("0) Выход");
    Console.Write("> ");

    switch (Console.ReadLine()?.Trim())
    {
        case "1": await ListNpcs(); break;
        case "2": await ShowNpc(); break;
        case "3": await CreateNpc(); break;
        case "4": await EditNpc(); break;
        case "5": await ToggleAlive(); break;
        case "6": await DeleteNpc(); break;
        case "7": await Factions(); break;
        case "8": campaignId = await PickCampaign() ?? campaignId; break;
        case "0": return;
        default: Console.WriteLine("Нет такого пункта."); break;
    }
}

// ---------- кампании ----------
async Task<Guid?> PickCampaign()
{
    var campaigns = await http.GetFromJsonAsync<List<CampaignRow>>("/api/campaigns") ?? [];
    if (campaigns.Count == 0)
    {
        Console.WriteLine("Кампаний нет. Создаю тестовую...");
        var user = await Post<IdRow>("/api/dev/users?email=dm@test&displayName=Мастер", null);
        var created = await Post<IdRow>("/api/campaigns", new { name = "Тестовая кампания", dmId = user!.Id });
        return created!.Id;
    }

    Console.WriteLine("\nКампании:");
    for (int i = 0; i < campaigns.Count; i++)
        Console.WriteLine($"{i + 1}) {campaigns[i].Name} [{campaigns[i].Type}]");
    Console.Write("Номер: ");
    var idx = ReadInt(1, campaigns.Count, 1);
    return campaigns[idx - 1].Id;
}

// ---------- операции ----------
async Task ListNpcs()
{
    Console.Write("Поиск (Enter — все): ");
    var search = Console.ReadLine()?.Trim();
    var url = $"/api/campaigns/{campaignId}/npcs" + (string.IsNullOrEmpty(search) ? "" : $"?search={Uri.EscapeDataString(search)}");

    last = await http.GetFromJsonAsync<List<NpcRow>>(url) ?? [];
    if (last.Count == 0) { Console.WriteLine("Пусто."); return; }

    Console.WriteLine();
    Console.WriteLine($"{"#",-3} {"Имя",-26} {"Локация",-18} {"HP",-9} {"AC",-4} {"Статус",-8} ver");
    Console.WriteLine(new string('-', 80));
    for (int i = 0; i < last.Count; i++)
    {
        var n = last[i];
        Console.WriteLine($"{i + 1,-3} {Cut(n.Name, 25),-26} {Cut(n.Location ?? "—", 17),-18} " +
                          $"{n.HpCurrent + "/" + n.HpMax,-9} {n.Ac,-4} {(n.IsAlive ? "жив" : "мёртв"),-8} {n.Version}");
    }
}

async Task ShowNpc()
{
    var id = await PickNpc();
    if (id is null) return;

    var n = await http.GetFromJsonAsync<NpcFull>($"/api/npcs/{id}");
    if (n is null) { Console.WriteLine("Не найдено."); return; }

    Console.WriteLine();
    Console.WriteLine($"=== {n.Name} ===");
    Console.WriteLine($"Локация:   {n.Location ?? "—"}");
    Console.WriteLine($"Фракция:   {n.FactionId?.ToString() ?? "—"}");
    Console.WriteLine($"Статус:    {(n.IsAlive ? "жив" : "мёртв")}");
    Console.WriteLine($"HP:        {n.HpCurrent}/{n.HpMax} (+{n.TempHp} врем.)");
    Console.WriteLine($"AC / скорость: {n.Ac} / {n.Speed}");
    Console.WriteLine($"Публично:  {n.PublicNotes ?? "—"}");
    Console.WriteLine($"Мастеру:   {n.DmNotes ?? "—"}");
    Console.WriteLine($"Statblock: {n.StatBlock?.GetRawText() ?? "{}"}");
    Console.WriteLine($"Версия:    {n.Version}, изменён {n.UpdatedAt:dd.MM.yyyy HH:mm}");
}

async Task CreateNpc()
{
    Console.Write("Имя: ");
    var name = Console.ReadLine()?.Trim();
    if (string.IsNullOrEmpty(name)) { Console.WriteLine("Имя обязательно."); return; }

    var body = new
    {
        name,
        location = Ask("Локация"),
        hpMax = AskShort("Макс. HP", 10),
        ac = AskShort("AC", 10),
        speed = AskShort("Скорость", 30),
        publicNotes = Ask("Публичное описание"),
        dmNotes = Ask("Заметки мастера"),
        factionId = await AskFaction()
    };

    var created = await Post<IdRow>($"/api/campaigns/{campaignId}/npcs", body);
    if (created is not null) Console.WriteLine($"Создан: {created.Id}");
}

async Task EditNpc()
{
    var id = await PickNpc();
    if (id is null) return;

    var n = await http.GetFromJsonAsync<NpcFull>($"/api/npcs/{id}");
    if (n is null) return;

    Console.WriteLine("Пустой ввод = оставить как есть.");
    var patch = new Dictionary<string, object?>();

    AddIfNotEmpty(patch, "name", Ask($"Имя [{n.Name}]"));
    AddIfNotEmpty(patch, "location", Ask($"Локация [{n.Location ?? "—"}]"));
    AddIfNotNull(patch, "hpMax", AskShortOrNull($"Макс. HP [{n.HpMax}]"));
    AddIfNotNull(patch, "hpCurrent", AskShortOrNull($"Текущий HP [{n.HpCurrent}]"));
    AddIfNotNull(patch, "tempHp", AskShortOrNull($"Временные HP [{n.TempHp}]"));
    AddIfNotNull(patch, "ac", AskShortOrNull($"AC [{n.Ac}]"));
    AddIfNotNull(patch, "speed", AskShortOrNull($"Скорость [{n.Speed}]"));
    AddIfNotEmpty(patch, "publicNotes", Ask("Публичное описание"));
    AddIfNotEmpty(patch, "dmNotes", Ask("Заметки мастера"));
    patch["expectedVersion"] = n.Version;
    patch["comment"] = "Правка из консоли мастера";

    if (patch.Count == 2) { Console.WriteLine("Нечего менять."); return; }

    var resp = await http.PatchAsJsonAsync($"/api/npcs/{id}", patch);
    if (resp.IsSuccessStatusCode) Console.WriteLine("Сохранено.");
    else Console.WriteLine($"Ошибка {(int)resp.StatusCode}: {await resp.Content.ReadAsStringAsync()}");
}

async Task ToggleAlive()
{
    var id = await PickNpc();
    if (id is null) return;
    var n = await http.GetFromJsonAsync<NpcFull>($"/api/npcs/{id}");
    if (n is null) return;

    var resp = await http.PatchAsJsonAsync($"/api/npcs/{id}", new { isAlive = !n.IsAlive });
    Console.WriteLine(resp.IsSuccessStatusCode
        ? $"{n.Name}: теперь {(n.IsAlive ? "мёртв" : "жив")}"
        : await resp.Content.ReadAsStringAsync());
}

async Task DeleteNpc()
{
    var id = await PickNpc();
    if (id is null) return;
    Console.Write("Точно удалить? (y/n): ");
    if (Console.ReadLine()?.Trim().ToLower() != "y") return;

    var resp = await http.DeleteAsync($"/api/npcs/{id}");
    Console.WriteLine(resp.IsSuccessStatusCode ? "Удалён (мягко, запись остаётся в БД)." : "Не удалось.");
}

async Task Factions()
{
    var list = await http.GetFromJsonAsync<List<FactionRow>>($"/api/campaigns/{campaignId}/factions") ?? [];
    Console.WriteLine("\nФракции:");
    if (list.Count == 0) Console.WriteLine("  (нет)");
    foreach (var f in list) Console.WriteLine($"  {f.Name}  [{f.Id}]");

    Console.Write("Создать новую? (Enter — нет): ");
    var name = Console.ReadLine()?.Trim();
    if (string.IsNullOrEmpty(name)) return;
    await Post<IdRow>($"/api/campaigns/{campaignId}/factions", new { name });
    Console.WriteLine("Создана.");
}

// ---------- выбор ----------
async Task<Guid?> PickNpc()
{
    if (last.Count == 0) await ListNpcs();
    if (last.Count == 0) return null;

    Console.Write("Номер из списка (или GUID): ");
    var input = Console.ReadLine()?.Trim();
    if (Guid.TryParse(input, out var guid)) return guid;
    if (int.TryParse(input, out var i) && i >= 1 && i <= last.Count) return last[i - 1].Id;
    Console.WriteLine("Не понял выбор.");
    return null;
}

async Task<Guid?> AskFaction()
{
    var list = await http.GetFromJsonAsync<List<FactionRow>>($"/api/campaigns/{campaignId}/factions") ?? [];
    if (list.Count == 0) return null;

    Console.WriteLine("Фракция: 0) без фракции");
    for (int i = 0; i < list.Count; i++) Console.WriteLine($"  {i + 1}) {list[i].Name}");
    var idx = ReadInt(0, list.Count, 0);
    return idx == 0 ? null : list[idx - 1].Id;
}

// ---------- утилиты ----------
async Task<T?> Post<T>(string url, object? body)
{
    var resp = body is null
        ? await http.PostAsync(url, null)
        : await http.PostAsJsonAsync(url, body);

    if (!resp.IsSuccessStatusCode)
    {
        Console.WriteLine($"Ошибка {(int)resp.StatusCode}: {await resp.Content.ReadAsStringAsync()}");
        return default;
    }
    return await resp.Content.ReadFromJsonAsync<T>();
}

static string? Ask(string label)
{
    Console.Write($"{label}: ");
    var s = Console.ReadLine()?.Trim();
    return string.IsNullOrEmpty(s) ? null : s;
}

static short AskShort(string label, short def)
{
    Console.Write($"{label} [{def}]: ");
    return short.TryParse(Console.ReadLine(), out var v) ? v : def;
}

static short? AskShortOrNull(string label)
{
    Console.Write($"{label}: ");
    return short.TryParse(Console.ReadLine(), out var v) ? v : null;
}

static int ReadInt(int min, int max, int def)
{
    return int.TryParse(Console.ReadLine(), out var v) && v >= min && v <= max ? v : def;
}

static void AddIfNotEmpty(Dictionary<string, object?> d, string k, string? v)
{ if (!string.IsNullOrEmpty(v)) d[k] = v; }

static void AddIfNotNull(Dictionary<string, object?> d, string k, object? v)
{ if (v is not null) d[k] = v; }

static string Cut(string s, int max) => s.Length <= max ? s : s[..(max - 1)] + "…";

// ---------- контракты ----------
record DbPing(string Database, string User, string Version);
record IdRow(Guid Id);
record CampaignRow(Guid Id, string Name, string Type, Guid DmId);
record FactionRow(Guid Id, string Name);
record NpcRow(Guid Id, string Name, string? Location, bool IsAlive, short HpCurrent, short HpMax, short Ac, Guid? FactionId, int Version, DateTimeOffset UpdatedAt);
record NpcFull(Guid Id, Guid CampaignId, string Name, Guid? FactionId, string? Location, bool IsAlive,
    short HpMax, short HpCurrent, short TempHp, short Ac, short Speed, JsonElement? StatBlock,
    string? PublicNotes, string? DmNotes, int Version, DateTimeOffset CreatedAt, DateTimeOffset UpdatedAt);