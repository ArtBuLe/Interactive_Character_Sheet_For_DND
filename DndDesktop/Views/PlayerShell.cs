using System.Text.Json.Nodes;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Threading;
using DndDesktop.Services;

namespace DndDesktop.Views;





public sealed partial class PlayerShell : UserControl
{
    private readonly DndApiClient _api;
    private readonly string _roomId;
    private JsonObject _state;
    private int _version;
    private string? _charId;
    private string _tab = "sheet";
    private readonly ContentControl _content = new();
    private readonly Dictionary<string, Button> _navButtons = new();
    private readonly TextBlock _saveStatus = Ui.Txt("Сохранено в БД ✓", 11.5, Ui.Green);
    private readonly Border _toast;
    private readonly TextBlock _toastText;
    private readonly DispatcherTimer _toastTimer = new() { Interval = TimeSpan.FromSeconds(3.8) };
    private readonly DispatcherTimer _saveTimer = new() { Interval = TimeSpan.FromMilliseconds(450) };
    private readonly DispatcherTimer _pollTimer = new() { Interval = TimeSpan.FromSeconds(3) };
    private bool _dirty;
    private bool _saving;
    private bool _polling;
    private bool _closed;
    private int _editFocus;

    public event Action? SettingsRequested;
    public event Action? LogoutRequested;
    public event Action? RoomsRequested;

    private static readonly (string Key, string Title)[] Tabs =
    {
        ("sheet", "Лист"),
        ("party", "Отряд"),
        ("quests", "Квесты"),
        ("combat", "Бой"),
        ("factions", "Фракции"),
        ("shop", "Лавка"),
        ("changelog", "Журнал"),
        ("dice", "Кубы")
    };

    public PlayerShell(DndApiClient api, JsonObject stateResponse)
    {
        _api = api;
        _roomId = api.RoomId ?? throw new InvalidOperationException("Не выбрана комната.");
        _version = Jx.I(stateResponse["version"]);
        _state = stateResponse["state"] is JsonObject st ? (JsonObject)st.DeepClone() : new JsonObject();
        _charId = api.CharacterId;
        if (string.IsNullOrEmpty(_charId))
        {
            _charId = Jx.S(stateResponse["charId"]) is { Length: > 0 } cid ? cid : Jx.S(Jx.O(_state["session"])["characterId"]) is { Length: > 0 } cid2 ? cid2 : null;
        }
        if (string.IsNullOrEmpty(_charId))
            _charId = OwnCharOrNull()?["id"]?.GetValue<string>();

        _toastText = Ui.Txt("", 12.5, "#F0EDF8", false, true);
        _toast = new Border
        {
            Child = _toastText,
            Background = Ui.Br("#272333"),
            BorderBrush = Ui.Br("#51477D"),
            BorderThickness = new Thickness(1),
            CornerRadius = new CornerRadius(9),
            Padding = new Thickness(16, 9, 16, 9),
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Top,
            Margin = new Thickness(0, 70, 0, 0),
            Visibility = Visibility.Collapsed,
            IsHitTestVisible = false
        };
        _toast.SetValue(Panel.ZIndexProperty, 100);

        var root = new Grid { Background = Ui.PaperBrush };
        root.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        root.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        var top = BuildToolbar();
        Grid.SetRow(top, 0);
        root.Children.Add(top);
        _content.Background = Brushes.Transparent;
        Grid.SetRow(_content, 1);
        root.Children.Add(_content);
        root.Children.Add(_toast);
        Content = root;

        _saveTimer.Tick += async (_, _) => { _saveTimer.Stop(); await SaveNowAsync(); };
        _pollTimer.Tick += async (_, _) => await PollAsync();
        _toastTimer.Tick += (_, _) => { _toastTimer.Stop(); _toast.Visibility = Visibility.Collapsed; };
        Loaded += (_, _) => { _pollTimer.Start(); UpdateNavStyles(); RenderCurrent(); };
        Unloaded += (_, _) => DisposeShell();
    }

    public void DisposeShell()
    {
        _closed = true;
        _saveTimer.Stop();
        _pollTimer.Stop();
        _toastTimer.Stop();
    }



    private string RoomId => _roomId;
    private JsonObject? OwnCharOrNull()
    {
        var chars = Jx.A(_state["chars"]);
        if (!string.IsNullOrEmpty(_charId))
        {
            var own = chars.OfType<JsonObject>().FirstOrDefault(c => Jx.S(c["id"]) == _charId);
            if (own != null) return own;
        }
        return chars.OfType<JsonObject>().FirstOrDefault();
    }

    private JsonObject OwnChar => OwnCharOrNull() ?? new JsonObject();
    private bool CanEditSheet => Jx.B(OwnChar["editAllowed"], true);
    private JsonObject Combat => _state["combat"] as JsonObject ?? new JsonObject();
    private JsonObject RoomInfo => _state["rooms"] is JsonArray rooms ? rooms.OfType<JsonObject>().FirstOrDefault() ?? new JsonObject() : new JsonObject();

    private static string Str(JsonNode? n, string fallback = "") => Jx.S(n, fallback);



    private UIElement BuildToolbar()
    {
        var mark = new Border
        {
            Width = 34, Height = 34, CornerRadius = new CornerRadius(9),
            Background = Ui.Br("#2B2840"), BorderBrush = Ui.Br("#4D4677"), BorderThickness = new Thickness(1),
            Child = new TextBlock { Text = "D20", Foreground = Ui.Br("#C5BAFA"), FontWeight = FontWeights.Bold, FontSize = 10, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center }
        };
        var brand = Ui.HStack(mark, Ui.VStack(Ui.Txt("Dungeon Master Short", 16, "#F3F1FA", true, false, "Georgia"), Ui.Txt("D&D 2024 · панель игрока", 10.5, Ui.Muted)));
        ((FrameworkElement)brand.Children[1]).Margin = new Thickness(10, 0, 0, 0);
        brand.Margin = new Thickness(0, 0, 18, 0);

        var nav = new WrapPanel { VerticalAlignment = VerticalAlignment.Center };
        foreach (var (key, title) in Tabs)
        {
            var tab = key;
            var button = Ui.Btn(title, async (_, _) => await SwitchTabAsync(tab), key == _tab, true);
            button.Margin = new Thickness(0, 3, 6, 3);
            _navButtons[key] = button;
            nav.Children.Add(button);
        }

        if (_navButtons.TryGetValue("dice", out var diceButton))
        {
            nav.Children.Remove(diceButton);
            nav.Children.Add(diceButton);
        }

        var serverButton = Ui.Btn("Сервер", (_, _) => SettingsRequested?.Invoke(), false, true);
        serverButton.Margin = new Thickness(6, 3, 0, 3);
        var roomsButton = Ui.Btn("К комнатам", async (_, _) => { await FlushAsync(); RoomsRequested?.Invoke(); }, false, true);
        roomsButton.Margin = new Thickness(6, 3, 0, 3);
        var logout = Ui.Btn("Выйти", async (_, _) =>
        {
            await FlushAsync();
            LogoutRequested?.Invoke();
        }, false, true);
        logout.Margin = new Thickness(6, 3, 0, 3);
        _saveStatus.Margin = new Thickness(8, 0, 6, 0);
        _saveStatus.VerticalAlignment = VerticalAlignment.Center;

        var right = new WrapPanel { HorizontalAlignment = HorizontalAlignment.Right, VerticalAlignment = VerticalAlignment.Center };
        right.Children.Add(_saveStatus);
        right.Children.Add(serverButton);
        right.Children.Add(roomsButton);
        right.Children.Add(logout);

        var line = new Grid { Margin = new Thickness(22, 11, 22, 9) };
        line.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        line.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        line.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        Grid.SetColumn(brand, 0);
        Grid.SetColumn(nav, 1);
        Grid.SetColumn(right, 2);
        line.Children.Add(brand);
        line.Children.Add(nav);
        line.Children.Add(right);

        var user = _api.User;
        var who = Ui.Label(Jx.S(user?["displayName"], Jx.S(user?["username"], "Игрок")) + " · " + Jx.S(RoomInfo["name"], Jx.S(RoomInfo["name"], "комната")), Ui.Faint, 10);
        who.Margin = new Thickness(4, 0, 0, 0);

        var stack = new StackPanel();
        stack.Children.Add(line);
        var sub = new Border
        {
            Child = Ui.HStack(Ui.Txt("●  Вы вошли как игрок", 10.5, Ui.AccentSoft), who),
            BorderBrush = Ui.Br("#28282D"), BorderThickness = new Thickness(0, 1, 0, 0),
            Padding = new Thickness(26, 6, 22, 6), Background = Ui.Br("#151518")
        };
        stack.Children.Add(sub);
        return new Border { Child = stack, Background = Ui.Br("#151518"), BorderBrush = Ui.Br("#2B2B30"), BorderThickness = new Thickness(0, 0, 0, 1) };
    }

    private void UpdateNavStyles()
    {
        foreach (var (key, button) in _navButtons)
        {
            var active = key == _tab;
            var resourceKey = active ? "PrimaryButton" : "GhostButton";
            if ((Application.Current?.MainWindow?.TryFindResource(resourceKey) ?? Application.Current?.TryFindResource(resourceKey)) is Style style)
                button.Style = style;
            button.Padding = new Thickness(11, 6, 11, 6);
            button.FontSize = 12;
            button.FontWeight = active ? FontWeights.SemiBold : FontWeights.Normal;
        }
    }

    private void Toast(string message, bool error = false)
    {
        _toastText.Text = message;
        _toast.Background = Ui.Br(error ? "#301E25" : "#272333");
        _toast.BorderBrush = Ui.Br(error ? "#713A4A" : "#51477D");
        _toastText.Foreground = Ui.Br(error ? "#FFD2D9" : "#F0EDF8");
        _toast.Visibility = Visibility.Visible;
        _toastTimer.Stop();
        _toastTimer.Start();
    }

    private void SetSaveStatus(string text, string color)
    {
        _saveStatus.Text = text;
        _saveStatus.Foreground = Ui.Br(color);
    }

    private void MarkDirty()
    {
        if (_closed) return;
        _dirty = true;
        SetSaveStatus("Есть несохранённые изменения…", Ui.Gold);
        _saveTimer.Stop();
        _saveTimer.Interval = TimeSpan.FromMilliseconds(450);
        _saveTimer.Start();
    }

    public async Task FlushAsync()
    {
        _saveTimer.Stop();
        if (_dirty) await SaveNowAsync();
    }

    private async Task SaveNowAsync()
    {
        if (_closed || _saving || !_dirty) return;
        _saving = true;
        _dirty = false;
        SetSaveStatus("Сохранение в БД…", Ui.Gold);
        var snapshot = (JsonObject)_state.DeepClone();
        var versionAtStart = _version;
        try
        {
            var res = await _api.SaveStateAsync(_roomId, snapshot, versionAtStart);
            _version = Jx.I(res["version"], versionAtStart);
            if (!_dirty && res["state"] is JsonObject serverState)
            {
                foreach (var key in new[] { "void", "diceLog", "progress", "shopClock", "gameDay" })
                    if (serverState.ContainsKey(key)) _state[key] = serverState[key]?.DeepClone();
            }
            if (!_dirty) SetSaveStatus("Сохранено в БД ✓", Ui.Green);
        }
        catch (ApiException ex) when (ex.Status == 409 && ex.Payload?["state"] is JsonObject latest)
        {
            _version = Jx.I(ex.Payload["version"], versionAtStart);
            if (!_dirty)
            {
                _state = (JsonObject)latest.DeepClone();
                RefreshActive();
                SetSaveStatus("Синхронизировано с БД ✓", Ui.Green);
                Toast("На сервере есть более свежие данные — они загружены.");
            }
            else
            {
                _dirty = true;
            }
        }
        catch (ApiException ex) when (ex.Status == 401 || ex.Status == 403)
        {
            _dirty = true;
            SetSaveStatus("Ошибка сохранения — нет прав", Ui.Red);
            Toast("Сервер отклонил сохранение: " + ex.Message, true);
        }
        catch (Exception ex)
        {
            _dirty = true;
            SetSaveStatus("Ошибка сохранения — повторим", Ui.Red);
            Toast("Не удалось сохранить в БД: " + ex.Message, true);
        }
        finally
        {
            _saving = false;
            if (_dirty && !_closed)
            {
                _saveTimer.Stop();
                _saveTimer.Interval = TimeSpan.FromMilliseconds(900);
                _saveTimer.Start();
            }
        }
    }

    private async Task PollAsync()
    {
        if (_closed || _polling || _saving || _dirty || _editFocus > 0 || _api.Role != "player") return;
        _polling = true;
        try
        {
            var res = await _api.GetStateAsync(_roomId);
            var remoteVersion = Jx.I(res["version"], _version);
            if (remoteVersion > _version && !_dirty && !_saving && _editFocus == 0 && res["state"] is JsonObject st)
            {
                _version = remoteVersion;
                _state = (JsonObject)st.DeepClone();
                RefreshActive();
                SetSaveStatus("Сохранено в БД ✓", Ui.Green);
            }
        }
        catch (ApiException ex) when (ex.Status == 401 || ex.Status == 403)
        {
            Toast("Сессия истекла — войдите снова.", true);
            _pollTimer.Stop();
            LogoutRequested?.Invoke();
        }
        catch
        {

            SetSaveStatus("Сервер недоступен — повторяем…", Ui.Red);
        }
        finally { _polling = false; }
    }

    private async Task SwitchTabAsync(string tab)
    {
        if (_editFocus > 0) await FlushAsync();
        _tab = tab;
        UpdateNavStyles();
        RenderCurrent();
    }

    private void RefreshActive()
    {
        RenderCurrent();
    }

    private void RenderCurrent()
    {
        if (_closed) return;
        UIElement view = _tab switch
        {
            "sheet" => BuildSheet(),
            "party" => BuildParty(),
            "quests" => BuildQuests(),
            "combat" => BuildCombat(),
            "factions" => BuildFactions(),
            "shop" => BuildShop(),
            "changelog" => BuildChangelog(),
            "dice" => BuildDice(),
            _ => BuildSheet()
        };
        _content.Content = view;
        if (_tab == "changelog" && !_changelogLoaded) _ = LoadChangelogAsync();
    }



    private bool _suppressEvents;

    private TextBox Edit(string value, Action<string> apply, bool multiline = false, bool readOnly = false, double minHeight = 0, double width = double.NaN)
    {
        var box = Ui.Input(value, width, multiline, readOnly, minHeight);
        if (readOnly) return box;

        box.GotKeyboardFocus += (_, _) => _editFocus++;
        box.LostKeyboardFocus += (_, _) => { _editFocus = Math.Max(0, _editFocus - 1); };
        box.TextChanged += (_, _) =>
        {
            if (_suppressEvents) return;
            apply(box.Text);
            MarkDirty();
        };
        return box;
    }

    private TextBox EditNumber(JsonObject obj, string key, bool readOnly = false, double width = 88, int min = int.MinValue, int max = int.MaxValue)
    {
        var box = Ui.Input(Jx.I(obj[key]).ToString(), width, false, readOnly);
        box.TextAlignment = TextAlignment.Right;
        if (readOnly) return box;
        box.GotKeyboardFocus += (_, _) => _editFocus++;
        box.LostKeyboardFocus += (_, _) => { _editFocus = Math.Max(0, _editFocus - 1); };
        box.TextChanged += (_, _) =>
        {
            if (_suppressEvents) return;
            if (!int.TryParse(box.Text.Trim(), out var value)) return;
            value = Math.Clamp(value, min, max);
            obj[key] = value;
            MarkDirty();
        };
        return box;
    }
}
