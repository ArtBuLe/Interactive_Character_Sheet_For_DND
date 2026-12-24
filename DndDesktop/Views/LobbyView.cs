using System.Text.Json.Nodes;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using DndDesktop.Services;

namespace DndDesktop.Views;


public sealed class LobbyView : UserControl
{
    private readonly DndApiClient _api;
    private readonly WrapPanel _roomsPanel = new();
    private readonly Border _messageBox;
    private readonly TextBlock _messageText;
    private readonly TextBox _inviteBox = Ui.Input();
    private readonly Grid _modalHost = new() { Visibility = Visibility.Collapsed };
    private bool _busy;
    private readonly List<Button> _actions = new();

    public event Action? LogoutRequested;
    public event Action? SettingsRequested;
    public event Action<JsonObject>? Entered;
    public event Action<JsonObject>? NeedsCharacter;

    public LobbyView(DndApiClient api)
    {
        _api = api;
        _messageText = Ui.Txt("", 12.5, "#FFD2D9", false, true);
        _messageBox = new Border
        {
            Child = _messageText,
            Background = Ui.Br("#2C1D23"),
            BorderBrush = Ui.Br("#5D3341"),
            BorderThickness = new Thickness(1),
            CornerRadius = new CornerRadius(8),
            Padding = new Thickness(12, 9, 12, 9),
            Margin = new Thickness(0, 12, 0, 0),
            Visibility = Visibility.Collapsed,
            HorizontalAlignment = HorizontalAlignment.Stretch
        };

        var root = new Grid { Background = Ui.PaperBrush };
        root.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        root.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        root.Children.Add(BuildHeader());

        var content = new StackPanel { MaxWidth = 1180, HorizontalAlignment = HorizontalAlignment.Center, Margin = new Thickness(34, 26, 34, 40) };
        var meta = Ui.Label("Шаг 2 · зал комнат", Ui.Accent, 10.5);
        meta.HorizontalAlignment = HorizontalAlignment.Center;
        content.Children.Add(meta);
        var heading = Ui.OrnamentHeading("Комнаты", 32);
        heading.Margin = new Thickness(0, 8, 0, 0);
        content.Children.Add(heading);

        _inviteBox.Width = 230;
        _inviteBox.MaxLength = 24;
        var joinButton = Ui.Btn("Вступить по коду", async (_, _) => await JoinAsync(), true, true);
        _actions.Add(joinButton);
        var joinGroup = Ui.HStack(_inviteBox, joinButton);
        ((FrameworkElement)joinGroup.Children[1]).Margin = new Thickness(8, 0, 0, 0);
        joinGroup.VerticalAlignment = VerticalAlignment.Top;
        joinGroup.Margin = new Thickness(16, 0, 0, 0);
        DockPanel.SetDock(joinGroup, Dock.Right);

        var lead = Ui.Txt("Здесь собраны кампании и ваншоты, доступные вашему аккаунту. Выберите комнату и войдите в неё как игрок. Если героя ещё нет, приложение предложит создать его и сохранит нового персонажа в базе данных комнаты.", 13, "#A8A6B4", false, true);
        lead.LineHeight = 20;
        var leadRow = new DockPanel { LastChildFill = true, Margin = new Thickness(0, 13, 0, 0) };
        leadRow.Children.Add(joinGroup);
        leadRow.Children.Add(lead);
        content.Children.Add(leadRow);
        content.Children.Add(_messageBox);

        var caption = Ui.Label("Доступные комнаты", Ui.Muted, 10.5);
        caption.Margin = new Thickness(0, 26, 0, 10);
        content.Children.Add(caption);
        _roomsPanel.HorizontalAlignment = HorizontalAlignment.Left;
        content.Children.Add(_roomsPanel);

        var foot = Ui.Txt("Панель игрока показывает только вашего героя и открытые вам сведения. Управление мастером доступно на сайте.", 11.5, Ui.Faint, false, true);
        foot.Margin = new Thickness(0, 24, 0, 0);
        content.Children.Add(foot);

        var scroll = Ui.Scroll(content);
        Grid.SetRow(scroll, 1);
        root.Children.Add(scroll);
        _modalHost.Background = Ui.Br("#B80B0B0D");
        Panel.SetZIndex(_modalHost, 100);
        Grid.SetRowSpan(_modalHost, 2);
        root.Children.Add(_modalHost);
        Content = root;
        RenderRooms();
    }

    private UIElement BuildHeader()
    {
        var brandMark = new Border
        {
            Width = 34, Height = 34, CornerRadius = new CornerRadius(9),
            Background = Ui.Br("#2B2840"), BorderBrush = Ui.Br("#4D4677"), BorderThickness = new Thickness(1),
            Child = new TextBlock { Text = "D20", Foreground = Ui.Br("#C5BAFA"), FontWeight = FontWeights.Bold, FontSize = 10, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center }
        };
        var brand = Ui.HStack(brandMark, Ui.VStack(Ui.Txt("Dungeon Master Short", 16, "#F3F1FA", true, false, "Georgia"), Ui.Txt("D&D 2024 · зал комнат", 11, Ui.Muted)));
        ((FrameworkElement)brand.Children[1]).Margin = new Thickness(11, 0, 0, 0);
        DockPanel.SetDock(brand, Dock.Left);

        var user = _api.User;
        var displayName = Jx.S(user?["displayName"], Jx.S(user?["username"], "Игрок"));
        var logout = Ui.Btn("Выйти", (_, _) => LogoutRequested?.Invoke(), false, true);
        DockPanel.SetDock(logout, Dock.Right);
        var server = Ui.Btn("Сервер", (_, _) => SettingsRequested?.Invoke(), false, true);
        server.Margin = new Thickness(0, 0, 8, 0);
        DockPanel.SetDock(server, Dock.Right);
        var userBadge = Ui.Badge("●  " + displayName + " · игрок", "#D8D2FA", "#252238", "#443D63");
        userBadge.Margin = new Thickness(0, 0, 10, 0);
        DockPanel.SetDock(userBadge, Dock.Right);

        var header = new DockPanel { LastChildFill = false, Margin = new Thickness(34, 20, 34, 16) };
        header.Children.Add(brand);
        header.Children.Add(logout);
        header.Children.Add(server);
        header.Children.Add(userBadge);
        var top = new Border
        {
            Child = header,
            Background = Ui.Br("#151518"),
            BorderBrush = Ui.Br("#28282B"),
            BorderThickness = new Thickness(0, 0, 0, 1)
        };
        return top;
    }

    private void ShowMessage(string? message)
    {
        _messageBox.Visibility = string.IsNullOrWhiteSpace(message) ? Visibility.Collapsed : Visibility.Visible;
        _messageText.Text = message ?? "";
    }

    private void RenderRooms()
    {
        _roomsPanel.Children.Clear();
        var rooms = _api.Rooms.OfType<JsonObject>().ToList();
        if (rooms.Count == 0)
        {
            var empty = Ui.VStack(
                Ui.Txt("Пока нет доступных комнат", 17, Ui.Text, true),
                Ui.Txt("Попросите у мастера код приглашения и вступите в комнату в поле выше либо попросите его открыть вам доступ.", 12.5, Ui.Muted, false, true));
            _roomsPanel.Children.Add(Ui.Card(empty, 22, "#19191D", Ui.EdgeSoft, 12, new Thickness(0, 0, 0, 12)));
            return;
        }

        foreach (var room in rooms)
        {
            var id = Jx.S(room["id"]);
            var name = Jx.S(room["name"], "Комната");
            var mode = Jx.S(room["mode"], "campaign") == "oneshot" ? "Ваншот" : "Кампания";
            var system = Jx.S(room["system"], "D&D 2024");
            var master = Jx.S(room["masterName"], "—");
            var heroes = Jx.I(room["charactersCount"], Jx.I(room["characters"]));
            var day = Jx.I(room["gameDay"], 1);
            var role = Jx.S(room["role"]);
            var desc = Jx.S(room["description"], "Мастер ещё не добавил описание комнаты.");
            var status = role == "player" ? "вы — игрок" : role == "master" ? "вы — мастер" : "вы ещё не в комнате";

            var badges = Ui.HStack(
                Ui.Badge(mode.ToUpperInvariant(), "#C9C2F5", "#28243B", "#443D63"),
                Ui.Badge(status, role == "player" ? "#C6F3D5" : "#D4D2DF", role == "player" ? "#1B2A23" : "#25252B", role == "player" ? "#2F624B" : "#3A3A45"));
            ((FrameworkElement)badges.Children[1]).Margin = new Thickness(8, 0, 0, 0);

            var title = Ui.Txt(name, 22, "#F4F1FC", false, true, "Georgia");
            title.Margin = new Thickness(0, 13, 0, 0);
            var description = Ui.Txt(desc, 12.5, "#B0AEBB", false, true);
            description.LineHeight = 19;
            description.Margin = new Thickness(0, 8, 0, 0);
            description.MinHeight = 42;
            var meta = Ui.Txt("Мастер: " + master + "   ·   Героев: " + heroes + "   ·   Игровой день: " + day + "   ·   " + system, 11.5, Ui.Faint, false, true);
            meta.Margin = new Thickness(0, 12, 0, 0);
            var enter = Ui.Btn("Войти в комнату", (_, _) => OpenRoleDialog(room), true, true);
            _actions.Add(enter);
            enter.Margin = new Thickness(0, 16, 0, 0);
            enter.HorizontalAlignment = HorizontalAlignment.Left;

            var stack = Ui.VStack(badges, title, description, meta, enter);
            var card = Ui.Card(stack, 20, "#1C1C20", role == "player" ? "#514A77" : "#303038", 12, new Thickness(0, 0, 16, 16));
            card.Width = 370;
            _roomsPanel.Children.Add(card);
        }
    }



    private void CloseRoleDialog()
    {
        _modalHost.Visibility = Visibility.Collapsed;
        _modalHost.Children.Clear();
    }

    private void OpenRoleDialog(JsonObject room)
    {
        if (_busy) return;
        var roomName = Jx.S(room["name"], "комната");
        var masterName = Jx.S(room["masterName"], "—");
        var canMaster = Jx.B(room["isOwner"]);
        var user = _api.User;
        var userId = Jx.S(user?["id"]);
        var owned = Jx.Objects(room["characters"]).Where(c => Jx.S(c["ownerId"]) == userId).Select(c => Jx.S(c["name"])).Where(n => n.Length > 0).ToList();
        string masterNote = canMaster
            ? "Вы создатель комнаты — доступно полное управление."
            : "Только создатель комнаты — " + masterName + ". Выберите игрока или создайте свою комнату.";
        string playerNote = owned.Count > 0
            ? "Ваши герои в комнате: " + string.Join(", ", owned) + "."
            : "У вас пока нет героя в этой комнате — создадим его в листе персонажа.";


        var title = Ui.Txt("Вход — " + roomName, 22, "#F5F3FA", true);
        var close = Ui.Btn("×", (_, _) => CloseRoleDialog(), false, true);
        close.Padding = new Thickness(8, 1, 8, 3);
        close.FontSize = 20;
        close.ToolTip = "Закрыть";
        var titleBar = new DockPanel { LastChildFill = true, Margin = new Thickness(24, 16, 18, 14) };
        DockPanel.SetDock(close, Dock.Right);
        titleBar.Children.Add(close);
        titleBar.Children.Add(title);

        var note = Ui.Txt("Кто вы за этим столом в комнате «" + roomName + "»? Мастер видит и редактирует всё. Игрок — только своего героя, но играет в бою, видит квесты, лавку и открытые фракции.", 13.2, "#BDBAC9", false, true);
        note.LineHeight = 20;
        note.Margin = new Thickness(24, 18, 24, 16);

        var errorText = Ui.Txt("", 12.3, "#FFD2D9", false, true);
        errorText.Margin = new Thickness(24, 12, 24, 0);
        errorText.Visibility = Visibility.Collapsed;

        UIElement RoleCard(bool master, string iconText, string cardTitle, string description, string footnote)
        {
            var accent = master ? (canMaster ? Ui.Gold : "#777584") : Ui.Accent;
            var icon = new Border
            {
                Width = 40, Height = 40, CornerRadius = new CornerRadius(20),
                Background = Ui.Br(master ? (canMaster ? "#2B271B" : "#1B1B1F") : "#2A2542"),
                BorderBrush = Ui.Br(master ? (canMaster ? "#665833" : "#36363D") : "#5B5093"),
                BorderThickness = new Thickness(1),
                Child = new TextBlock
                {
                    Text = iconText, Foreground = Ui.Br(accent),
                    FontSize = master ? 9.5 : 17, FontWeight = FontWeights.Bold,
                    HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center
                },
                VerticalAlignment = VerticalAlignment.Top,
                Margin = new Thickness(0, 1, 12, 0)
            };
            var text = new StackPanel();
            var heading = Ui.Txt(cardTitle, 17, master ? (canMaster ? "#E6E1F0" : "#A9A6B3") : "#F3F1FA", true);
            text.Children.Add(heading);
            var desc = Ui.Txt(description, 12.3, master ? (canMaster ? "#AAA6B6" : "#898692") : "#C5C1D2", false, true);
            desc.LineHeight = 18.5;
            desc.Margin = new Thickness(0, 7, 0, 0);
            text.Children.Add(desc);
            var foot = Ui.Txt(footnote, 11.3, master ? (canMaster ? "#C7B57F" : "#817E8B") : Ui.AccentSoft, false, true);
            foot.LineHeight = 17;
            foot.Margin = new Thickness(0, 8, 0, 0);
            text.Children.Add(foot);
            var row = new DockPanel { LastChildFill = true };
            DockPanel.SetDock(icon, Dock.Left);
            row.Children.Add(icon);
            row.Children.Add(text);
            return row;
        }

        var masterBody = RoleCard(true, "D20", "Мастер",
            "Сцены боя, бестиарий, квесты, фракции, лавка, пустота — полное управление комнатой.",
            masterNote);
        var playerBody = RoleCard(false, "И", "Игрок",
            "Свой лист персонажа, отряд, квесты, бой за своего героя, покупки и открытые сведения.",
            playerNote);

        Border MakeCard(UIElement body, bool master, bool enabled)
        {
            var border = new Border
            {
                Child = body,
                Background = Ui.Br(master ? (enabled ? "#23201A" : "#1B1B1F") : "#201E2B"),
                BorderBrush = Ui.Br(master ? (enabled ? "#665833" : "#34343B") : "#5B5093"),
                BorderThickness = new Thickness(1),
                CornerRadius = new CornerRadius(6),
                Padding = new Thickness(17, 17, 15, 17),
                Margin = new Thickness(0, 0, master ? 6 : 0, 0),
                Cursor = enabled ? System.Windows.Input.Cursors.Hand : System.Windows.Input.Cursors.Arrow,
                ToolTip = master && !enabled ? "Мастером может войти только создатель комнаты" : null
            };
            return border;
        }

        var masterCard = MakeCard(masterBody, true, canMaster);
        var playerCard = MakeCard(playerBody, false, true);
        masterCard.MouseLeftButtonDown += (_, _) =>
        {
            if (!canMaster)
            {
                ToastRole(errorText, "Мастером этой комнаты может войти только её создатель. Выберите роль игрока.");
                return;
            }


            ToastRole(errorText, "Вы создатель комнаты, но интерфейс мастера в этом приложении пока не реализован. Доступен только вход игроком.");
        };
        playerCard.MouseLeftButtonDown += async (_, _) =>
        {
            if (_busy) return;
            CloseRoleDialog();
            await EnterAsync(room);
        };
        playerCard.MouseEnter += (_, _) => playerCard.Background = Ui.Br("#272338");
        playerCard.MouseLeave += (_, _) => playerCard.Background = Ui.Br("#201E2B");
        if (canMaster)
        {
            masterCard.MouseEnter += (_, _) => masterCard.Background = Ui.Br("#2A2519");
            masterCard.MouseLeave += (_, _) => masterCard.Background = Ui.Br("#23201A");
        }

        var cards = new Grid { Margin = new Thickness(24, 0, 24, 0) };
        cards.ColumnDefinitions.Add(new ColumnDefinition());
        cards.ColumnDefinitions.Add(new ColumnDefinition());
        Grid.SetColumn(masterCard, 0);
        Grid.SetColumn(playerCard, 1);
        cards.Children.Add(masterCard);
        cards.Children.Add(playerCard);

        var roleFoot = Ui.Txt("Роль можно сменить в любой момент кнопкой «Сменить роль» в верхней панели приложения.", 11.8, Ui.Muted, false, true);
        roleFoot.Margin = new Thickness(24, 14, 24, 16);
        var cancel = Ui.Btn("Отмена", (_, _) => CloseRoleDialog(), false, true);
        cancel.Margin = new Thickness(24, 13, 24, 14);
        cancel.HorizontalAlignment = HorizontalAlignment.Left;

        var topBorder = new Border { Child = titleBar, BorderBrush = Ui.Br("#3A3A42"), BorderThickness = new Thickness(0, 0, 0, 1) };
        var bottomBorder = new Border { Child = cancel, BorderBrush = Ui.Br("#3A3A42"), BorderThickness = new Thickness(0, 1, 0, 0) };
        var bodyStack = new StackPanel();
        bodyStack.Children.Add(topBorder);
        bodyStack.Children.Add(note);
        bodyStack.Children.Add(cards);
        bodyStack.Children.Add(errorText);
        bodyStack.Children.Add(roleFoot);
        bodyStack.Children.Add(bottomBorder);

        var modal = new Border
        {
            Child = bodyStack,
            Width = 760,
            MaxHeight = 720,
            Background = Ui.Br("#1A1A1C"),
            BorderBrush = Ui.Br("#55555E"),
            BorderThickness = new Thickness(1),
            CornerRadius = new CornerRadius(7),
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center,
            Effect = new System.Windows.Media.Effects.DropShadowEffect { BlurRadius = 40, ShadowDepth = 10, Direction = 270, Opacity = 0.55, Color = Colors.Black }
        };
        _modalHost.Children.Clear();
        _modalHost.Children.Add(modal);
        _modalHost.Visibility = Visibility.Visible;
    }

    private static void ToastRole(TextBlock errorText, string message)
    {
        errorText.Text = message;
        errorText.Visibility = Visibility.Visible;
    }

    private void SetBusy(bool busy)
    {
        _busy = busy;
        foreach (var b in _actions) b.IsEnabled = !busy;
        _inviteBox.IsEnabled = !busy;
    }

    private async Task JoinAsync()
    {
        if (_busy) return;
        var code = _inviteBox.Text.Trim();
        if (code.Length == 0) { ShowMessage("Введите код приглашения."); return; }
        ShowMessage(null);
        SetBusy(true);
        try
        {
            var res = await _api.JoinRoomAsync(code);
            await _api.RefreshMeAsync();
            _inviteBox.Text = "";
            RenderRooms();
            ShowMessage(null);
            var note = Ui.Txt("Вы вступили в комнату «" + Jx.S(Jx.O(res["room"])["name"], code) + "». Теперь можно войти в неё как игрок.", 12.5, "#C6F3D5");
            _messageBox.Background = Ui.Br("#182A22");
            _messageBox.BorderBrush = Ui.Br("#2F624B");
            _messageText.Foreground = Ui.Br("#C6F3D5");
            _messageText.Text = note.Text;
            _messageBox.Visibility = Visibility.Visible;
        }
        catch (ApiException ex) { ShowError(ex.Message); }
        catch (Exception ex) { ShowError("Не удалось вступить: " + ex.Message); }
        finally { SetBusy(false); }
    }

    private void ShowError(string message)
    {
        _messageBox.Background = Ui.Br("#2C1D23");
        _messageBox.BorderBrush = Ui.Br("#5D3341");
        _messageText.Foreground = Ui.Br("#FFD2D9");
        ShowMessage(message);
    }

    private async Task EnterAsync(JsonObject room)
    {
        if (_busy) return;
        ShowMessage(null);
        SetBusy(true);
        try
        {
            var roomId = Jx.S(room["id"]);
            var res = await _api.ChoosePlayerRoleAsync(roomId);
            if (Jx.B(res["needsCharacter"]))
            {
                NeedsCharacter?.Invoke(room);
                return;
            }
            if (string.IsNullOrEmpty(_api.RoomId) || _api.Role != "player")
                throw new ApiException(0, "Сервер не подтвердил вход в комнату как игрок.");
            Entered?.Invoke(room);
        }
        catch (ApiException ex) { ShowError(ex.Message); }
        catch (Exception ex) { ShowError("Не удалось войти в комнату: " + ex.Message); }
        finally { SetBusy(false); }
    }
}
