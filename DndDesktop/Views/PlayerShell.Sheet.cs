using System.Text.Json.Nodes;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Shapes;
using DndDesktop.Services;

namespace DndDesktop.Views;

public sealed partial class PlayerShell
{
    private static readonly (string Key, string Short, string Title)[] AbilityDefs =
    {
        ("str", "СИЛ", "Сила"), ("dex", "ЛОВ", "Ловкость"), ("con", "ТЕЛ", "Телосложение"),
        ("int", "ИНТ", "Интеллект"), ("wis", "МДР", "Мудрость"), ("cha", "ХАР", "Харизма")
    };

    private static readonly (string Key, string Ability, string Title)[] SkillDefs =
    {
        ("Атлетика", "str", "Атлетика"),
        ("Акробатика", "dex", "Акробатика"),
        ("Ловкость рук", "dex", "Ловкость рук"),
        ("Скрытность", "dex", "Скрытность"),
        ("Анализ", "int", "Анализ"),
        ("История", "int", "История"),
        ("Магия", "int", "Магия"),
        ("Природа", "int", "Природа"),
        ("Религия", "int", "Религия"),
        ("Восприятие", "wis", "Восприятие"),
        ("Выживание", "wis", "Выживание"),
        ("Медицина", "wis", "Медицина"),
        ("Проницательность", "wis", "Проницательность"),
        ("Уход за животными", "wis", "Уход за животными"),
        ("Выступление", "cha", "Выступление"),
        ("Запугивание", "cha", "Запугивание"),
        ("Обман", "cha", "Обман"),
        ("Убеждение", "cha", "Убеждение")
    };

    private static HashSet<string> StringSet(JsonNode? arr) =>
        new(Jx.A(arr).Select(n => Jx.S(n)).Where(s => s.Length > 0), StringComparer.OrdinalIgnoreCase);

    private static JsonArray StringsNode(IEnumerable<string> values) => Jx.StringsToArray(values);

    private UIElement Section(string title, string? hint, UIElement body)
    {
        var stack = new StackPanel();
        var head = new Grid();
        head.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        head.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        var titleBlock = Ui.Txt(title, 18, "#F4F1FC", false, false, "Georgia");
        head.Children.Add(titleBlock);
        if (!string.IsNullOrEmpty(hint))
        {
            var h = Ui.Label(hint!, Ui.Faint, 10);
            h.HorizontalAlignment = HorizontalAlignment.Right;
            Grid.SetColumn(h, 1);
            head.Children.Add(h);
        }
        stack.Children.Add(head);
        var line = new Border { Height = 1, Background = Ui.Br("#2C2C34"), Margin = new Thickness(0, 8, 0, 12) };
        stack.Children.Add(line);
        stack.Children.Add(body);
        return new Border { Child = stack, Background = Ui.Br("#1A1A1B"), BorderBrush = Ui.Br("#38383D"), BorderThickness = new Thickness(1), CornerRadius = new CornerRadius(2), Padding = new Thickness(16, 13, 16, 16), Margin = new Thickness(0, 0, 0, 12) };
    }

    private static Border Tile(string label, UIElement value, string? hint = null, double width = 136, string valueColor = Ui.Text)
    {
        var stack = new StackPanel { HorizontalAlignment = HorizontalAlignment.Center };
        stack.Children.Add(Ui.Label(label, Ui.Muted, 9.5));
        if (value is FrameworkElement fe) fe.Margin = new Thickness(0, 5, 0, 0);
        stack.Children.Add(value);
        if (!string.IsNullOrEmpty(hint))
        {
            var h = Ui.Txt(hint!, 10.5, Ui.Faint);
            h.HorizontalAlignment = HorizontalAlignment.Center;
            h.Margin = new Thickness(0, 4, 0, 0);
            stack.Children.Add(h);
        }
        return new Border { Child = stack, Width = width, Background = Ui.Br("#1E1E23"), BorderBrush = Ui.Br("#303038"), BorderThickness = new Thickness(1), CornerRadius = new CornerRadius(8), Padding = new Thickness(8, 10, 8, 10), Margin = new Thickness(0, 0, 8, 8) };
    }

    private UIElement BuildSheet()
    {
        var c = OwnChar;
        var root = new StackPanel { Margin = new Thickness(26, 22, 26, 40), MaxWidth = 1320, HorizontalAlignment = HorizontalAlignment.Center };
        var headingRow = new Grid { Margin = new Thickness(0, 0, 0, 4) };
        headingRow.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        headingRow.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        headingRow.Children.Add(Ui.Label("Игрок · " + Str(RoomInfo["name"], "комната"), Ui.Accent, 10.5));
        var allowed = Ui.Badge(CanEditSheet ? "Мастер разрешил редактирование листа" : "Лист заблокирован мастером · доступны заметки и инвентарь",
            CanEditSheet ? "#C6F3D5" : "#F0D695", CanEditSheet ? "#182A22" : "#2D281C", CanEditSheet ? "#2F624B" : "#615234");
        allowed.HorizontalAlignment = HorizontalAlignment.Right;
        allowed.VerticalAlignment = VerticalAlignment.Center;
        Grid.SetColumn(allowed, 1);
        headingRow.Children.Add(allowed);
        root.Children.Add(headingRow);
        var headingTitle = Ui.OrnamentHeading("Лист персонажа", 31);
        headingTitle.Margin = new Thickness(0, 12, 0, 0);
        root.Children.Add(headingTitle);

        var subtitle = Ui.Txt("Изменения автоматически отправляются на сервер и сохраняются в SQLite. Уровень, опыт, бонус владения и монеты меняются мастером или через покупки в лавке.", 12.3, "#9D9BA9", false, true);
        subtitle.LineHeight = 18;
        subtitle.Margin = new Thickness(0, 13, 0, 14);
        root.Children.Add(subtitle);

        var combat = Combat;
        if (Jx.B(combat["started"], false))
        {
            var round = Jx.I(combat["round"], 1);
            var cur = CurrentCombatToken();
            var curName = cur != null ? Jx.S(cur["name"], "—") : "—";
            var isMe = cur != null && Jx.S(cur["ref"]) == "char:" + _charId;
            var bannerText = Ui.Txt("Бой · раунд " + round + " · ход: " + curName + (isMe ? " — это вы!" : ""), 12.5, "#EDE8FF", true);
            var go = Ui.Btn("Перейти в бой", async (_, _) => await SwitchTabAsync("combat"), true, true);
            var banner = new DockPanel { LastChildFill = true };
            DockPanel.SetDock(go, Dock.Right);
            banner.Children.Add(go);
            var left = Ui.HStack(Ui.Badge("АКТИВНЫЙ БОЙ", "#D8D2FA", "#29243B", "#443D63"), bannerText);
            ((FrameworkElement)left.Children[1]).Margin = new Thickness(10, 0, 0, 0);
            banner.Children.Add(left);
            root.Children.Add(new Border { Child = banner, Background = Ui.Br("#211E30"), BorderBrush = Ui.Br("#4A416F"), BorderThickness = new Thickness(1), CornerRadius = new CornerRadius(8), Padding = new Thickness(14, 9, 14, 9), Margin = new Thickness(0, 0, 0, 14) });
        }

        root.Children.Add(BuildOrnateTop(c));

        var sheetRule = Ui.OrnamentHeading("Dungeon Master Short", 23);
        sheetRule.Margin = new Thickness(120, 0, 120, 14);
        root.Children.Add(sheetRule);
        root.Children.Add(BuildAbilitiesAndSaves(c));
        root.Children.Add(BuildSkills(c));
        root.Children.Add(BuildAttacks(c));
        root.Children.Add(BuildSpells(c));
        root.Children.Add(BuildInventory(c));
        root.Children.Add(BuildNotes(c));
        root.Children.Add(BuildVoid(c));
        return Ui.Scroll(root);
    }

    private TextBox OrnateNumber(JsonObject obj, string key, bool editable, int min = int.MinValue, int max = int.MaxValue, double width = 70, double fontSize = 22)
    {
        var box = EditNumber(obj, key, !editable, width, min, max);
        box.Background = Brushes.Transparent;
        box.BorderThickness = new Thickness(0);
        box.Padding = new Thickness(0);
        box.TextAlignment = TextAlignment.Center;
        box.FontSize = fontSize;
        box.FontWeight = FontWeights.SemiBold;
        box.Foreground = Ui.Br("#F3F1FA");
        return box;
    }

    private Border BuildDeathSaves(JsonObject c, bool editable)
    {
        if (c["deathS"] is not JsonObject ds)
        {
            ds = new JsonObject { ["s"] = 0, ["f"] = 0 };
            c["deathS"] = ds;
        }
        ds["s"] = Math.Clamp(Jx.I(ds["s"]), 0, 3);
        ds["f"] = Math.Clamp(Jx.I(ds["f"]), 0, 3);
        var success = new List<ToggleButton>();
        var failure = new List<ToggleButton>();
        var stack = new StackPanel();
        var title = Ui.Label("Спасброски от смерти", "#EDEDEF", 8);
        title.HorizontalAlignment = HorizontalAlignment.Center;
        stack.Children.Add(title);
        bool syncing = false;
        void RefreshDiamonds()
        {
            var s = Jx.I(ds["s"]);
            var f = Jx.I(ds["f"]);
            syncing = true;
            for (int j = 0; j < 3; j++)
            {
                success[j].IsChecked = j < s;
                failure[j].IsChecked = j < f;
            }
            syncing = false;
        }
        void ToggleSave(string key, int index, bool isChecked)
        {
            if (!editable || syncing) return;
            var current = Jx.I(ds[key]);
            var next = isChecked ? index + 1 : (current == index + 1 ? index : index + 1);
            ds[key] = Math.Clamp(next, 0, 3);
            RefreshDiamonds();
            MarkDirty();
        }
        StackPanel MakeRow(string caption, string styleKey, List<ToggleButton> list, string key, string automationPrefix)
        {
            var row = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Center, Margin = new Thickness(0, 5, 0, 0) };
            for (int i = 0; i < 3; i++)
            {
                var idx = i;
                var kind = key;
                var diamond = new ToggleButton
                {
                    Style = (Style)Application.Current.FindResource(styleKey),
                    IsEnabled = editable,
                    ToolTip = caption + ": " + (i + 1),
                    Margin = new Thickness(0, 0, 2, 0)
                };
                System.Windows.Automation.AutomationProperties.SetName(diamond, automationPrefix + " " + (i + 1));
                System.Windows.Automation.AutomationProperties.SetAutomationId(diamond, automationPrefix + (i + 1));
                diamond.Checked += (_, _) => ToggleSave(kind, idx, true);
                diamond.Unchecked += (_, _) => ToggleSave(kind, idx, false);
                list.Add(diamond);
                row.Children.Add(diamond);
            }
            var label = Ui.Label(caption, "#B7B7BB", 8);
            label.VerticalAlignment = VerticalAlignment.Center;
            label.Margin = new Thickness(5, 1, 0, 0);
            row.Children.Add(label);
            return row;
        }
        stack.Children.Add(MakeRow("Успехи", "DeathSuccessDiamond", success, "s", "DeathSaveSuccess"));
        stack.Children.Add(MakeRow("Провалы", "DeathFailDiamond", failure, "f", "DeathSaveFail"));
        RefreshDiamonds();
        return new Border
        {
            Background = Ui.Br("#1D1D1F"), BorderBrush = Ui.Br("#343438"), BorderThickness = new Thickness(1),
            CornerRadius = new CornerRadius(2), Padding = new Thickness(12, 9, 12, 8), Child = stack
        };
    }

    private UIElement BuildOrnateTop(JsonObject c)
    {
        var editable = CanEditSheet;
        var top = new Grid { Background = Ui.Br("#1A1A1B") };
        top.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(345) });
        top.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        top.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        top.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });


        var identity = new StackPanel { Margin = new Thickness(0, 0, 20, 0) };
        identity.Children.Add(Ui.Label("Имя персонажа", "#EDEDEF", 9));
        var name = Edit(Str(c["name"]), v => c["name"] = v, readOnly: !editable);
        name.FontSize = 20;
        name.FontFamily = new FontFamily("Georgia");
        name.FontWeight = FontWeights.Bold;
        name.Foreground = Ui.Br("#EDEDEF");
        name.Background = Ui.Br("#232325");
        name.Padding = new Thickness(8, 6, 8, 6);
        name.Margin = new Thickness(0, 5, 0, 11);
        identity.Children.Add(name);
        identity.Children.Add(TwoFields("Предыстория", Edit(Str(c["background"] ?? c["backstory"]), v => c["background"] = v, readOnly: !editable),
            "Класс", Edit(Str(c["cls"]), v => c["cls"] = v, readOnly: !editable)));
        identity.Children.Add(TwoFields("Вид", Edit(Str(c["race"]), v => c["race"] = v, readOnly: !editable),
            "Подкласс", Edit(Str(c["subclass"]), v => c["subclass"] = v, readOnly: !editable)));
        identity.Children.Add(Ui.Label("Мировоззрение", "#EDEDEF", 9));
        var align = Edit(Str(c["align"], "Нейтральный"), v => c["align"] = v, readOnly: !editable);
        align.Margin = new Thickness(0, 5, 0, 0);
        identity.Children.Add(align);
        Grid.SetColumn(identity, 0);
        top.Children.Add(identity);


        var levelGradient = new LinearGradientBrush { StartPoint = new Point(0.5, 0), EndPoint = new Point(0.5, 1) };
        levelGradient.GradientStops.Add(new GradientStop((Color)ColorConverter.ConvertFromString("#27232F"), 0));
        levelGradient.GradientStops.Add(new GradientStop((Color)ColorConverter.ConvertFromString("#1A1A1D"), 1));
        var levelStack = new StackPanel { HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
        var levelValue = Ui.Txt(Jx.I(c["level"], 1).ToString(), 22, "#F3F1FA", true);
        levelValue.HorizontalAlignment = HorizontalAlignment.Center;
        levelStack.Children.Add(levelValue);
        var lvlLbl = Ui.Label("Уровень", "#EDEDEF", 8);
        lvlLbl.HorizontalAlignment = HorizontalAlignment.Center;
        lvlLbl.Margin = new Thickness(0, 2, 0, 4);
        levelStack.Children.Add(lvlLbl);
        var xpValue = Ui.Txt(Jx.I(c["xp"]).ToString(), 11, "#C9C6D2");
        xpValue.HorizontalAlignment = HorizontalAlignment.Center;
        levelStack.Children.Add(xpValue);
        var xpLbl = Ui.Label("Опыт", "#EDEDEF", 8);
        xpLbl.HorizontalAlignment = HorizontalAlignment.Center;
        xpLbl.Margin = new Thickness(0, 1, 0, 0);
        levelStack.Children.Add(xpLbl);
        var medallion = new Border
        {
            Width = 96, Height = 108, CornerRadius = new CornerRadius(48, 48, 50, 50),
            Background = levelGradient, BorderBrush = Ui.Br("#8D8A99"), BorderThickness = new Thickness(2),
            Child = levelStack, VerticalAlignment = VerticalAlignment.Top, Margin = new Thickness(0, 4, 15, 0)
        };
        Grid.SetColumn(medallion, 1);
        top.Children.Add(medallion);


        var shieldArea = new Grid { Width = 112, Height = 128, VerticalAlignment = VerticalAlignment.Top, Margin = new Thickness(0, 2, 14, 0) };
        var shieldShape = new Polygon
        {
            Points = new PointCollection { new Point(5, 4), new Point(107, 4), new Point(107, 77), new Point(56, 123), new Point(5, 77) },
            Fill = Ui.Br("#242426"), Stroke = Ui.Br("#9892A8"), StrokeThickness = 1.8, StrokeLineJoin = PenLineJoin.Miter
        };
        shieldArea.Children.Add(shieldShape);
        var shieldStack = new StackPanel { Margin = new Thickness(0, 12, 0, 0), HorizontalAlignment = HorizontalAlignment.Center };
        var acLbl = Ui.Label("Класс защиты", "#EDEDEF", 7.8);
        acLbl.HorizontalAlignment = HorizontalAlignment.Center;
        shieldStack.Children.Add(acLbl);
        var acBox = OrnateNumber(c, "ac", editable, 0, 40, 62, 28);
        acBox.HorizontalAlignment = HorizontalAlignment.Center;
        acBox.Margin = new Thickness(0, 1, 0, 1);
        shieldStack.Children.Add(acBox);
        var shieldCb = new CheckBox { Content = "Щит", IsChecked = Jx.B(c["shield"]), Foreground = Ui.Br("#EDEDEF"), FontSize = 11, IsEnabled = editable, HorizontalAlignment = HorizontalAlignment.Center };
        shieldCb.Checked += (_, _) =>
        {
            if (_suppressEvents) return;
            c["shield"] = true;
            var next = Jx.I(c["ac"], 10) + 2;
            c["ac"] = next; _suppressEvents = true; acBox.Text = next.ToString(); _suppressEvents = false; MarkDirty();
        };
        shieldCb.Unchecked += (_, _) =>
        {
            if (_suppressEvents) return;
            c["shield"] = false;
            var next = Math.Max(0, Jx.I(c["ac"], 10) - 2);
            c["ac"] = next; _suppressEvents = true; acBox.Text = next.ToString(); _suppressEvents = false; MarkDirty();
        };
        shieldStack.Children.Add(shieldCb);
        shieldArea.Children.Add(shieldStack);
        Grid.SetColumn(shieldArea, 2);
        top.Children.Add(shieldArea);


        var vitals = new StackPanel();
        var hpPanel = new Border { Background = Ui.Br("#1D1D1F"), BorderBrush = Ui.Br("#343438"), BorderThickness = new Thickness(1), CornerRadius = new CornerRadius(2), Padding = new Thickness(12, 9, 12, 8), Margin = new Thickness(0, 0, 10, 9) };
        var hpStack = new StackPanel();
        var hpTitle = Ui.Label("Хиты", "#EDEDEF", 8);
        hpTitle.HorizontalAlignment = HorizontalAlignment.Center;
        hpStack.Children.Add(hpTitle);
        var hpGrid = new UniformGrid { Columns = 3 };
        hpGrid.Children.Add(OrnateStat("Тек.", OrnateNumber(c, "hpCur", editable, 0, 100000, 88, 22)));
        hpGrid.Children.Add(OrnateStat("Врем.", OrnateNumber(c, "hpTemp", editable, 0, 100000, 88, 22)));
        hpGrid.Children.Add(OrnateStat("Макс.", OrnateNumber(c, "hpMax", editable, 1, 100000, 88, 22)));
        hpStack.Children.Add(hpGrid);
        hpPanel.Child = hpStack;
        var deathSaves = BuildDeathSaves(c, editable);
        deathSaves.Margin = new Thickness(0, 0, 0, 9);
        var vitalCards = new Grid();
        vitalCards.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        vitalCards.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        vitalCards.Children.Add(hpPanel);
        Grid.SetColumn(deathSaves, 1);
        vitalCards.Children.Add(deathSaves);
        vitals.Children.Add(vitalCards);
        var statRow = new WrapPanel();
        statRow.Children.Add(OrnateSmallField("Инициатива", OrnateNumber(c, "init", editable, -20, 50, 46, 17)));
        statRow.Children.Add(OrnateSmallField("Скорость", OrnateNumber(c, "speed", editable, 0, 500, 46, 17)));
        statRow.Children.Add(OrnateSmallField("Бонус владения", Ui.Txt(Jx.Signed(Jx.I(c["prof"], 2)), 19, "#F3F1FA", true)));
        statRow.Children.Add(OrnateSmallField("Кости хитов", Ui.Txt(Jx.I(c["dicenow"], 1) + " / " + Jx.I(c["diemax"], 1) + "  " + Str(c["die"], "d6"), 15, "#F3F1FA", true)));
        statRow.Children.Add(OrnateSmallField("Вдохновение", Ui.Txt(Jx.B(c["inspiration"]) ? "◆" : "◇", 19, Jx.B(c["inspiration"]) ? Ui.Gold : Ui.Muted, true)));
        vitals.Children.Add(statRow);
        var hpNote = Ui.Txt("Числа хитов, КД, инициативу и скорость можно менять при разрешении мастера. Уровень, опыт, бонус владения и монеты защищены сервером.", 10.8, Ui.Faint, false, true);
        hpNote.LineHeight = 15.5;
        hpNote.Margin = new Thickness(1, 8, 0, 0);
        vitals.Children.Add(hpNote);
        Grid.SetColumn(vitals, 3);
        top.Children.Add(vitals);
        return new Border
        {
            Child = top, Background = Ui.Br("#1A1A1B"), BorderBrush = Ui.Br("#38383D"), BorderThickness = new Thickness(1),
            CornerRadius = new CornerRadius(2), Padding = new Thickness(18, 16, 18, 14), Margin = new Thickness(0, 0, 0, 14)
        };
    }

    private static StackPanel OrnateStat(string caption, UIElement value)
    {
        var s = new StackPanel { HorizontalAlignment = HorizontalAlignment.Center, Margin = new Thickness(5, 4, 5, 0) };
        if (value is FrameworkElement fe) fe.HorizontalAlignment = HorizontalAlignment.Center;
        s.Children.Add(value);
        var l = Ui.Label(caption, "#D4D4D6", 8);
        l.HorizontalAlignment = HorizontalAlignment.Center;
        l.Margin = new Thickness(0, 2, 0, 0);
        s.Children.Add(l);
        return s;
    }

    private static StackPanel OrnateSmallField(string caption, UIElement value)
    {
        var s = new StackPanel { Margin = new Thickness(0, 0, 16, 0), MinWidth = 62 };
        var l = Ui.Label(caption, "#A5A5A9", 8);
        l.HorizontalAlignment = HorizontalAlignment.Center;
        s.Children.Add(l);
        if (value is FrameworkElement fe) { fe.HorizontalAlignment = HorizontalAlignment.Center; fe.Margin = new Thickness(0, 3, 0, 0); }
        s.Children.Add(value);
        return s;
    }

    private UIElement BuildIdentityAndVitalsModern(JsonObject c)
    {
        var editable = CanEditSheet;
        var identity = new StackPanel { Width = 360, Margin = new Thickness(0, 0, 20, 0) };
        identity.Children.Add(Ui.Label("Имя персонажа"));
        var name = Edit(c["name"]?.GetValue<string>() ?? "", v => c["name"] = v, readOnly: !editable);
        name.FontSize = 19;
        name.FontFamily = new FontFamily("Georgia");
        name.FontWeight = FontWeights.Bold;
        name.Foreground = Ui.Br("#F5F2FC");
        name.Margin = new Thickness(0, 5, 0, 12);
        identity.Children.Add(name);

        var pair1 = TwoFields("Класс", Edit(Str(c["cls"]), v => c["cls"] = v, readOnly: !editable), "Вид", Edit(Str(c["race"]), v => c["race"] = v, readOnly: !editable));
        identity.Children.Add(pair1);
        var pair2 = TwoFields("Подкласс", Edit(Str(c["subclass"]), v => c["subclass"] = v, readOnly: !editable), "Предыстория", Edit(Str(c["background"]), v => c["background"] = v, readOnly: !editable));
        identity.Children.Add(pair2);
        identity.Children.Add(Ui.Label("Мировоззрение"));
        var align = Edit(Str(c["align"], "Нейтральный"), v => c["align"] = v, readOnly: !editable);
        align.Margin = new Thickness(0, 5, 0, 0);
        identity.Children.Add(align);

        var vitals = new WrapPanel { VerticalAlignment = VerticalAlignment.Top };

        vitals.Children.Add(Tile("Класс защиты", BigValue(Jx.I(c["ac"], 10).ToString()), null, 128));
        vitals.Children.Add(Tile("Хиты сейчас", BigValue(Jx.I(c["hpCur"]).ToString()), "из " + Jx.I(c["hpMax"], 10), 128, Ui.Green));
        vitals.Children.Add(Tile("Макс. хиты", BigValue(Jx.I(c["hpMax"], 10).ToString()), null, 128));
        vitals.Children.Add(Tile("Временные ХП", BigValue(Jx.I(c["hpTemp"]).ToString()), null, 128, Ui.Blue));
        vitals.Children.Add(Tile("Уровень", BigValue(Jx.I(c["level"], 1).ToString()), "опыт " + Jx.I(c["xp"]), 128));
        vitals.Children.Add(Tile("Бонус владения", BigValue(Jx.Signed(Jx.I(c["prof"], 2))), "ведёт мастер", 128));
        vitals.Children.Add(Tile("Инициатива", BigValue(Jx.Signed(Jx.I(c["init"]))), null, 128));
        vitals.Children.Add(Tile("Скорость", BigValue(Jx.I(c["speed"], 30).ToString()), "футов", 128));
        vitals.Children.Add(Tile("Кости хитов", BigValue(Jx.I(c["dicenow"],1) + " / " + Jx.I(c["diemax"],1)), Str(c["die"], Jx.S(c["hitDice"], "d8")), 128));
        vitals.Children.Add(Tile("Вдохновение", BigValue(Jx.B(c["inspiration"]) ? "✓" : "—"), null, 128, Jx.B(c["inspiration"]) ? Ui.Gold : Ui.Muted));
        var hpNote = Ui.Txt("Числа хитов, КД, инициативу и скорость можно менять в листе при разрешении мастера. Уровень, опыт, бонус владения и монеты защищены сервером.", 11.3, Ui.Faint, false, true);
        hpNote.LineHeight = 17;
        hpNote.Margin = new Thickness(2, 4, 0, 0);
        hpNote.MaxWidth = 700;
        var right = new StackPanel();
        right.Children.Add(vitals);
        right.Children.Add(hpNote);
        right.Children.Add(BuildEditVitals(c));

        var row = new Grid();
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        Grid.SetColumn(identity, 0);
        Grid.SetColumn(right, 1);
        row.Children.Add(identity);
        row.Children.Add(right);
        return Ui.Card(row, 20, "#1C1C20", "#31313A", 12, new Thickness(0, 0, 0, 14));
    }

    private static TextBlock BigValue(string text) => Ui.Txt(text, 22, "#F3F1FA", true);

    private static Grid TwoFields(string l1, UIElement c1, string l2, UIElement c2)
    {
        var row = new Grid { Margin = new Thickness(0, 0, 0, 11) };
        row.ColumnDefinitions.Add(new ColumnDefinition());
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(10) });
        row.ColumnDefinitions.Add(new ColumnDefinition());
        var a = new StackPanel();
        a.Children.Add(Ui.Label(l1));
        if (c1 is FrameworkElement f1) f1.Margin = new Thickness(0, 5, 0, 0);
        a.Children.Add(c1);
        var b = new StackPanel();
        b.Children.Add(Ui.Label(l2));
        if (c2 is FrameworkElement f2) f2.Margin = new Thickness(0, 5, 0, 0);
        b.Children.Add(c2);
        Grid.SetColumn(a, 0);
        Grid.SetColumn(b, 2);
        row.Children.Add(a);
        row.Children.Add(b);
        return row;
    }

    private UIElement BuildEditVitals(JsonObject c)
    {
        var editable = CanEditSheet;
        var panel = new WrapPanel { Margin = new Thickness(0, 10, 0, 0) };
        void AddSmall(string label, UIElement input)
        {
            var s = new StackPanel { Margin = new Thickness(0, 0, 11, 0) };
            s.Children.Add(Ui.Label(label, Ui.Faint, 9));
            if (input is FrameworkElement f) { f.Margin = new Thickness(0, 4, 0, 0); }
            s.Children.Add(input);
            panel.Children.Add(s);
        }
        AddSmall("Текущие ХП", EditNumber(c, "hpCur", !editable, 74, 0));
        AddSmall("Максимум ХП", EditNumber(c, "hpMax", !editable, 74, 1));
        AddSmall("Временные ХП", EditNumber(c, "hpTemp", !editable, 74, 0));
        AddSmall("КД", EditNumber(c, "ac", !editable, 74, 0));
        AddSmall("Инициатива", EditNumber(c, "init", !editable, 74, -20, 50));
        AddSmall("Скорость", EditNumber(c, "speed", !editable, 74, 0));
        AddSmall("Бонус маст. (ур.)", Ui.Txt(Jx.I(c["level"],1) + " ур.", 12.5, Ui.Muted));
        return panel;
    }

    private UIElement BuildAbilitiesAndSaves(JsonObject c)
    {
        var editable = CanEditSheet;
        var abilities = Jx.O(c["abilities"]);
        var derived = new List<Action>();
        void RefreshAll() { foreach (var a in derived) a(); }

        var modTexts = new Dictionary<string, TextBlock>();
        var row = new WrapPanel();
        foreach (var def in AbilityDefs)
        {
            var scoreBox = EditNumber(abilities, def.Key, !editable, 48, 1, 30);
            scoreBox.FontSize = 19;
            scoreBox.FontWeight = FontWeights.SemiBold;
            scoreBox.TextAlignment = TextAlignment.Center;
            scoreBox.Padding = new Thickness(2, 5, 2, 5);
            var modText = Ui.Txt(Jx.Signed(Jx.Modifier(Jx.I(abilities[def.Key], 10))), 21, "#D9D4F6", true);
            modText.HorizontalAlignment = HorizontalAlignment.Center;
            modText.VerticalAlignment = VerticalAlignment.Center;
            var ring = new Border
            {
                Width = 48, Height = 48, CornerRadius = new CornerRadius(24),
                Background = Ui.Br("#1E1E21"), BorderBrush = Ui.Br("#8A869B"), BorderThickness = new Thickness(1.6),
                Child = modText, Margin = new Thickness(0, 0, 7, 0)
            };
            var tile = new StackPanel { Width = 116, Margin = new Thickness(0, 0, 8, 6) };
            var shortLabel = Ui.Label(def.Title, "#E2DFE8", 8);
            shortLabel.HorizontalAlignment = HorizontalAlignment.Center;
            tile.Children.Add(shortLabel);
            var middle = Ui.HStack(ring, scoreBox);
            middle.Margin = new Thickness(4, 7, 0, 0);
            tile.Children.Add(middle);
            var hint = Ui.Label("модификатор  ·  значение", "#85838E", 7.3);
            hint.HorizontalAlignment = HorizontalAlignment.Center;
            hint.Margin = new Thickness(0, 6, 0, 0);
            tile.Children.Add(hint);
            row.Children.Add(new Border { Child = tile, Background = Ui.Br("#19191B"), BorderBrush = Ui.Br("#343438"), BorderThickness = new Thickness(1), CornerRadius = new CornerRadius(2), Padding = new Thickness(6, 9, 6, 9), Margin = new Thickness(0, 0, 8, 8) });
            var key = def.Key;
            scoreBox.TextChanged += (_, _) => { if (!_suppressEvents) RefreshAll(); };
            modTexts[key] = modText;
            derived.Add(() => modText.Text = Jx.Signed(Jx.Modifier(Jx.I(abilities[key], 10))));
        }

        var saves = new WrapPanel { Margin = new Thickness(0, 6, 0, 0) };
        var saveProfs = StringSet(c["saveProfs"]);
        foreach (var def in AbilityDefs)
        {
            var key = def.Key;
            var cb = new CheckBox
            {
                Content = "Спасбросок " + def.Title,
                IsChecked = saveProfs.Contains(key),
                Foreground = Ui.Br("#D7D4E5"),
                FontSize = 12,
                Margin = new Thickness(0, 0, 18, 7),
                IsEnabled = editable,
                VerticalContentAlignment = VerticalAlignment.Center
            };
            var result = Ui.Txt("", 12.5, Ui.AccentSoft, true);
            result.Margin = new Thickness(6, 0, 0, 0);
            var cell = Ui.HStack(cb, result);
            ((FrameworkElement)cell.Children[0]).VerticalAlignment = VerticalAlignment.Center;
            saves.Children.Add(cell);
            void RefreshSave() => result.Text = Jx.Signed(Jx.Modifier(Jx.I(abilities[key], 10)) + (Jx.B(cb.IsChecked) ? Jx.I(c["prof"], 2) : 0) - ExhaustionPenalty(c));
            cb.Checked += (_, _) => { if (_suppressEvents) return; var set = StringSet(c["saveProfs"]); set.Add(key); c["saveProfs"] = StringsNode(set); RefreshSave(); MarkDirty(); };
            cb.Unchecked += (_, _) => { if (_suppressEvents) return; var set = StringSet(c["saveProfs"]); set.Remove(key); c["saveProfs"] = StringsNode(set); RefreshSave(); MarkDirty(); };
            derived.Add(RefreshSave);
        }

        var exhaustion = Math.Clamp(Jx.I(c["exh"]), 0, 6);
        c["exh"] = exhaustion;
        var exhLabel = Ui.Label(exhaustion >= 6 ? "Истощение 6/6 — смерть" : "Истощение " + exhaustion + "/6", exhaustion >= 6 ? "#FF9E92" : "#E2DFE8", 9.5);
        exhLabel.HorizontalAlignment = HorizontalAlignment.Center;
        var pips = new List<ToggleButton>();
        bool syncingPips = false;
        void RefreshPips()
        {
            syncingPips = true;
            var level = Math.Clamp(Jx.I(c["exh"]), 0, 6);
            for (int j = 0; j < pips.Count; j++) pips[j].IsChecked = j < level;
            syncingPips = false;
        }
        void SetExhaustion(int index, bool isChecked)
        {
            if (!editable || syncingPips) return;
            var old = Math.Clamp(Jx.I(c["exh"]), 0, 6);
            var level = Math.Clamp(index + (isChecked ? 1 : 0), 0, 6);
            if (level == old) return;
            var delta = level - old;
            c["speed"] = Math.Max(0, Jx.I(c["speed"], 30) - 5 * delta);
            c["init"] = Jx.I(c["init"], 0) - 2 * delta;
            c["exh"] = level;
            MarkDirty();
            RefreshActive();
        }
        var pipRow = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Center, Margin = new Thickness(0, 7, 0, 0) };
        for (int i = 0; i < 6; i++)
        {
            var index = i;
            var pip = new ToggleButton
            {
                Style = (Style)Application.Current.FindResource("ExhaustionPip"),
                IsEnabled = editable,
                Margin = new Thickness(4, 0, 4, 0),
                ToolTip = "Истощение " + (i + 1) + " из 6"
            };
            System.Windows.Automation.AutomationProperties.SetName(pip, "Истощение " + (i + 1));
            System.Windows.Automation.AutomationProperties.SetAutomationId(pip, "Exhaustion" + (i + 1));
            pip.Checked += (_, _) => SetExhaustion(index, true);
            pip.Unchecked += (_, _) => SetExhaustion(index, false);
            pips.Add(pip);
            pipRow.Children.Add(pip);
        }
        RefreshPips();
        var exhStack = new StackPanel();
        exhStack.Children.Add(exhLabel);
        exhStack.Children.Add(pipRow);
        var exhRule = Ui.Txt(exhaustion > 0
            ? "Штраф −" + (exhaustion * 2) + " ко всем проверкам d20, атакам и спасброскам. Скорость снижена на " + (exhaustion * 5) + " футов."
            : "Каждый уровень: −2 ко всем проверкам d20, атакам и спасброскам и −5 футов скорости.", 10.3, Ui.Faint, false, true);
        exhRule.LineHeight = 15.5;
        exhRule.Margin = new Thickness(0, 6, 0, 0);
        exhRule.MaxWidth = 560;
        exhRule.HorizontalAlignment = HorizontalAlignment.Left;
        exhStack.Children.Add(exhRule);
        var exhPanel = new Border
        {
            Child = exhStack, Background = Ui.Br("#1D1D20"),
            BorderBrush = Ui.Br(exhaustion >= 6 ? "#FF9E92" : "#343438"), BorderThickness = new Thickness(1),
            CornerRadius = new CornerRadius(2), Padding = new Thickness(12, 8, 12, 9),
            Margin = new Thickness(0, 9, 0, 4), HorizontalAlignment = HorizontalAlignment.Left
        };
        var body = new StackPanel();
        body.Children.Add(row);
        body.Children.Add(Ui.Label("Спасброски", Ui.Faint, 9.5));
        body.Children.Add(saves);
        body.Children.Add(exhPanel);
        return Section("Характеристики", "значение и модификатор", body);
    }

    private static int ExhaustionPenalty(JsonObject c) => 2 * Math.Clamp(Jx.I(c["exh"]), 0, 6);

    private UIElement BuildSkills(JsonObject c)
    {
        var editable = CanEditSheet;
        var abilities = Jx.O(c["abilities"]);
        var profs = StringSet(c["skillProfs"]);
        var exps = StringSet(c["expertise"]);
        var panel = new WrapPanel();
        var refresh = new List<Action>();
        foreach (var def in SkillDefs)
        {
            var name = def.Key;
            var prof = new CheckBox { Content = "влад.", IsChecked = profs.Contains(name), Foreground = Ui.Br("#CFCCE0"), FontSize = 10.5, IsEnabled = editable, Margin = new Thickness(0, 0, 7, 0), ToolTip = "Владение навыком" };
            var exp = new CheckBox { Content = "эксп.", IsChecked = exps.Contains(name), Foreground = Ui.Br(Ui.Gold), FontSize = 10.5, IsEnabled = editable, Margin = new Thickness(0, 0, 7, 0), ToolTip = "Экспертиза (двойной бонус владения)" };
            var total = Ui.Txt("", 13, Ui.AccentSoft, true);
            total.Width = 34;
            total.TextAlignment = TextAlignment.Right;
            var title = Ui.Txt(def.Title, 12.5, "#DDD9EA");
            title.Width = 165;
            var abbr = Ui.Label(def.Ability.ToUpperInvariant(), Ui.Faint, 9);
            abbr.Width = 28;
            var row = Ui.HStack(prof, exp, title, abbr, total);
            ((FrameworkElement)row.Children[2]).Margin = new Thickness(3, 0, 0, 0);
            row.Margin = new Thickness(0, 0, 10, 6);
            row.Width = 455;
            panel.Children.Add(row);
            void RefreshTotal()
            {
                var p = StringSet(c["skillProfs"]).Contains(name);
                var e = StringSet(c["expertise"]).Contains(name);
                var bonus = Jx.Modifier(Jx.I(abilities[def.Ability], 10)) + (e ? 2 * Jx.I(c["prof"], 2) : p ? Jx.I(c["prof"], 2) : 0) - ExhaustionPenalty(c);
                total.Text = Jx.Signed(bonus);
            }
            prof.Checked += (_, _) =>
            {
                if (_suppressEvents) return;
                var set = StringSet(c["skillProfs"]); set.Add(name); c["skillProfs"] = StringsNode(set); RefreshTotal(); MarkDirty();
            };
            prof.Unchecked += (_, _) =>
            {
                if (_suppressEvents) return;
                var set = StringSet(c["skillProfs"]); set.Remove(name); c["skillProfs"] = StringsNode(set);
                var ex = StringSet(c["expertise"]); if (ex.Remove(name)) c["expertise"] = StringsNode(ex);
                if (exp.IsChecked == true) { _suppressEvents = true; exp.IsChecked = false; _suppressEvents = false; }
                RefreshTotal(); MarkDirty();
            };
            exp.Checked += (_, _) =>
            {
                if (_suppressEvents) return;
                var ex = StringSet(c["expertise"]); ex.Add(name); c["expertise"] = StringsNode(ex);
                var set = StringSet(c["skillProfs"]); set.Add(name); c["skillProfs"] = StringsNode(set);
                if (prof.IsChecked != true) { _suppressEvents = true; prof.IsChecked = true; _suppressEvents = false; }
                RefreshTotal(); MarkDirty();
            };
            exp.Unchecked += (_, _) =>
            {
                if (_suppressEvents) return;
                var ex = StringSet(c["expertise"]); ex.Remove(name); c["expertise"] = StringsNode(ex);
                RefreshTotal(); MarkDirty();
            };
            refresh.Add(RefreshTotal);
        }
        foreach (var r in refresh) r();


        return Section("Навыки", "владение · экспертиза", panel);
    }

    private UIElement BuildAttacks(JsonObject c)
    {
        var editable = CanEditSheet;
        if (c["attacks"] is not JsonArray attacks) { attacks = new JsonArray(); c["attacks"] = attacks; }
        var body = new StackPanel();
        var header = MakeRow(("Название", 190), ("Бонус / СЛ", 84), ("Урон", 92), ("Тип урона", 118), ("Заметка", 200), ("", 36));
        body.Children.Add(header);
        foreach (var atk in attacks.OfType<JsonObject>().ToList())
        {
            var a = atk;
            var name = Edit(Str(a["name"]), v => a["name"] = v, readOnly: !editable, width: 186);
            var bonus = Edit(Str(a["bonus"]), v => a["bonus"] = v, readOnly: !editable, width: 80);
            var dmg = Edit(Str(a["dmg"]), v => a["dmg"] = v, readOnly: !editable, width: 88);
            var dtype = Edit(Str(a["dmgType"]), v => a["dmgType"] = v, readOnly: !editable, width: 114);
            var note = Edit(Str(a["note"]), v => a["note"] = v, readOnly: !editable, width: 196);
            var del = Ui.Btn("×", (_, _) => { attacks.Remove(a); MarkDirty(); RefreshActive(); }, false, true);
            del.Width = 30;
            del.Padding = new Thickness(0, 3, 0, 3);
            del.ToolTip = "Удалить атаку";
            del.IsEnabled = editable;
            var row = Ui.HStack(name, bonus, dmg, dtype, note, del);
            for (int i = 0; i < 5; i++) ((FrameworkElement)row.Children[i]).Margin = new Thickness(0, 0, 6, 0);
            row.Margin = new Thickness(0, 0, 0, 6);
            body.Children.Add(row);
        }
        if (editable)
        {
            var add = Ui.Btn("+ Добавить атаку", (_, _) =>
            {
                attacks.Add(new JsonObject { ["name"] = "", ["bonus"] = "", ["dmg"] = "", ["dmgType"] = "", ["note"] = "" });
                MarkDirty(); RefreshActive();
            }, false, true);
            add.Margin = new Thickness(0, 4, 0, 0);
            add.HorizontalAlignment = HorizontalAlignment.Left;
            body.Children.Add(add);
        }
        if (attacks.Count == 0) body.Children.Add(Ui.Txt("Атак и боевых заговоров пока нет.", 12, Ui.Faint));
        return Section("Оружие и атаки", "бонус, урон, тип", body);
    }

    private static StackPanel MakeRow(params (string Text, double Width)[] cols)
    {
        var row = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(0, 0, 0, 6) };
        foreach (var (text, width) in cols)
        {
            var l = Ui.Label(text, Ui.Faint, 9);
            l.Width = width;
            l.Margin = new Thickness(0, 0, 6, 0);
            row.Children.Add(l);
        }
        return row;
    }

    private UIElement BuildSpells(JsonObject c)
    {
        var editable = CanEditSheet;
        if (c["spells"] is not JsonObject spells) { spells = new JsonObject(); c["spells"] = spells; }
        if (spells["list"] is not JsonArray list) { list = new JsonArray(); spells["list"] = list; }
        if (spells["slots"] is not JsonArray slots) { slots = new JsonArray(); spells["slots"] = slots; }
        while (slots.Count < 9) slots.Add(0);
        var body = new StackPanel();
        var top = new WrapPanel { Margin = new Thickness(0, 0, 0, 10) };
        var abilityNames = new Dictionary<string, string> { ["int"] = "Интеллект", ["wis"] = "Мудрость", ["cha"] = "Харизма", ["str"] = "Сила", ["dex"] = "Ловкость", ["con"] = "Телосложение" };
        var spellAbility = Str(spells["ability"]);
        var abilityText = Ui.Txt("Характеристика заклинаний: " + abilityNames.GetValueOrDefault(spellAbility, Str(spells["ability"], "—")), 12.5, Ui.AccentSoft);
        abilityText.Margin = new Thickness(0, 0, 20, 0);
        top.Children.Add(abilityText);
        if (spellAbility.Length > 0)
        {
            var spellMod = Jx.Modifier(Jx.I(Jx.O(c["abilities"])[spellAbility], 10));
            var spellProf = Jx.I(c["prof"], 2);
            var spellStats = Ui.Txt("СЛ спасброска " + (8 + spellProf + spellMod) + " · атака заклинанием " + Jx.Signed(spellProf + spellMod - ExhaustionPenalty(c)), 12.5, "#D4D4D6", true);
            spellStats.Margin = new Thickness(0, 0, 24, 0);
            spellStats.VerticalAlignment = VerticalAlignment.Center;
            top.Children.Add(spellStats);
        }
        for (int i = 0; i < 9; i++)
        {
            var idx = i;
            var cell = new StackPanel { Margin = new Thickness(0, 0, 12, 8), Width = 68 };
            var label = Ui.Label("Ур. " + (i + 1), "#C4C1D6", 10);
            label.HorizontalAlignment = HorizontalAlignment.Center;
            cell.Children.Add(label);
            var box = Ui.Input(Jx.I(slots[idx]).ToString(), 68, false, !editable, 48);
            box.TextAlignment = TextAlignment.Center;
            box.FontSize = 22;
            box.FontWeight = FontWeights.SemiBold;
            box.Foreground = Ui.Br("#F3F1FA");
            box.Background = Ui.Br("#232325");
            box.BorderBrush = Ui.Br("#4A475A");
            box.Padding = new Thickness(0);
            box.Margin = new Thickness(0, 6, 0, 0);
            if (editable)
            {
                box.GotKeyboardFocus += (_, _) => _editFocus++;
                box.LostKeyboardFocus += (_, _) => _editFocus = Math.Max(0, _editFocus - 1);
                box.TextChanged += (_, _) => { if (_suppressEvents) return; if (int.TryParse(box.Text, out var v)) { slots[idx] = Math.Max(0, v); MarkDirty(); } };
            }
            cell.Children.Add(box);
            top.Children.Add(cell);
        }
        body.Children.Add(Ui.Label("Ячейки заклинаний по уровням", Ui.Faint, 9));
        body.Children.Add(top);
        body.Children.Add(Ui.Divider(4));
        body.Children.Add(MakeRow(("Ур.", 44), ("Название", 200), ("Время", 112), ("Дистанция", 140), ("Заметка", 240), ("", 36)));
        foreach (var sp in list.OfType<JsonObject>().ToList())
        {
            var s = sp;
            var lvl = EditNumber(s, "lvl", !editable, 42, 0, 9);
            var name = Edit(Str(s["name"]), v => s["name"] = v, readOnly: !editable, width: 196);
            var time = Edit(Str(s["time"]), v => s["time"] = v, readOnly: !editable, width: 108);
            var range = Edit(Str(s["range"]), v => s["range"] = v, readOnly: !editable, width: 136);
            var note = Edit(Str(s["note"]), v => s["note"] = v, readOnly: !editable, width: 220);
            string comp = (Jx.B(s["k"]) ? "К" : "·") + (Jx.B(s["r"]) ? "Р" : "·") + (Jx.B(s["m"]) ? "М" : "·");
            var compText = Ui.Txt(comp, 11.5, Ui.Gold);
            compText.Width = 30;
            compText.ToolTip = "Компоненты: К — концентрическое слово, Р — ритуал, М — материальный компонент (как в листе)";
            var del = Ui.Btn("×", (_, _) => { list.Remove(s); MarkDirty(); RefreshActive(); }, false, true);
            del.Width = 30;
            del.Padding = new Thickness(0, 3, 0, 3);
            del.IsEnabled = editable;
            var row = Ui.HStack(lvl, name, time, range, note, compText, del);
            for (int i = 0; i < 5; i++) ((FrameworkElement)row.Children[i]).Margin = new Thickness(0, 0, 6, 0);
            row.Margin = new Thickness(0, 0, 0, 6);
            body.Children.Add(row);
        }
        if (list.Count == 0) body.Children.Add(Ui.Txt("Заклинаний пока нет.", 12, Ui.Faint));
        if (editable)
        {
            var add = Ui.Btn("+ Добавить заклинание", (_, _) =>
            {
                list.Add(new JsonObject { ["lvl"] = 1, ["name"] = "Новое заклинание", ["time"] = "1 действие", ["range"] = "на себя", ["k"] = false, ["r"] = false, ["m"] = false, ["note"] = "" });
                MarkDirty(); RefreshActive();
            }, false, true);
            add.Margin = new Thickness(0, 4, 0, 0);
            add.HorizontalAlignment = HorizontalAlignment.Left;
            body.Children.Add(add);
        }
        return Section("Заклинания", "ячейки · список", body);
    }

    private UIElement BuildInventory(JsonObject c)
    {
        if (c["inventory"] is not JsonArray inv) { inv = new JsonArray(); c["inventory"] = inv; }
        var body = new StackPanel();
        var coins = Ui.HStack(Ui.Label("Кошелёк", Ui.Faint, 9.5), Ui.Txt(Jx.CoinsText(c["coins"]), 13, Ui.Gold, true));
        ((FrameworkElement)coins.Children[1]).Margin = new Thickness(9, 0, 0, 0);
        coins.Margin = new Thickness(0, 0, 0, 10);
        body.Children.Add(coins);
        var wrap = new WrapPanel();
        for (int i = 0; i < inv.Count; i++)
        {
            var idx = i;
            var item = Ui.Input(Jx.S(inv[idx]), 330, false, false);
            item.GotKeyboardFocus += (_, _) => _editFocus++;
            item.LostKeyboardFocus += (_, _) => _editFocus = Math.Max(0, _editFocus - 1);
            item.TextChanged += (_, _) => { if (_suppressEvents) return; if (idx < inv.Count) { inv[idx] = item.Text; MarkDirty(); } };
            item.Margin = new Thickness(0, 0, 6, 7);
            var del = Ui.Btn("×", (_, _) => { if (idx < inv.Count) inv.RemoveAt(idx); MarkDirty(); RefreshActive(); }, false, true);
            del.Padding = new Thickness(9, 6, 9, 6);
            del.Margin = new Thickness(0, 0, 13, 7);
            del.ToolTip = "Убрать предмет из инвентаря";
            wrap.Children.Add(item);
            wrap.Children.Add(del);
        }
        body.Children.Add(wrap);
        var add = Ui.Btn("+ Добавить предмет", (_, _) => { inv.Add("Новый предмет × 1"); MarkDirty(); RefreshActive(); }, false, true);
        add.HorizontalAlignment = HorizontalAlignment.Left;
        add.Margin = new Thickness(0, 3, 0, 0);
        body.Children.Add(add);
        var hint = Ui.Txt("Инвентарь и заметки остаются доступными для изменения, даже когда мастер заблокировал остальную часть листа. Покупки в лавке сервер добавляет в инвентарь автоматически.", 11.3, Ui.Faint, false, true);
        hint.Margin = new Thickness(0, 9, 0, 0);
        hint.LineHeight = 17;
        body.Children.Add(hint);
        return Section("Инвентарь", "сохраняется при каждом изменении", body);
    }

    private UIElement BuildNotes(JsonObject c)
    {
        var editable = CanEditSheet;
        var wrap = new WrapPanel();
        UIElement NoteBlock(string title, string key, bool alwaysEditable, double width = 610, double height = 92)
        {
            var panel = new StackPanel { Width = width, Margin = new Thickness(0, 0, 16, 14) };
            panel.Children.Add(Ui.Label(title, Ui.Muted, 9.5));
            var original = Str(c[key]);
            var box = Ui.Input(original, double.NaN, true, !(alwaysEditable || editable), height);
            box.Margin = new Thickness(0, 6, 0, 0);
            if (alwaysEditable || editable)
            {
                box.GotKeyboardFocus += (_, _) => _editFocus++;
                box.LostKeyboardFocus += (_, _) => _editFocus = Math.Max(0, _editFocus - 1);
                box.TextChanged += (_, _) => { if (_suppressEvents) return; c[key] = box.Text; MarkDirty(); };
            }
            panel.Children.Add(box);
            return panel;
        }
        wrap.Children.Add(NoteBlock("Заметки героя", "notes", true));
        wrap.Children.Add(NoteBlock("Цели", "goals", false));
        wrap.Children.Add(NoteBlock("Черты характера", "traits", false));
        wrap.Children.Add(NoteBlock("Идеалы", "ideals", false));
        wrap.Children.Add(NoteBlock("Привязанности", "bonds", false));
        wrap.Children.Add(NoteBlock("Слабости", "flaws", false));
        wrap.Children.Add(NoteBlock("Умения и способности", "features", false));
        wrap.Children.Add(NoteBlock("Снаряжение (описание)", "equipment", false));
        wrap.Children.Add(NoteBlock("Внешность", "look", false));
        wrap.Children.Add(NoteBlock("Предыстория", "bio", false));
        wrap.Children.Add(NoteBlock("Заметки к заклинаниям и атакам", "atkText", false));
        wrap.Children.Add(NoteBlock("Языки", "languages", false, 610, 54));
        return Section("Заметки и описание героя", "личные записи сохраняются на сервере", wrap);
    }

    private static Brush VoidTrackBackground(int value)
    {
        var p = Math.Clamp(value, 0, 100) / 100.0;
        var shade = (byte)Math.Round(255 * (1 - p));
        var brush = new LinearGradientBrush { StartPoint = new Point(0, 0), EndPoint = new Point(1, 0) };
        brush.GradientStops.Add(new GradientStop(Color.FromRgb(shade, shade, shade), p));
        brush.GradientStops.Add(new GradientStop((Color)ColorConverter.ConvertFromString("#232325"), p));
        brush.Freeze();
        return brush;
    }

    private UIElement BuildVoid(JsonObject c)
    {
        var body = new StackPanel();
        var editable = CanEditSheet;
        var entAll = Jx.O(_state["void"])["ent"] as JsonObject;
        var entry = _charId != null ? entAll?[_charId] as JsonObject : null;
        if (entry == null)
        {
            body.Children.Add(Ui.Txt("Пустота пока не проявляется у вашего героя.", 12.5, Ui.Muted));
            return Section("Пустота", "только ваш герой", body);
        }
        var shown = Jx.I(entry["shownPct"], Jx.I(entry["pct"]));
        var voidCaption = Ui.Label("Заражение пустотой", "#EDEDEF", 10);
        voidCaption.VerticalAlignment = VerticalAlignment.Center;
        var pctLabel = Ui.Txt(shown + "%", 12.5, "#EDEDEF", true);
        pctLabel.HorizontalAlignment = HorizontalAlignment.Right;
        pctLabel.VerticalAlignment = VerticalAlignment.Center;
        var head = new Grid { Margin = new Thickness(0, 0, 0, 6) };
        head.Children.Add(voidCaption);
        head.Children.Add(pctLabel);
        body.Children.Add(head);
        var row = new Grid { Margin = new Thickness(0, 0, 0, 4) };
        var bar = new Border { Height = 16, CornerRadius = new CornerRadius(8), Background = VoidTrackBackground(shown), VerticalAlignment = VerticalAlignment.Center };
        var slider = new Slider
        {
            Style = (Style)Application.Current.FindResource("VoidSlider"),
            Minimum = 0, Maximum = 100, Value = shown, TickFrequency = 1, IsSnapToTickEnabled = true,
            SmallChange = 1, LargeChange = 10,
            Background = VoidTrackBackground(shown),
            HorizontalAlignment = HorizontalAlignment.Stretch, VerticalAlignment = VerticalAlignment.Center
        };
        row.Children.Add(editable ? slider : bar);
        body.Children.Add(row);
        var lookLabel = Ui.Label("Как выглядит заражение", "#C4C1D6", 10);
        lookLabel.Margin = new Thickness(0, 8, 0, 5);
        body.Children.Add(lookLabel);
        var lookBox = Edit(Str(c["voidLook"]), v => c["voidLook"] = v, true, !editable, 96);
        lookBox.Background = Ui.Br("#232325");
        lookBox.BorderBrush = Ui.Br("#343438");
        lookBox.Foreground = Ui.Br("#EDEDEF");
        lookBox.Padding = new Thickness(8, 6, 8, 6);
        lookBox.FontSize = 12.5;
        var lookPlaceholder = Ui.Txt("Опишите, как оно выглядит на персонаже: пятна, прожилки, свечение...", 12.5, "#858391", false, true);
        lookPlaceholder.IsHitTestVisible = false;
        lookPlaceholder.HorizontalAlignment = HorizontalAlignment.Left;
        lookPlaceholder.VerticalAlignment = VerticalAlignment.Top;
        lookPlaceholder.Margin = new Thickness(10, 8, 10, 0);
        lookPlaceholder.Visibility = lookBox.Text.Length == 0 ? Visibility.Visible : Visibility.Collapsed;
        var lookHost = new Grid();
        lookHost.Children.Add(lookBox);
        lookHost.Children.Add(lookPlaceholder);
        lookBox.TextChanged += (_, _) => lookPlaceholder.Visibility = lookBox.Text.Length == 0 ? Visibility.Visible : Visibility.Collapsed;
        body.Children.Add(lookHost);
        if (editable)
        {
            void ApplyPct(int v)
            {
                entry["shownPct"] = v;
                pctLabel.Text = v + "%";
                var background = VoidTrackBackground(v);
                bar.Background = background;
                if ((int)Math.Round(slider.Value) != v)
                {
                    _suppressEvents = true;
                    slider.Value = v;
                    _suppressEvents = false;
                }
                slider.Background = background;
                MarkDirty();
            }
            slider.ValueChanged += (_, _) =>
            {
                if (_suppressEvents) return;
                ApplyPct((int)Math.Round(slider.Value));
            };
            var presets = new WrapPanel { Margin = new Thickness(0, 8, 0, 0) };
            foreach (var preset in new[] { 0, 25, 50, 75, 100 })
            {
                var value = preset;
                var chip = Ui.Btn(value + "%", (_, _) => ApplyPct(value), false, true);
                chip.Padding = new Thickness(9, 4, 9, 4);
                chip.FontSize = 11;
                chip.Margin = new Thickness(0, 0, 6, 6);
                presets.Children.Add(chip);
            }
            body.Children.Add(presets);
            var hint = Ui.Txt("Ползунок меняет только то, насколько заражение ощущает ваш герой. Истинное значение и назначенные побочки остаются за мастером.", 11.3, Ui.Faint, false, true);
            hint.LineHeight = 17;
            hint.Margin = new Thickness(0, 4, 0, 0);
            body.Children.Add(hint);
        }
        var assigned = StringSet(entry["quests"]);
        var pool = Jx.Objects(Jx.O(_state["void"])["pool"]).Where(p => assigned.Contains(Jx.S(p["id"]))).ToList();
        if (pool.Count > 0)
        {
            var caption = Ui.Label("Проявления пустоты", Ui.Faint, 9.5);
            caption.Margin = new Thickness(0, 14, 0, 7);
            body.Children.Add(caption);
            foreach (var q in pool)
            {
                var st = Ui.VStack(Ui.Txt(Str(q["title"], "Побочка"), 13, Ui.AccentSoft, true), Ui.Txt(Str(q["desc"]), 12, "#BBB8CA", false, true));
                ((FrameworkElement)st.Children[1]).Margin = new Thickness(0, 4, 0, 0);
                body.Children.Add(Ui.Card(st, 11, "#20202A", "#38344E", 8, new Thickness(0, 0, 0, 7)));
            }
        }
        return Section("Пустота", "только ваш герой", body);
    }

    private JsonObject? CurrentCombatToken()
    {
        var c = Combat;
        var order = Jx.A(c["order"]).Select(n => Jx.S(n)).ToList();
        if (order.Count == 0) return null;
        var idx = Math.Clamp(Jx.I(c["turnIndex"]), 0, order.Count - 1);
        var id = order[idx];
        return Jx.Objects(c["tokens"]).FirstOrDefault(t => Jx.S(t["id"]) == id);
    }
}
