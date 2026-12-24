using System.Text.Json.Nodes;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using DndDesktop.Services;

namespace DndDesktop.Views;

public sealed partial class PlayerShell
{
    private static readonly Brush StrikeBrush = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#777584"));

    private StackPanel Page(string kicker, string title, string lead)
    {
        var root = new StackPanel { Margin = new Thickness(28, 24, 28, 44), MaxWidth = 1260, HorizontalAlignment = HorizontalAlignment.Center };
        var meta = Ui.Label(kicker, Ui.Accent, 10.5);
        meta.HorizontalAlignment = HorizontalAlignment.Center;
        root.Children.Add(meta);
        var h = Ui.OrnamentHeading(title, 31);
        h.Margin = new Thickness(0, 8, 0, 0);
        root.Children.Add(h);
        var l = Ui.Txt(lead, 12.8, "#A8A6B4", false, true);
        l.LineHeight = 19;
        l.Margin = new Thickness(0, 14, 0, 20);
        l.MaxWidth = 960;
        l.HorizontalAlignment = HorizontalAlignment.Left;
        root.Children.Add(l);
        return root;
    }

    private static UIElement Avatar(string name, double size = 50)
    {
        var initial = string.IsNullOrWhiteSpace(name) ? "?" : name.Trim()[..1].ToUpperInvariant();
        return new Border
        {
            Width = size, Height = size, CornerRadius = new CornerRadius(size / 2),
            Background = Ui.Br("#2B2840"), BorderBrush = Ui.Br("#514987"), BorderThickness = new Thickness(1),
            Child = new TextBlock { Text = initial, Foreground = Ui.Br(Ui.AccentSoft), FontSize = size * 0.38, FontWeight = FontWeights.Bold, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center }
        };
    }

    private static string HpColor(double pct) => pct > 50 ? Ui.Green : pct >= 25 ? Ui.Gold : Ui.Red;



    private UIElement BuildParty()
    {
        var root = Page("Игрок · отряд", "Отряд", "Ваш персонаж показан точно. Состояние союзников приблизительное: сервер намеренно не раскрывает чужие точные хиты, характеристики и заметки.");
        var wrap = new WrapPanel();
        foreach (var c in Jx.Objects(_state["chars"]))
        {
            var id = Jx.S(c["id"]);
            var own = id == _charId;
            var name = Str(c["name"], "Герой");
            var level = Jx.I(c["level"], 1);
            var cls = Str(c["cls"], "Искатель приключений");
            var race = Str(c["race"], "");
            var subclass = Str(c["subclass"], "");
            var conditions = Str(c["conditions"], "");
            var stack = new StackPanel();
            var top = Ui.HStack(Avatar(name, 46), Ui.VStack(Ui.Txt(name, 18, "#F4F1FC", true, false, "Georgia"), Ui.Txt(race + " · " + cls + (subclass.Length > 0 ? " (" + subclass + ")" : "") + " · " + level + " ур.", 11.5, Ui.Muted, false, true)));
            ((FrameworkElement)top.Children[1]).Margin = new Thickness(11, 0, 0, 0);
            stack.Children.Add(top);
            var badge = own ? Ui.Badge("ВАШ ПЕРСОНАЖ", "#C6F3D5", "#1B2A23", "#2F624B") : Ui.Badge("СОЮЗНИК · ПРИБЛИЗИТЕЛЬНО", "#D6D2EA", "#27242F", "#444053");
            badge.Margin = new Thickness(0, 13, 0, 9);
            badge.HorizontalAlignment = HorizontalAlignment.Left;
            stack.Children.Add(badge);
            if (own)
            {
                var hp = Jx.I(c["hpCur"]);
                var max = Math.Max(1, Jx.I(c["hpMax"], 1));
                var pct = Math.Clamp(hp * 100.0 / max, 0, 100);
                var hpText = Ui.HStack(Ui.Txt("Хиты: " + hp + " / " + max, 12.8, "#E9E7F2", true), Ui.Txt("   КД " + Jx.I(c["ac"], 10) + "   Скорость " + Jx.I(c["speed"], 30) + " фт", 12.3, Ui.Muted));
                stack.Children.Add(hpText);
                var bar = Ui.Progress(pct, HpColor(pct), 7);
                bar.Margin = new Thickness(0, 8, 0, 0);
                stack.Children.Add(bar);
                if (conditions.Length > 0) { var cond = Ui.Txt("Состояния: " + conditions, 12, Ui.Gold, false, true); cond.Margin = new Thickness(0, 8, 0, 0); stack.Children.Add(cond); }
            }
            else
            {
                var pct = Math.Clamp(Jx.I(c["hpApproxPct"]), 0, 100);
                var band = Str(c["hpBand"], "—");
                var hpRow = Ui.HStack(Ui.Txt("Состояние: " + band, 12.8, "#E9E7F2", true), Ui.Txt("   ≈ " + pct + "% хитов", 12.3, Ui.Muted));
                stack.Children.Add(hpRow);
                var bar = Ui.Progress(pct, HpColor(pct), 7);
                bar.Margin = new Thickness(0, 8, 0, 0);
                stack.Children.Add(bar);
                if (c["voidApprox"] != null)
                {
                    var v = Jx.I(c["voidApprox"]);
                    var vt = Ui.Txt("Пустота (примерно): " + v + "%", 12, Ui.AccentSoft);
                    vt.Margin = new Thickness(0, 9, 0, 0);
                    stack.Children.Add(vt);
                }
                if (conditions.Length > 0) { var cond = Ui.Txt("Состояния: " + conditions, 12, Ui.Gold, false, true); cond.Margin = new Thickness(0, 8, 0, 0); stack.Children.Add(cond); }
            }
            if (own)
            {
                var notes = Str(c["notes"]);
                if (notes.Length > 0)
                {
                    var nt = Ui.Txt("Заметки: " + notes, 11.8, Ui.Faint, false, true);
                    nt.LineHeight = 17;
                    nt.Margin = new Thickness(0, 11, 0, 0);
                    stack.Children.Add(nt);
                }
            }
            var card = Ui.Card(stack, 18, "#1C1C20", own ? "#514A77" : "#303038", 12, new Thickness(0, 0, 14, 14));
            card.Width = 350;
            wrap.Children.Add(card);
        }
        root.Children.Add(wrap);
        return Ui.Scroll(root);
    }



    private UIElement BuildQuests()
    {
        var root = Page("Игрок · журнал заданий", "Квесты", "Здесь только выданные вам квесты. Личные задания других героев и скрытые заметки мастера сервер не передаёт. Отмечайте выполненные задачи и ведите личные заметки — они сохраняются в БД.");
        var quests = Jx.Objects(_state["quests"]).ToList();
        if (quests.Count == 0)
        {
            root.Children.Add(Ui.Card(Ui.Txt("Мастер пока не выдал вам ни одного квеста.", 13, Ui.Muted), 20, "#1C1C20", "#303038"));
            return Ui.Scroll(root);
        }
        foreach (var q in quests)
        {
            var kind = Str(q["kind"], "side") == "main" ? "ОСНОВНОЙ КВЕСТ" : "ПОБОЧНЫЙ КВЕСТ";
            var personal = Str(q["scope"]) == "personal";
            var title = Str(q["title"], "Квест");
            var badges = Ui.HStack(
                Ui.Badge(kind, Str(q["kind"]) == "main" ? "#F0D695" : "#C8C5D8", Str(q["kind"]) == "main" ? "#2D281C" : "#25252C", Str(q["kind"]) == "main" ? "#615234" : "#3C3C47"),
                Ui.Badge(personal ? "ЛИЧНЫЙ" : "ОБЩИЙ", personal ? "#F1B7E8" : "#B9D9F5", personal ? "#2E1F2D" : "#1E2833", personal ? "#5B3D57" : "#344657"));
            ((FrameworkElement)badges.Children[1]).Margin = new Thickness(7, 0, 0, 0);
            var stack = new StackPanel();
            stack.Children.Add(badges);
            var t = Ui.Txt(title, 22, "#F4F1FC", false, true, "Georgia");
            t.Margin = new Thickness(0, 11, 0, 0);
            stack.Children.Add(t);
            var metaParts = new List<string>();
            if (Str(q["giver"]).Length > 0) metaParts.Add("Заказчик: " + Str(q["giver"]));
            if (Str(q["city"]).Length > 0) metaParts.Add(Str(q["city"]));
            if (Str(q["country"]).Length > 0) metaParts.Add(Str(q["country"]));
            if (Str(q["status"]) == "active") metaParts.Add("статус: активен");
            if (metaParts.Count > 0)
            {
                var meta = Ui.Txt(string.Join("  ·  ", metaParts), 11.7, Ui.Faint);
                meta.Margin = new Thickness(0, 7, 0, 0);
                stack.Children.Add(meta);
            }
            var pub = Ui.Txt(Str(q["publicDesc"]), 13, "#C8C5D5", false, true);
            pub.LineHeight = 20;
            pub.Margin = new Thickness(0, 12, 0, 0);
            if (pub.Text.Length > 0) stack.Children.Add(pub);

            var charInfo = Jx.O(q["charInfo"]);
            if (_charId != null && charInfo[_charId] != null)
            {
                var ciText = Jx.S(charInfo[_charId]);
                if (ciText.Length > 0)
                {
                    var ci = Ui.VStack(Ui.Label("Известно только вашему герою", Ui.Gold, 9.5), Ui.Txt(ciText, 12.8, "#E8DFC5", false, true));
                    ((FrameworkElement)ci.Children[1]).Margin = new Thickness(0, 5, 0, 0);
                    var box = Ui.Card(ci, 12, "#262419", "#4E462F", 8, new Thickness(0, 13, 0, 0));
                    stack.Children.Add(box);
                }
            }
            if (!Jx.B(q["secretHidden"], true) && q["secretDesc"] != null)
            {
                var secret = Ui.VStack(Ui.Label("Заметки мастера · открыты игрокам", Ui.Accent, 9.5), Ui.Txt(Str(q["secretDesc"]), 12.8, "#D8D3EF", false, true));
                ((FrameworkElement)secret.Children[1]).Margin = new Thickness(0, 5, 0, 0);
                stack.Children.Add(Ui.Card(secret, 12, "#211E30", "#4A416F", 8, new Thickness(0, 12, 0, 0)));
            }

            var reward = Str(q["reward"]);
            if (reward.Length > 0)
            {
                var rr = Ui.HStack(Ui.Label("Награда", Ui.Gold, 9.5), Ui.Txt(reward, 12.5, "#E8DEBB", false, true));
                ((FrameworkElement)rr.Children[1]).Margin = new Thickness(9, 0, 0, 0);
                rr.Margin = new Thickness(0, 12, 0, 0);
                stack.Children.Add(rr);
            }

            var tasks = Jx.A(q["tasks"]).OfType<JsonObject>().ToList();
            if (tasks.Count > 0)
            {
                stack.Children.Add(Ui.Divider(12));
                stack.Children.Add(Ui.Label("Задачи", Ui.Faint, 9.5));
                foreach (var task in tasks)
                {
                    var taskObj = task;
                    var done = Str(taskObj["state"], "open") == "done";
                    var cb = new CheckBox
                    {
                        IsChecked = done,
                        Content = Str(taskObj["text"], "Задача"),
                        Foreground = Ui.Br(done ? "#8F8C9D" : "#E1DEEB"),
                        FontSize = 12.8,
                        Margin = new Thickness(0, 8, 0, 0),
                        VerticalContentAlignment = VerticalAlignment.Center
                    };
                    if (done) cb.FontStyle = FontStyles.Italic;
                    cb.Checked += (_, _) => { if (_suppressEvents) return; taskObj["state"] = "done"; MarkDirty(); RefreshActive(); };
                    cb.Unchecked += (_, _) => { if (_suppressEvents) return; taskObj["state"] = "open"; MarkDirty(); RefreshActive(); };
                    stack.Children.Add(cb);
                }
            }

            string noteValue = "";
            if (q["notes"] is JsonObject noteObj && _charId != null && noteObj[_charId] != null) noteValue = Jx.S(noteObj[_charId]);
            else if (q["playerNotes"] is JsonObject pn && _charId != null && pn[_charId] != null) noteValue = Jx.S(pn[_charId]);
            else if (q["notes"] is JsonValue noteVal) noteValue = Jx.S(noteVal);
            var noteBox = Ui.Input(noteValue, double.NaN, true, false, 58);
            noteBox.Margin = new Thickness(0, 6, 0, 0);
            noteBox.GotKeyboardFocus += (_, _) => _editFocus++;
            noteBox.LostKeyboardFocus += (_, _) => _editFocus = Math.Max(0, _editFocus - 1);
            noteBox.TextChanged += (_, _) =>
            {
                if (_suppressEvents || _charId == null) return;
                q["notes"] = new JsonObject { [_charId] = noteBox.Text };
                MarkDirty();
            };
            var noteStack = new StackPanel { Margin = new Thickness(0, 13, 0, 0) };
            noteStack.Children.Add(Ui.Label("Мои заметки по квесту", Ui.Faint, 9.5));
            noteStack.Children.Add(noteBox);
            stack.Children.Add(noteStack);

            root.Children.Add(Ui.Card(stack, 22, "#1C1C20", "#303038", 12, new Thickness(0, 0, 0, 14)));
        }
        return Ui.Scroll(root);
    }



    private UIElement BuildFactions()
    {
        var root = Page("Игрок · известные организации", "Фракции", "Только известные вашему герою фракции и открытые лично вам НПС. Отношение показано приблизительно — таким его видит персонаж.");
        var factions = Jx.Objects(_state["factions"]).ToList();
        if (factions.Count == 0)
        {
            root.Children.Add(Ui.Card(Ui.Txt("Вашему герою пока не известны фракции. Мастер может открыть их по ходу игры.", 13, Ui.Muted), 20));
            return Ui.Scroll(root);
        }
        foreach (var f in factions)
        {
            var name = Str(f["name"], "Фракция");
            var titleRow = Ui.HStack(Avatar(name, 42), Ui.VStack(Ui.Txt(name, 21, "#F4F1FC", false, true, "Georgia"), Ui.Txt(string.Join(" · ", new[] { Str(f["city"]), Str(f["country"]) }.Where(s => s.Length > 0)), 11.5, Ui.Faint)));
            ((FrameworkElement)titleRow.Children[1]).Margin = new Thickness(11, 0, 0, 0);
            var stack = new StackPanel();
            stack.Children.Add(titleRow);
            var info = Str(f["info"]);
            if (info.Length > 0)
            {
                var it = Ui.Txt(info, 13, "#C8C5D5", false, true);
                it.LineHeight = 20;
                it.Margin = new Thickness(0, 13, 0, 0);
                stack.Children.Add(it);
            }
            var members = Jx.Objects(f["members"]).ToList();
            if (members.Count > 0)
            {
                stack.Children.Add(Ui.Divider(12));
                stack.Children.Add(Ui.Label("Известные участники", Ui.Faint, 9.5));
                foreach (var m in members)
                {
                    var label = Str(m["attitudeLabel"], "нейтрален");
                    var attitude = Jx.I(m["attitude"]);
                    var color = attitude <= -40 ? Ui.Red : attitude < 0 ? Ui.Gold : attitude >= 40 ? Ui.Green : Ui.Blue;
                    var row = new Grid { Margin = new Thickness(0, 8, 0, 0) };
                    row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
                    row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
                    row.Children.Add(Ui.Txt(Str(m["name"], "НПС"), 13, "#E3E0EE"));
                    var badge = Ui.Badge(label, color, "#202028", "#3B3B48");
                    Grid.SetColumn(badge, 1);
                    row.Children.Add(badge);
                    stack.Children.Add(row);
                }
            }
            root.Children.Add(Ui.Card(stack, 22, "#1C1C20", "#303038", 12, new Thickness(0, 0, 0, 14)));
        }
        return Ui.Scroll(root);
    }



    private string? _selectedShopId;

    private void ApplyPurchasedState(JsonObject res)
    {
        if (res["state"] is JsonObject st) _state = (JsonObject)st.DeepClone();
        _version = Jx.I(res["version"], _version);
        _dirty = false;
        SetSaveStatus("Сохранено в БД ✓", Ui.Green);
    }

    private UIElement BuildShop()
    {
        var shops = Jx.Objects(_state["shops"]).ToList();
        var root = Page("Игрок · торговля", "Лавки", "Цены и наличие приходят с сервера. Покупка списывает монеты, уменьшает остаток товара и добавляет предмет в инвентарь вашего героя в базе данных.");
        if (shops.Count == 0)
        {
            root.Children.Add(Ui.Card(Ui.Txt("Поблизости пока нет открытых лавок.", 13, Ui.Muted), 20));
            return Ui.Scroll(root);
        }
        if (_selectedShopId == null || shops.All(s => Jx.S(s["id"]) != _selectedShopId)) _selectedShopId = Jx.S(shops[0]["id"]);
        var wallet = Ui.HStack(Ui.Label("Кошелёк героя", Ui.Gold, 9.5), Ui.Txt(Jx.CoinsText(OwnChar["coins"]), 14, "#F2D98B", true));
        ((FrameworkElement)wallet.Children[1]).Margin = new Thickness(10, 0, 0, 0);
        wallet.Margin = new Thickness(0, 0, 0, 12);
        root.Children.Add(wallet);
        var tabs = new WrapPanel();
        foreach (var shop in shops)
        {
            var id = Jx.S(shop["id"]);
            var b = Ui.Btn(Str(shop["name"], "Лавка"), (_, _) => { _selectedShopId = id; RefreshActive(); }, id == _selectedShopId, true);
            b.Margin = new Thickness(0, 0, 7, 8);
            tabs.Children.Add(b);
        }
        root.Children.Add(tabs);
        var selected = shops.First(s => Jx.S(s["id"]) == _selectedShopId);
        var desc = Str(selected["description"]);
        if (desc.Length > 0)
        {
            var d = Ui.Txt(desc, 12.8, Ui.Muted, false, true);
            d.Margin = new Thickness(0, 4, 0, 13);
            root.Children.Add(d);
        }
        foreach (var item in Jx.Objects(selected["items"]))
        {
            var shopId = Jx.S(selected["id"]);
            var itemId = Jx.S(item["id"]);
            var avail = Jx.I(item["avail"]);
            var price = Jx.D(item["price"]);
            var grid = new Grid();
            grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            var left = new StackPanel();
            var name = Ui.Txt(Str(item["name"], "Товар"), 15, avail > 0 ? "#F1EFF8" : "#8D8A9A", true);
            left.Children.Add(name);
            var ide = Str(item["desc"]);
            if (ide.Length > 0)
            {
                var dt = Ui.Txt(ide, 12, Ui.Muted, false, true);
                dt.Margin = new Thickness(0, 4, 0, 0);
                left.Children.Add(dt);
            }
            var meta = Ui.Txt("В наличии: " + avail + "   ·   Цена: " + Jx.NumText(price) + " зм", 11.8, avail > 0 ? Ui.Faint : Ui.Red);
            meta.Margin = new Thickness(0, 6, 0, 0);
            left.Children.Add(meta);
            Grid.SetColumn(left, 0);
            grid.Children.Add(left);

            var buyPanel = new StackPanel { Orientation = Orientation.Horizontal, VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(14, 0, 0, 0) };
            var qtyBox = Ui.Input("1", 44, false, avail <= 0);
            qtyBox.TextAlignment = TextAlignment.Center;
            qtyBox.ToolTip = "Количество";
            qtyBox.GotKeyboardFocus += (_, _) => _editFocus++;
            qtyBox.LostKeyboardFocus += (_, _) => _editFocus = Math.Max(0, _editFocus - 1);
            qtyBox.Margin = new Thickness(0, 0, 7, 0);
            Button? buy = null;
            buy = Ui.Btn(avail > 0 ? "Купить" : "Нет в наличии", async (_, _) =>
            {
                if (buy == null) return;
                if (!int.TryParse(qtyBox.Text.Trim(), out var qty) || qty < 1) { Toast("Укажите количество от 1.", true); return; }
                buy.IsEnabled = false;
                try
                {
                    await FlushAsync();
                    var res = await _api.BuyAsync(_roomId, shopId, itemId, qty);
                    ApplyPurchasedState(res);
                    Toast("Куплено: " + Str(item["name"], "товар") + " × " + qty + ". Инвентарь и кошелёк обновлены в БД.");
                    RefreshActive();
                }
                catch (ApiException ex) { Toast(ex.Message, true); buy.IsEnabled = true; }
                catch (Exception ex) { Toast("Покупка не выполнена: " + ex.Message, true); buy.IsEnabled = true; }
            }, true, true);
            buy.IsEnabled = avail > 0;
            buyPanel.Children.Add(qtyBox);
            buyPanel.Children.Add(buy);
            Grid.SetColumn(buyPanel, 1);
            grid.Children.Add(buyPanel);
            root.Children.Add(Ui.Card(grid, 16, "#1C1C20", "#303038", 10, new Thickness(0, 0, 0, 9)));
        }
        return Ui.Scroll(root);
    }



    private bool _changelogLoaded;
    private bool _changelogLoading;
    private string? _changelogError;
    private List<JsonObject> _changelogEntries = new();

    private async Task LoadChangelogAsync(bool force = true)
    {
        if (_changelogLoading) return;
        if (!force && _changelogLoaded) return;
        _changelogLoading = true;
        _changelogError = null;
        try
        {
            _changelogEntries = (await _api.ChangelogAsync(_roomId)).OfType<JsonObject>().ToList();
            _changelogLoaded = true;
        }
        catch (Exception ex)
        {
            _changelogError = ex.Message;
            _changelogLoaded = true;
        }
        finally { _changelogLoading = false; }
        if (!_closed && _tab == "changelog") RefreshActive();
    }

    private static string ChangeValue(JsonNode? node)
    {
        if (node == null) return "—";
        if (node is JsonValue v && v.TryGetValue<string>(out var s)) return s.Length == 0 ? "—" : s;
        return Jx.S(node, "—");
    }

    private UIElement BuildChangelog()
    {
        var root = Page("Игрок · история изменений", "Мой журнал", "Изменения вашего героя, покупки, заражение пустотой и общие события боя. Записи формирует сервер и хранит в таблице change_log.");
        var refresh = Ui.Btn(_changelogLoading ? "Загрузка…" : "Обновить журнал", async (_, _) => { _changelogLoaded = false; await LoadChangelogAsync(true); }, false, true);
        refresh.HorizontalAlignment = HorizontalAlignment.Left;
        refresh.IsEnabled = !_changelogLoading;
        refresh.Margin = new Thickness(0, -8, 0, 14);
        root.Children.Add(refresh);
        if (_changelogError != null)
        {
            root.Children.Add(Ui.Card(Ui.Txt("Не удалось загрузить журнал: " + _changelogError, 13, Ui.Red, false, true), 18, "#2A1D22", "#5A3340"));
            return Ui.Scroll(root);
        }
        if (!_changelogLoaded)
        {
            root.Children.Add(Ui.Txt("Загружаем журнал с сервера…", 13, Ui.Muted));
            return Ui.Scroll(root);
        }
        if (_changelogEntries.Count == 0)
        {
            root.Children.Add(Ui.Txt("В журнале пока нет записей.", 13, Ui.Muted));
            return Ui.Scroll(root);
        }
        foreach (var e in _changelogEntries)
        {
            var at = Jx.L(e["at"]);
            var when = at > 0 ? DateTimeOffset.FromUnixTimeMilliseconds(at).LocalDateTime.ToString("dd.MM.yyyy HH:mm") : "";
            var actor = Str(e["actorName"], "Система");
            var role = Str(e["actorRole"]) switch { "master" => "мастер", "player" => "игрок", _ => "" };
            var top = Ui.HStack(Ui.Txt(when, 11.3, Ui.Faint), Ui.Txt("   " + actor + (role.Length > 0 ? " · " + role : ""), 11.5, Ui.AccentSoft));
            var text = Ui.Txt(Str(e["text"], Str(e["action"])), 13.2, "#E2DFF0", false, true);
            text.LineHeight = 19;
            text.Margin = new Thickness(0, 7, 0, 0);
            var stack = new StackPanel();
            stack.Children.Add(top);
            var name = Str(e["entityName"]);
            if (name.Length > 0)
            {
                var nt = Ui.Txt(name, 12, Ui.Muted, true);
                nt.Margin = new Thickness(0, 5, 0, 0);
                stack.Children.Add(nt);
            }
            stack.Children.Add(text);
            foreach (var ch in Jx.Objects(e["changes"]))
            {
                var label = Str(ch["label"], Str(ch["field"], "поле"));
                var before = ChangeValue(ch["before"]);
                var after = ChangeValue(ch["after"]);
                var line = Ui.Txt("·  " + label + ":  " + before + "  →  " + after, 11.8, "#AAA3C4", false, true);
                line.Margin = new Thickness(0, 5, 0, 0);
                stack.Children.Add(line);
            }
            root.Children.Add(Ui.Card(stack, 15, "#1B1B20", "#2E2E36", 9, new Thickness(0, 0, 0, 8)));
        }
        return Ui.Scroll(root);
    }



    private string _diceFormula = "1d20";
    private string _diceKind = "check";
    private string _diceLabel = "";
    private JsonObject? _lastRoll;
    private Button? _rollButton;
    private TextBox? _formulaBox;

    private UIElement BuildDice()
    {
        var root = Page("Игрок · серверные броски", "Кубы", "Формулы считает сам сервер криптографическим генератором. Броски записываются в общий журнал комнаты и в базу данных.");
        var form = new StackPanel();
        form.Children.Add(Ui.Label("Формула броска", Ui.Muted, 9.5));
        _formulaBox = Ui.Input(_diceFormula, 240);
        _formulaBox.FontFamily = new FontFamily("Consolas");
        _formulaBox.FontSize = 16;
        _formulaBox.Margin = new Thickness(0, 6, 0, 0);
        _formulaBox.TextChanged += (_, _) => _diceFormula = _formulaBox.Text;
        form.Children.Add(_formulaBox);
        var quick = new WrapPanel { Margin = new Thickness(0, 8, 0, 0) };
        foreach (var q in new[] { "1d20", "1d100", "2d6+3", "2d10", "8d6" })
        {
            var formula = q;
            var b = Ui.Btn(formula, (_, _) => { _diceFormula = formula; if (_formulaBox != null) _formulaBox.Text = formula; }, false, true);
            b.Margin = new Thickness(0, 0, 5, 0);
            quick.Children.Add(b);
        }
        form.Children.Add(quick);
        var kinds = new (string Key, string Title)[] { ("check", "Проверка"), ("attack", "Атака"), ("damage", "Урон"), ("save", "Спасбросок"), ("initiative", "Инициатива"), ("heal", "Лечение"), ("other", "Другое") };
        var kindStack = new StackPanel { Margin = new Thickness(0, 13, 0, 0) };
        kindStack.Children.Add(Ui.Label("Тип броска", Ui.Muted, 9.5));
        var kindButtons = new WrapPanel { Margin = new Thickness(0, 6, 0, 0) };
        foreach (var k in kinds)
        {
            var key = k.Key;
            var kb = Ui.Btn(k.Title, (_, _) => { _diceKind = key; RefreshActive(); }, key == _diceKind, true);
            kb.Margin = new Thickness(0, 0, 6, 4);
            kindButtons.Children.Add(kb);
        }
        kindStack.Children.Add(kindButtons);
        form.Children.Add(kindStack);
        var settings = new WrapPanel { Margin = new Thickness(0, 10, 0, 0) };
        var labelStack = new StackPanel();
        labelStack.Children.Add(Ui.Label("Подпись (необязательно)", Ui.Muted, 9.5));
        var labelBox = Ui.Input(_diceLabel, 280);
        labelBox.Margin = new Thickness(0, 6, 0, 0);
        labelBox.TextChanged += (_, _) => _diceLabel = labelBox.Text;
        labelStack.Children.Add(labelBox);
        settings.Children.Add(labelStack);
        form.Children.Add(settings);
        _rollButton = Ui.Btn("Бросить кубы", async (_, _) => await RollDiceAsync(), true);
        _rollButton.HorizontalAlignment = HorizontalAlignment.Left;
        _rollButton.Margin = new Thickness(0, 16, 0, 0);
        form.Children.Add(_rollButton);
        root.Children.Add(Ui.Card(form, 22, "#1C1C20", "#303038"));

        if (_lastRoll != null)
        {
            var total = Jx.L(_lastRoll["total"]);
            var text = Str(_lastRoll["text"]);
            var formula = Str(_lastRoll["formula"]);
            var actor = Str(_lastRoll["actorName"]);
            var resultStack = new StackPanel();
            resultStack.Children.Add(Ui.Label("Последний бросок", Ui.Accent, 9.5));
            var big = Ui.HStack(Ui.Txt(total.ToString(), 34, Ui.AccentSoft, true), Ui.VStack(Ui.Txt(formula, 17, "#F2F0FA", true), Ui.Txt(text, 12.3, Ui.Muted, false, true)));
            ((FrameworkElement)big.Children[1]).Margin = new Thickness(16, 0, 0, 0);
            resultStack.Children.Add(big);
            root.Children.Add(Ui.Card(resultStack, 20, "#201E2D", "#4A416F", 12, new Thickness(0, 14, 0, 0)));
        }

        var log = Jx.Objects(_state["diceLog"]).Reverse().Take(50).ToList();
        var logCap = Ui.Label("Журнал бросков комнаты", Ui.Faint, 10);
        logCap.Margin = new Thickness(0, 24, 0, 9);
        root.Children.Add(logCap);
        if (log.Count == 0) root.Children.Add(Ui.Txt("Бросков пока нет — сделайте первый.", 12.5, Ui.Faint));
        foreach (var r in log)
        {
            var at = Jx.L(r["at"]);
            var when = at > 0 ? DateTimeOffset.FromUnixTimeMilliseconds(at).LocalDateTime.ToString("HH:mm:ss") : "";
            var row = new Grid();
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(64) });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            var time = Ui.Txt(when, 11.3, Ui.Faint);
            var mid = Ui.VStack(Ui.Txt(Str(r["actorName"], "—") + (Str(r["label"]).Length > 0 ? " · " + Str(r["label"]) : ""), 12.2, Ui.AccentSoft, true), Ui.Txt(Str(r["text"], Str(r["formula"])), 12.1, "#C4C1D1", false, true));
            ((FrameworkElement)mid.Children[1]).Margin = new Thickness(0, 3, 0, 0);
            var tot = Ui.Txt(Jx.L(r["total"]).ToString(), 18, Ui.Text, true);
            Grid.SetColumn(time, 0); Grid.SetColumn(mid, 1); Grid.SetColumn(tot, 2);
            row.Children.Add(time); row.Children.Add(mid); row.Children.Add(tot);
            root.Children.Add(Ui.Card(row, 13, "#1B1B20", "#2D2D35", 8, new Thickness(0, 0, 0, 7)));
        }
        return Ui.Scroll(root);
    }

    private async Task RollDiceAsync()
    {
        if (_rollButton == null) return;
        var formula = _diceFormula.Trim();
        if (formula.Length == 0) { Toast("Введите формулу броска, например 1d20+3.", true); return; }
        _rollButton.IsEnabled = false;
        _rollButton.Content = "Бросаем…";
        try
        {
            await FlushAsync();
            var res = await _api.RollDiceAsync(_roomId, formula, _diceKind, _diceLabel.Trim());
            if (res["roll"] is JsonObject roll) _lastRoll = (JsonObject)roll.DeepClone();
            if (res["diceLog"] is JsonArray log) _state["diceLog"] = log.DeepClone();

            try
            {
                var fresh = await _api.GetStateAsync(_roomId);
                var v = Jx.I(fresh["version"], _version);
                if (v >= _version && !_dirty)
                {
                    _version = v;
                    if (fresh["state"] is JsonObject freshState) _state = (JsonObject)freshState.DeepClone();
                }
            }
            catch { _version++; }
            RefreshActive();
        }
        catch (ApiException ex) { Toast(ex.Message, true); }
        catch (Exception ex) { Toast("Не удалось бросить кубы: " + ex.Message, true); }
        finally
        {
            if (_rollButton != null) { _rollButton.IsEnabled = true; _rollButton.Content = "Бросить кубы"; }
        }
    }
}
