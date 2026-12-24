using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using DndDesktop.Services;

namespace DndDesktop.Views;


public sealed class LoginView : UserControl
{
    private readonly DndApiClient _api;
    private readonly StackPanel _formHost = new();
    private readonly Border _errorBox;
    private readonly TextBlock _errorText;
    private readonly List<Button> _actions = new();
    private bool _registerMode;
    private bool _busy;
    private TextBox? _username;
    private PasswordBox? _password;
    private TextBox? _displayName;
    private Button? _submitButton;

    public event Action? LoggedIn;
    public event Action? SettingsRequested;

    public LoginView(DndApiClient api)
    {
        _api = api;
        _errorText = Ui.Txt("", 12.5, "#FFD2D9", false, true);
        _errorBox = new Border
        {
            Child = _errorText,
            Background = Ui.Br("#2C1D23"),
            BorderBrush = Ui.Br("#5D3341"),
            BorderThickness = new Thickness(1),
            CornerRadius = new CornerRadius(8),
            Padding = new Thickness(12, 9, 12, 9),
            Margin = new Thickness(0, 0, 0, 14),
            Visibility = Visibility.Collapsed
        };

        var root = new Grid();
        var gradient = new LinearGradientBrush
        {
            StartPoint = new Point(0, 0),
            EndPoint = new Point(1, 1)
        };
        gradient.GradientStops.Add(new GradientStop((Color)ColorConverter.ConvertFromString("#1D1B28"), 0));
        gradient.GradientStops.Add(new GradientStop((Color)ColorConverter.ConvertFromString("#151519"), 0.48));
        gradient.GradientStops.Add(new GradientStop((Color)ColorConverter.ConvertFromString("#17151E"), 1));
        root.Background = gradient;

        var page = new Grid { Margin = new Thickness(40, 28, 40, 24), MaxWidth = 1120 };
        page.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        page.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        page.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });


        var brand = Ui.HStack(
            new Border
            {
                Width = 38, Height = 38, CornerRadius = new CornerRadius(10),
                Background = Ui.Br("#2B2840"), BorderBrush = Ui.Br("#4D4677"), BorderThickness = new Thickness(1),
                Child = new TextBlock { Text = "D20", Foreground = Ui.Br("#C5BAFA"), FontWeight = FontWeights.Bold, FontSize = 11, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center }
            },
            Ui.VStack(Ui.Txt("Dungeon Master Short", 17, "#F3F1FA", true), Ui.Txt("D&D 2024 · интерфейс игрока", 11.5, "#898794")));
        ((FrameworkElement)brand.Children[1]).Margin = new Thickness(12, 0, 0, 0);
        DockPanel.SetDock(brand, Dock.Left);

        var changeServer = Ui.Btn("Сменить сервер", (_, _) => SettingsRequested?.Invoke(), false, true);
        DockPanel.SetDock(changeServer, Dock.Right);
        var serverPill = Ui.Badge("●  " + new Uri(_api.BaseUrl).Authority, "#C6F3D5", "#1A2A23", "#2F624B");
        serverPill.Margin = new Thickness(0, 0, 10, 0);
        DockPanel.SetDock(serverPill, Dock.Right);
        var header = new DockPanel { LastChildFill = false };
        header.Children.Add(brand);
        header.Children.Add(changeServer);
        header.Children.Add(serverPill);
        Grid.SetRow(header, 0);
        page.Children.Add(header);


        var kicker = Ui.Label("Подключение установлено", Ui.Accent, 10.5);
        var title = Ui.Heading("Вход в игру", 34);
        title.Margin = new Thickness(0, 8, 0, 0);
        var lead = Ui.Txt("Войдите аккаунтом игрока или зарегистрируйтесь. Аккаунт, персонажи, инвентарь, квесты и броски сохраняются в базе данных сервера.", 13, "#A8A6B4", false, true);
        lead.LineHeight = 20;
        lead.Margin = new Thickness(0, 9, 0, 0);

        var card = Ui.Card(Ui.VStack(kicker, title, lead, Ui.Divider(18), _errorBox, _formHost), 32, "#1C1C20", "#31313A", 18);
        card.MaxWidth = 590;
        card.HorizontalAlignment = HorizontalAlignment.Center;
        card.VerticalAlignment = VerticalAlignment.Center;
        card.Effect = new System.Windows.Media.Effects.DropShadowEffect { BlurRadius = 32, ShadowDepth = 8, Direction = 270, Opacity = 0.33, Color = Colors.Black };
        card.Margin = new Thickness(0, 20, 0, 20);
        Grid.SetRow(card, 1);
        page.Children.Add(card);

        var footer = new Grid();
        footer.Children.Add(Ui.Txt("Dungeon Master Short · панель игрока", 11.5, "#777584"));
        var dataNote = Ui.Txt("●  Данные сохраняются в SQLite на сервере", 11.5, "#8D8B99");
        dataNote.HorizontalAlignment = HorizontalAlignment.Right;
        footer.Children.Add(dataNote);
        Grid.SetRow(footer, 2);
        page.Children.Add(footer);

        root.Children.Add(page);
        Content = root;
        RenderForm();
    }

    private void ShowError(string? message)
    {
        _errorBox.Visibility = string.IsNullOrWhiteSpace(message) ? Visibility.Collapsed : Visibility.Visible;
        _errorText.Text = message ?? "";
    }

    private void RenderForm()
    {
        _formHost.Children.Clear();
        _actions.Clear();
        _submitButton = null;

        var tabs = Ui.HStack(
            Ui.Btn("Войти", (_, _) => SwitchMode(false), !_registerMode),
            Ui.Btn("Регистрация", (_, _) => SwitchMode(true), _registerMode));
        ((FrameworkElement)tabs.Children[1]).Margin = new Thickness(8, 0, 0, 0);
        _actions.Add((Button)tabs.Children[0]);
        _actions.Add((Button)tabs.Children[1]);
        _formHost.Children.Add(tabs);

        var fields = new StackPanel { Margin = new Thickness(0, 18, 0, 0) };
        if (_registerMode)
        {
            _displayName = Ui.Input();
            _displayName.MaxLength = 40;
            fields.Children.Add(WrapField("Как вас зовут за столом", _displayName, "Например, Алекс"));
        }
        _username = Ui.Input();
        _username.MaxLength = 40;
        _password = Ui.Password();
        _password.MaxLength = 80;

        fields.Children.Add(WrapField("Логин", _username, _registerMode ? "латиница, цифры, от 3 символов" : "ваш логин игрока"));
        fields.Children.Add(WrapField("Пароль", _password, _registerMode ? "не короче 4 символов" : "••••••••"));
        _formHost.Children.Add(fields);

        _submitButton = Ui.Btn(_registerMode ? "Создать аккаунт игрока" : "Войти в игру", async (_, _) => await SubmitAsync(), true);
        _submitButton.HorizontalAlignment = HorizontalAlignment.Stretch;
        _submitButton.Padding = new Thickness(18, 12, 18, 12);
        _submitButton.Margin = new Thickness(0, 6, 0, 0);
        _actions.Add(_submitButton);
        _formHost.Children.Add(_submitButton);

        if (!_registerMode)
        {
            var demo = Ui.Btn("Быстрый demo-вход игроком  ·  player", async (_, _) => await DemoAsync(), false);
            demo.HorizontalAlignment = HorizontalAlignment.Stretch;
            demo.Margin = new Thickness(0, 10, 0, 0);
            _actions.Add(demo);
            _formHost.Children.Add(demo);
        }

        var note = Ui.Txt(_registerMode
            ? "Регистрация создаёт аккаунт игрока. После неё вступите в комнату по коду приглашения от мастера."
            : "Демо-доступ игрока: player / player123. После входа откроется зал комнат, где можно выбрать героя.",
            11.5, "#8E8C9B", false, true);
        note.Margin = new Thickness(0, 15, 0, 0);
        note.LineHeight = 18;
        _formHost.Children.Add(note);

        if (_busy) SetBusy(true);
    }

    private static StackPanel WrapField(string label, Control input, string placeholderHint)
    {
        var panel = new StackPanel { Margin = new Thickness(0, 0, 0, 13) };
        panel.Children.Add(Ui.Label(label));
        var host = new Grid();
        input.Margin = new Thickness(0, 6, 0, 0);
        host.Children.Add(input);
        if (input is TextBox tb)
        {
            var hint = Ui.Txt(placeholderHint, 12.5, "#6F6D7C");
            hint.Margin = new Thickness(10, 0, 0, 0);
            hint.IsHitTestVisible = false;
            host.Children.Add(hint);
            tb.TextChanged += (_, _) => hint.Visibility = string.IsNullOrEmpty(tb.Text) ? Visibility.Visible : Visibility.Collapsed;
            hint.Visibility = string.IsNullOrEmpty(tb.Text) ? Visibility.Visible : Visibility.Collapsed;
        }
        else if (input is PasswordBox pb)
        {
            var hint = Ui.Txt(placeholderHint, 12.5, "#6F6D7C");
            hint.Margin = new Thickness(10, 0, 0, 0);
            hint.IsHitTestVisible = false;
            host.Children.Add(hint);
            pb.PasswordChanged += (_, _) => hint.Visibility = string.IsNullOrEmpty(pb.Password) ? Visibility.Visible : Visibility.Collapsed;
            hint.Visibility = string.IsNullOrEmpty(pb.Password) ? Visibility.Visible : Visibility.Collapsed;
        }
        panel.Children.Add(host);
        return panel;
    }

    private void SwitchMode(bool register)
    {
        if (_busy || _registerMode == register) return;
        _registerMode = register;
        ShowError(null);
        RenderForm();
        _username?.Focus();
    }

    private void SetBusy(bool busy)
    {
        _busy = busy;
        foreach (var b in _actions) b.IsEnabled = !busy;
        if (_submitButton != null) _submitButton.Content = busy ? "Подключение…" : (_registerMode ? "Создать аккаунт игрока" : "Войти в игру");
    }

    private async Task SubmitAsync()
    {
        if (_busy) return;
        var username = _username?.Text.Trim() ?? "";
        var password = _password?.Password ?? "";
        if (!_registerMode)
        {
            if (username.Length == 0 || password.Length == 0) { ShowError("Введите логин и пароль."); return; }
        }
        else
        {
            var displayName = _displayName?.Text.Trim() ?? "";
            if (displayName.Length == 0) { ShowError("Введите имя, которым вас называть за столом."); return; }
            if (username.Length < 3) { ShowError("Логин должен быть не короче 3 символов."); return; }
            if (password.Length < 4) { ShowError("Пароль должен быть не короче 4 символов."); return; }
        }
        ShowError(null);
        SetBusy(true);
        try
        {
            if (_registerMode)
                await _api.RegisterAsync(username, password, _displayName?.Text.Trim() ?? username);
            else
                await _api.LoginAsync(username, password);
            _busy = false;
            LoggedIn?.Invoke();
        }
        catch (ApiException ex) { ShowError(ex.Message); SetBusy(false); }
        catch (Exception ex) { ShowError("Ошибка входа: " + ex.Message); SetBusy(false); }
    }

    private async Task DemoAsync()
    {
        if (_busy) return;
        ShowError(null);
        SetBusy(true);
        try
        {
            await _api.DemoPlayerAsync();
            _busy = false;
            LoggedIn?.Invoke();
        }
        catch (ApiException ex) { ShowError(ex.Message); SetBusy(false); }
        catch (Exception ex) { ShowError("Ошибка входа: " + ex.Message); SetBusy(false); }
    }
}
