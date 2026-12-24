using System.Text.Json.Nodes;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using DndDesktop.Services;

namespace DndDesktop.Views;

public sealed partial class PlayerShell
{
    private UIElement BuildCombat()
    {
        var combat = Combat;
        var started = Jx.B(combat["started"], false);
        var over = Str(combat["over"]);
        var round = Jx.I(combat["round"], 1);
        var order = Jx.A(combat["order"]).Select(n => Jx.S(n)).ToList();
        var tokens = Jx.Objects(combat["tokens"]).ToList();
        var cur = CurrentCombatToken();
        var me = tokens.FirstOrDefault(t => Jx.S(t["ref"]) == "char:" + _charId);
        var isMyTurn = started && string.IsNullOrEmpty(over) && cur != null && me != null && Jx.S(cur["id"]) == Jx.S(me["id"]);
        var sceneName = Str(combat["name"], Str(combat["id"], "Сцена"));

        var root = Page("Игрок · бой", sceneName, "Тактическая карта и очередь инициативы активной сцены. Данные боя загружаются с сервера; в свой ход можно перемещать собственную фишку и завершать ход — изменения сохраняются в БД.");
        var status = new Grid { Margin = new Thickness(0, -6, 0, 16) };
        status.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        status.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var statusLeft = Ui.HStack(
            Ui.Badge(started ? (string.IsNullOrEmpty(over) ? "БОЙ ИДЁТ · РАУНД " + round : "БОЙ ОКОНЧЕН") : "ПОДГОТОВКА К БОЮ", started ? "#F2D98B" : "#C5C2D4", "#2B271C", "#5A4E33"),
            Ui.Txt(!started ? "Бой ещё не начат мастером." : over.Length > 0 ? "Итог: " + over : "Сейчас ходит: " + Str(cur?["name"], "—") + (isMyTurn ? " — это ваш ход!" : ""), 13, isMyTurn ? "#D8D1FF" : "#C2BFD0", isMyTurn));
        ((FrameworkElement)statusLeft.Children[1]).Margin = new Thickness(11, 0, 0, 0);
        status.Children.Add(statusLeft);
        var initHint = Ui.Txt("Инициатива: " + (order.Count == 0 ? "—" : string.Join(" → ", order.Select(id => tokens.FirstOrDefault(t => Jx.S(t["id"]) == id)).Where(t => t != null).Select(t => Str(t!["name"], "—") + " (" + Jx.I(t!["init"]) + ")"))), 11.5, Ui.Faint, false, true);
        initHint.MaxWidth = 560;
        initHint.TextAlignment = TextAlignment.Right;
        Grid.SetColumn(initHint, 1);
        status.Children.Add(initHint);
        root.Children.Add(status);

        if (tokens.Count == 0)
        {
            root.Children.Add(Ui.Card(Ui.Txt("В активной сцене пока нет участников. Мастер готовит поле боя.", 13, Ui.Muted), 20));
            return Ui.Scroll(root);
        }

        var layout = new Grid();
        layout.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(318) });
        layout.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(16) });
        layout.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        var left = new StackPanel();
        left.Children.Add(BuildTurnPanel(combat, tokens, cur, me, started, over, isMyTurn, round, order));
        left.Children.Add(BuildBattleActions());
        left.Children.Add(BuildTurnOrder(tokens, order, cur));
        Grid.SetColumn(left, 0);
        layout.Children.Add(left);
        var map = BuildBattleMap(combat, tokens, me, started, over, isMyTurn);
        Grid.SetColumn(map, 2);
        layout.Children.Add(map);
        root.Children.Add(layout);
        root.Children.Add(BuildBattleLog(combat));
        return Ui.Scroll(root);
    }

    private UIElement BuildTurnPanel(JsonObject combat, List<JsonObject> tokens, JsonObject? cur, JsonObject? me,
        bool started, string over, bool isMyTurn, int round, List<string> order)
    {
        var stack = new StackPanel();
        stack.Children.Add(Ui.Label("Ваш ход", Ui.Accent, 9.5));
        if (me == null)
        {
            var no = Ui.Txt("Ваша фишка не участвует в этой сцене.", 12.5, Ui.Muted, false, true);
            no.Margin = new Thickness(0, 7, 0, 0);
            stack.Children.Add(no);
            return Ui.Card(stack, 16, "#1D1D23", "#30303A", 10, new Thickness(0, 0, 0, 12));
        }
        var name = Str(me["name"], Str(OwnChar["name"], "Герой"));
        var hp = Jx.I(me["hp"]);
        var max = Math.Max(1, Jx.I(me["hpMax"], 1));
        var pct = Math.Clamp(hp * 100.0 / max, 0, 100);
        var title = Ui.HStack(Avatar(name, 38), Ui.VStack(Ui.Txt(name, 16, "#F4F1FC", true, false, "Georgia"), Ui.Txt("КД " + Jx.I(me["ac"], 10) + " · иниц. " + Jx.I(me["init"], 0) + " · скорость " + Jx.I(me["speed"], 30) + " фт", 11.3, Ui.Muted)));
        ((FrameworkElement)title.Children[1]).Margin = new Thickness(10, 0, 0, 0);
        stack.Children.Add(title);
        var hpText = Ui.Txt("Хиты: " + hp + " / " + max, 12.5, Jx.I(me["hp"]) > 0 ? "#E9E7F2" : Ui.Red, true);
        hpText.Margin = new Thickness(0, 12, 0, 0);
        stack.Children.Add(hpText);
        var bar = Ui.Progress(pct, HpColor(pct), 7);
        bar.Margin = new Thickness(0, 7, 0, 0);
        stack.Children.Add(bar);
        var speed = Math.Max(0, Jx.I(me["speed"], 30));
        var used = Math.Max(0, Jx.I(me["moveUsed"]));
        var remain = Math.Max(0, speed - used);
        var moveText = Ui.Txt("Передвижение: осталось " + remain + " из " + speed + " фт", 12, remain > 0 ? Ui.AccentSoft : Ui.Muted);
        moveText.Margin = new Thickness(0, 10, 0, 0);
        stack.Children.Add(moveText);
        var mb = Ui.Progress(speed == 0 ? 0 : used * 100.0 / speed, Ui.Blue, 5);
        mb.Margin = new Thickness(0, 6, 0, 0);
        stack.Children.Add(mb);
        if (!started)
        {
            var hint = Ui.Txt("Сцена в подготовке. Действия станут доступны после начала боя.", 11.5, Ui.Faint, false, true);
            hint.Margin = new Thickness(0, 8, 0, 0);
            stack.Children.Add(hint);
        }
        else if (over.Length > 0)
        {
            var hint = Ui.Txt("Бой завершён мастером.", 11.5, Ui.Faint, false, true);
            hint.Margin = new Thickness(0, 8, 0, 0);
            stack.Children.Add(hint);
        }
        else if (isMyTurn)
        {
            var end = Ui.Btn("Завершить ход", async (_, _) => await EndTurnAsync(), true);
            end.HorizontalAlignment = HorizontalAlignment.Stretch;
            end.Margin = new Thickness(0, 14, 0, 0);
            stack.Children.Add(end);
            var hint = Ui.Txt("Зелёные клетки доступны для перемещения. Клик по клетке переместит вашу фишку; стоимость — 5 фт за каждую клетку по большей оси.", 11.3, Ui.Faint, false, true);
            hint.LineHeight = 17;
            hint.Margin = new Thickness(0, 9, 0, 0);
            stack.Children.Add(hint);
        }
        else if (cur != null)
        {
            var hint = Ui.Txt("Сейчас ходит " + Str(cur["name"], "другой участник") + ". Перемещение и завершение хода доступны только в свой ход.", 11.5, Ui.Faint, false, true);
            hint.LineHeight = 17;
            hint.Margin = new Thickness(0, 9, 0, 0);
            stack.Children.Add(hint);
        }
        return Ui.Card(stack, 16, "#1D1D23", isMyTurn ? "#514A77" : "#30303A", 10, new Thickness(0, 0, 0, 12));
    }

    private UIElement BuildBattleActions()
    {
        var c = OwnChar;
        var stack = new StackPanel();
        stack.Children.Add(Ui.Label("Ваши атаки · броски кубов", Ui.Accent, 9.5));
        var attacks = Jx.Objects(c["attacks"]).ToList();
        if (attacks.Count == 0)
        {
            var none = Ui.Txt("В листе нет атак.", 12, Ui.Faint);
            none.Margin = new Thickness(0, 7, 0, 0);
            stack.Children.Add(none);
        }
        foreach (var atk in attacks)
        {
            var name = Str(atk["name"], "Атака");
            var bonus = Str(atk["bonus"]);
            var dmg = Str(atk["dmg"]);
            var dtype = Str(atk["dmgType"]);
            var title = Ui.Txt(name, 12.5, "#E7E3F3", true);
            title.Margin = new Thickness(0, 9, 0, 0);
            stack.Children.Add(title);
            var detail = Str(atk["bonus"]) + " · " + dmg + (dtype.Length > 0 ? " · " + dtype : "");
            var info = Ui.Txt(detail, 11.2, Ui.Muted, false, true);
            info.Margin = new Thickness(0, 3, 0, 0);
            stack.Children.Add(info);
            var buttons = new WrapPanel { Margin = new Thickness(0, 6, 0, 0) };
            if (bonus.Length > 0)
            {
                var exhLevel = Math.Clamp(Jx.I(OwnChar["exh"]), 0, 6);
                var attackFormula = FormulaWithBonus(bonus, -2 * exhLevel);
                var ab = Ui.Btn("d20 атака", async (_, _) => await RollCombatDiceAsync(attackFormula, "attack", name + ": атака"), false, true);
                ab.Margin = new Thickness(0, 0, 6, 0);
                ab.ToolTip = "Серверный бросок " + attackFormula + (exhLevel > 0 ? " (бонус из листа, штраф истощения −" + (exhLevel * 2) + ")" : " (модификатор из листа)");
                buttons.Children.Add(ab);
            }
            if (dmg.Length > 0)
            {
                var db = Ui.Btn("урон " + dmg, async (_, _) => await RollCombatDiceAsync(dmg, "damage", name + ": урон"), false, true);
                db.ToolTip = "Серверный бросок урона " + dmg + ". Урон не применяется к цели автоматически.";
                buttons.Children.Add(db);
            }
            stack.Children.Add(buttons);
        }
        var note = Ui.Txt("Кнопки делают настоящие серверные броски и пишут их в журнал. Применение урона к чужим фишкам в этой версии не автоматизировано — результат мастер/стол учитывает вручную.", 11, Ui.Faint, false, true);
        note.LineHeight = 16.5;
        note.Margin = new Thickness(0, 11, 0, 0);
        stack.Children.Add(note);
        return Ui.Card(stack, 16, "#1D1D23", "#30303A", 10, new Thickness(0, 0, 0, 12));
    }

    private static string FormulaWithBonus(string bonus, int penalty = 0)
    {
        var b = bonus.Trim().Replace("−", "-");
        if (b.Length == 0) return "1d20" + (penalty != 0 ? Jx.Signed(penalty) : "");
        if (int.TryParse(b, out var n)) return "1d20" + Jx.Signed(n + penalty);
        if (b.StartsWith("1d20", StringComparison.OrdinalIgnoreCase)) return b + (penalty != 0 ? Jx.Signed(penalty) : "");
        return "1d20+" + b + (penalty != 0 ? Jx.Signed(penalty) : "");
    }

    private UIElement BuildTurnOrder(List<JsonObject> tokens, List<string> order, JsonObject? cur)
    {
        var stack = new StackPanel();
        stack.Children.Add(Ui.Label("Очерёдность инициативы", Ui.Accent, 9.5));
        var curId = Jx.S(cur?["id"]);
        foreach (var id in order)
        {
            var t = tokens.FirstOrDefault(x => Jx.S(x["id"]) == id);
            if (t == null) continue;
            var active = id == curId;
            var dead = Jx.I(t["hp"]) <= 0;
            var party = Str(t["side"], "party") == "party";
            var row = new Grid { Margin = new Thickness(0, 8, 0, 0) };
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            var left = Ui.VStack(Ui.Txt((active ? "▶ " : "") + Str(t["name"], "Участник"), 12.5, active ? "#EFEAFF" : dead ? "#777584" : party ? "#CDEBDD" : "#F4CDD5", active), Ui.Txt((party ? "отряд" : "противник") + " · иниц. " + Jx.I(t["init"]), 10.5, Ui.Faint));
            row.Children.Add(left);
            var hpBadge = Ui.Badge(Jx.I(t["hp"]) + " / " + Jx.I(t["hpMax"]), dead ? "#9C99A9" : party ? "#9FE4C1" : "#FFB3BE", "#1B1B20", "#32323B");
            Grid.SetColumn(hpBadge, 1);
            row.Children.Add(hpBadge);
            stack.Children.Add(row);
        }
        return Ui.Card(stack, 16, "#1D1D23", "#30303A", 10, new Thickness(0, 0, 0, 12));
    }

    private static char CellAt(JsonObject combat, int x, int y)
    {
        var map = Jx.O(combat["map"]);
        var grid = Jx.A(map["grid"]);
        if (y < 0 || y >= grid.Count) return '#';
        var row = Jx.S(grid[y]);
        return x >= 0 && x < row.Length ? row[x] : '#';
    }

    private static bool CellBlocked(char c) => c is '#' or 'p' or '~';

    private static (int X, int Y)? TokenAt(List<JsonObject> tokens, int x, int y)
    {
        foreach (var t in tokens)
        {
            if (Jx.I(t["hp"]) > 0 && Jx.I(t["x"], -1) == x && Jx.I(t["y"], -1) == y) return (x, y);
        }
        return null;
    }

    private static double TerrainPct(char c) => c switch { '#' => 100, '~' => 30, _ => 0 };

    private UIElement BuildBattleMap(JsonObject combat, List<JsonObject> tokens, JsonObject? me, bool started, string over, bool isMyTurn)
    {
        var map = Jx.O(combat["map"]);
        var cols = Math.Clamp(Jx.I(map["cols"], 15), 8, 26);
        var rows = Math.Clamp(Jx.I(map["rows"], 9), 6, 18);
        var cell = Math.Min(38.0, Math.Floor(760.0 / cols));
        var grid = new Grid { Width = cols * cell, Height = rows * cell, HorizontalAlignment = HorizontalAlignment.Left, Background = Ui.Br("#0F0F13") };
        for (int x = 0; x < cols; x++) grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(cell) });
        for (int y = 0; y < rows; y++) grid.RowDefinitions.Add(new RowDefinition { Height = new GridLength(cell) });

        var myX = me != null ? Jx.I(me["x"], -1) : -1;
        var myY = me != null ? Jx.I(me["y"], -1) : -1;
        var canMove = isMyTurn && me != null && Jx.I(me["hp"]) > 0;
        var remaining = canMove ? Math.Max(0, Jx.I(me!["speed"], 30) - Jx.I(me["moveUsed"])) : 0;
        var maxSteps = remaining / 5;

        for (int y = 0; y < rows; y++)
        {
            for (int x = 0; x < cols; x++)
            {
                var terrain = CellAt(combat, x, y);
                var occupied = tokens.Any(t => Jx.I(t["hp"]) > 0 && Jx.I(t["x"], -1) == x && Jx.I(t["y"], -1) == y);
                var reachable = canMove && x != myX && y != myY && !occupied && !CellBlocked(terrain) &&
                                Math.Max(Math.Abs(x - myX), Math.Abs(y - myY)) <= maxSteps;
                string bg = terrain switch
                {
                    '#' => "#111116",
                    '~' => "#1C3449",
                    'p' => "#3A334B",
                    'r' => "#352C22",
                    'a' => "#342646",
                    _ => reachable ? "#233D35" : "#212129"
                };
                string border = reachable ? "#4F9A80" : terrain == '#' ? "#1B1B23" : "#30303A";
                var cellBorder = new Border
                {
                    Background = Ui.Br(bg), BorderBrush = Ui.Br(border), BorderThickness = new Thickness(reachable ? 1.2 : 0.6),
                    Cursor = reachable ? Cursors.Hand : Cursors.Arrow
                };
                if (terrain is 'p' or '~' or 'r' or 'a')
                {
                    var glyph = terrain switch { 'p' => "▣", '~' => "≈", 'r' => "✦", 'a' => "◆", _ => "" };
                    var tb = new TextBlock { Text = glyph, FontSize = cell * 0.48, Foreground = Ui.Br(terrain == '~' ? "#4B7AA0" : terrain == 'a' ? "#A077D9" : terrain == 'r' ? "#B39465" : "#675A82"), HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center, IsHitTestVisible = false };
                    cellBorder.Child = tb;
                }
                if (reachable)
                {
                    var tx = x; var ty = y;
                    cellBorder.ToolTip = "Перейти в клетку (" + x + ", " + y + ") · " + Math.Max(Math.Abs(x - myX), Math.Abs(y - myY)) * 5 + " фт";
                    cellBorder.MouseLeftButtonDown += async (_, e) => { e.Handled = true; await TryMoveTokenAsync(tx, ty); };
                }
                Grid.SetColumn(cellBorder, x);
                Grid.SetRow(cellBorder, y);
                grid.Children.Add(cellBorder);
            }
        }


        foreach (var t in tokens)
        {
            var tx = Jx.I(t["x"], -1);
            var ty = Jx.I(t["y"], -1);
            if (tx < 0 || ty < 0 || tx >= cols || ty >= rows) continue;
            var name = Str(t["name"], "?");
            var party = Str(t["side"], "party") == "party";
            var dead = Jx.I(t["hp"]) <= 0;
            var active = started && string.IsNullOrEmpty(over) && Jx.S(CurrentCombatToken()?["id"]) == Jx.S(t["id"]);
            var diameter = cell * 0.74;
            var bg = dead ? "#33333C" : party ? "#225E4C" : "#6B2838";
            var fg = dead ? "#8E8B9B" : party ? "#D5F7E7" : "#FFE0E5";
            var ring = active ? "#F2D98B" : party ? "#72D5AF" : "#F08FA0";
            var initials = name.Length >= 2 ? name[..2].ToUpperInvariant() : name.ToUpperInvariant();
            var token = new Border
            {
                Width = diameter, Height = diameter, CornerRadius = new CornerRadius(diameter / 2),
                Background = Ui.Br(bg), BorderBrush = Ui.Br(ring), BorderThickness = new Thickness(active ? 2.2 : 1.3),
                HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center,
                IsHitTestVisible = false,
                Child = new TextBlock { Text = initials, Foreground = Ui.Br(fg), FontSize = Math.Max(9, cell * 0.29), FontWeight = FontWeights.Bold, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center }
            };
            var tip = new ToolTip { Content = name + "\nХиты: " + Jx.I(t["hp"]) + " / " + Jx.I(t["hpMax"]) + " · КД " + Jx.I(t["ac"], 10) + " · иниц. " + Jx.I(t["init"]) + (dead ? " · повержен" : "") };
            token.ToolTip = tip;

            var under = grid.Children.Cast<UIElement>().OfType<Border>().FirstOrDefault(b => Grid.GetColumn(b) == tx && Grid.GetRow(b) == ty);
            if (under != null) under.ToolTip = tip.Content;
            Panel.SetZIndex(token, 10);
            Grid.SetColumn(token, tx);
            Grid.SetRow(token, ty);
            grid.Children.Add(token);
        }

        var legend = new WrapPanel { Margin = new Thickness(0, 10, 0, 0) };
        void Chip(string color, string text)
        {
            var dot = new Border { Width = 9, Height = 9, CornerRadius = new CornerRadius(5), Background = Ui.Br(color), VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(0, 0, 5, 0) };
            var item = Ui.HStack(dot, Ui.Txt(text, 11, Ui.Faint));
            item.Margin = new Thickness(0, 0, 14, 4);
            legend.Children.Add(item);
        }
        Chip("#72D5AF", "отряд");
        Chip("#F08FA0", "противник");
        Chip("#F2D98B", "текущий ход");
        Chip("#233D35", "доступно перемещение");
        Chip("#675A82", "колонна / препятствие");
        var outer = new StackPanel();
        outer.Children.Add(Ui.Card(grid, 10, "#141418", "#2B2B34", 10));
        outer.Children.Add(legend);
        return outer;
    }

    private async Task TryMoveTokenAsync(int x, int y)
    {
        if (_saving) return;
        var combat = Combat;
        if (!Jx.B(combat["started"], false) || combat["over"] != null) return;
        var tokens = Jx.Objects(combat["tokens"]).ToList();
        var cur = CurrentCombatToken();
        var me = tokens.FirstOrDefault(t => Jx.S(t["ref"]) == "char:" + _charId);
        if (cur == null || me == null || Jx.S(cur["id"]) != Jx.S(me["id"])) { Toast("Сейчас не ваш ход.", true); return; }
        var ox = Jx.I(me["x"]); var oy = Jx.I(me["y"]);
        var cost = Math.Max(Math.Abs(x - ox), Math.Abs(y - oy)) * 5;
        if (cost <= 0) return;
        var used = Jx.I(me["moveUsed"]);
        var speed = Jx.I(me["speed"], 30);
        if (cost > speed - used) { Toast("Недостаточно скорости для такого перемещения.", true); return; }
        if (CellBlocked(CellAt(combat, x, y))) { Toast("Клетка занята препятствием.", true); return; }
        if (tokens.Any(t => Jx.S(t["id"]) != Jx.S(me["id"]) && Jx.I(t["hp"]) > 0 && Jx.I(t["x"], -1) == x && Jx.I(t["y"], -1) == y)) { Toast("Клетка занята другой фишкой.", true); return; }
        me["x"] = x; me["y"] = y; me["moveUsed"] = used + cost;
        AppendCombatLog(combat, Str(me["name"], "Герой") + " перемещается на " + cost + " фт", "lg-move");
        MarkDirty();
        await FlushAsync();
        RefreshActive();
        Toast("Перемещение на " + cost + " фт сохранено в БД.");
    }

    private async Task EndTurnAsync()
    {
        if (_saving) return;
        var combat = Combat;
        if (!Jx.B(combat["started"], false)) { Toast("Бой ещё не начат.", true); return; }
        if (combat["over"] != null) { Toast("Бой уже окончен.", true); return; }
        var order = Jx.A(combat["order"]).Select(n => Jx.S(n)).ToList();
        if (order.Count == 0) { Toast("В сцене нет участников.", true); return; }
        var tokens = Jx.Objects(combat["tokens"]).ToList();
        var cur = CurrentCombatToken();
        var me = tokens.FirstOrDefault(t => Jx.S(t["ref"]) == "char:" + _charId);
        if (cur == null || me == null || Jx.S(cur["id"]) != Jx.S(me["id"])) { Toast("Завершить ход можно только в свой ход.", true); return; }
        var idx = Math.Clamp(Jx.I(combat["turnIndex"]), 0, order.Count - 1);
        var round = Math.Max(1, Jx.I(combat["round"], 1));
        JsonObject? next = null;
        for (int k = 0; k < order.Count; k++)
        {
            idx = (idx + 1) % order.Count;
            if (idx == 0) round++;
            var candidate = tokens.FirstOrDefault(t => Jx.S(t["id"]) == order[idx]);
            if (candidate != null && Jx.I(candidate["hp"]) > 0)
            {
                candidate["act"] = new JsonObject { ["a"] = false, ["b"] = false, ["r"] = false };
                candidate["moveUsed"] = 0;
                next = candidate;
                break;
            }
        }
        if (next == null) { Toast("Нет живых участников для передачи хода.", true); return; }
        combat["turnIndex"] = idx;
        combat["round"] = round;
        AppendCombatLog(combat, "Ход: " + Str(next["name"], "участник"), "lg-turn");
        MarkDirty();
        await FlushAsync();
        RefreshActive();
        Toast("Ход передан: " + Str(next["name"], "следующий участник") + ". Раунд " + round + ".");
    }

    private static void AppendCombatLog(JsonObject combat, string text, string css)
    {
        if (combat["log"] is not JsonArray log) { log = new JsonArray(); combat["log"] = log; }
        log.Add(new JsonObject { ["t"] = text, ["c"] = css });
        while (log.Count > 250) log.RemoveAt(0);
    }

    private UIElement BuildBattleLog(JsonObject combat)
    {
        var log = Jx.A(combat["log"]).OfType<JsonObject>().Reverse().Take(14).ToList();
        var stack = new StackPanel();
        stack.Children.Add(Ui.Label("Журнал боя", Ui.Accent, 9.5));
        if (log.Count == 0)
        {
            var none = Ui.Txt("Событий боя пока нет.", 12, Ui.Faint);
            none.Margin = new Thickness(0, 8, 0, 0);
            stack.Children.Add(none);
        }
        foreach (var l in log)
        {
            var css = Str(l["c"]);
            var color = css switch { "lg-dmg" => Ui.Red, "lg-heal" => Ui.Green, "lg-turn" => Ui.Gold, "lg-move" => Ui.AccentSoft, _ => "#B9B6C8" };
            var text = Ui.Txt(Str(l["t"]), 12, color, false, true);
            text.Margin = new Thickness(0, 7, 0, 0);
            stack.Children.Add(text);
        }
        var card = Ui.Card(stack, 16, "#1B1B20", "#2E2E36", 10, new Thickness(0, 16, 0, 0));
        return card;
    }

    private async Task RollCombatDiceAsync(string formula, string kind, string label)
    {
        try
        {
            await FlushAsync();
            var res = await _api.RollDiceAsync(_roomId, formula, kind, label);
            var roll = res["roll"] as JsonObject;
            if (roll != null) _lastRoll = (JsonObject)roll.DeepClone();
            if (res["diceLog"] is JsonArray log) _state["diceLog"] = log.DeepClone();
            try
            {
                var fresh = await _api.GetStateAsync(_roomId);
                if (!_dirty)
                {
                    _version = Jx.I(fresh["version"], _version);

                    if (fresh["state"] is JsonObject fs && fs["diceLog"] != null) _state["diceLog"] = fs["diceLog"]?.DeepClone();
                }
                else _version++;
            }
            catch { _version++; }
            if (roll != null) Toast(label + ": " + Str(roll["text"], Str(roll["formula"])) + " = " + Jx.L(roll["total"]) + ". Записано в журнал.");
        }
        catch (ApiException ex) { Toast(ex.Message, true); }
        catch (Exception ex) { Toast("Бросок не выполнен: " + ex.Message, true); }
    }
}
