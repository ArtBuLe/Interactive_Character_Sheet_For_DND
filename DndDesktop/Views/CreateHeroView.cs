using System.Text.Json.Nodes;
using System.Windows;
using System.Windows.Controls;
using DndDesktop.Services;

namespace DndDesktop.Views;


public sealed class CreateHeroView : UserControl
{
    private readonly DndApiClient _api;
    private readonly JsonObject _room;
    private readonly TextBox _name = Ui.Input();
    private readonly TextBox _className = Ui.Input("Воин");
    private readonly TextBox _race = Ui.Input("Человек");
    private readonly Border _errorBox;
    private readonly TextBlock _errorText;
    private Button? _submit;
    private bool _busy;

    public event Action? Created;
    public event Action? BackRequested;

    public CreateHeroView(DndApiClient api, JsonObject room)
    {
        _api = api;
        _room = room;
        _errorText = Ui.Txt("", 12.5, "#FFD2D9", false, true);
        _errorBox = new Border
        {
            Child = _errorText, Background = Ui.Br("#2C1D23"), BorderBrush = Ui.Br("#5D3341"),
            BorderThickness = new Thickness(1), CornerRadius = new CornerRadius(8),
            Padding = new Thickness(12, 9, 12, 9), Margin = new Thickness(0, 0, 0, 14), Visibility = Visibility.Collapsed
        };

        var root = new Grid { Background = Ui.PaperBrush };
        root.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        root.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        var top = new DockPanel { Margin = new Thickness(32, 22, 32, 0), LastChildFill = false };
        var back = Ui.Btn("← К комнатам", (_, _) => BackRequested?.Invoke(), false, true);
        DockPanel.SetDock(back, Dock.Left);
        var badge = Ui.Badge("●  " + Jx.S(api.User?["displayName"], "Игрок") + " · игрок", "#D8D2FA", "#252238", "#443D63");
        DockPanel.SetDock(badge, Dock.Right);
        top.Children.Add(back);
        top.Children.Add(badge);
        Grid.SetRow(top, 0);
        root.Children.Add(top);

        _name.MaxLength = 60;
        _className.MaxLength = 60;
        _race.MaxLength = 60;

        var body = new StackPanel { MaxWidth = 620, Margin = new Thickness(24, 18, 24, 36), HorizontalAlignment = HorizontalAlignment.Center };
        body.Children.Add(Ui.Label("Шаг 3 · ваш герой", Ui.Accent, 10.5));
        var title = Ui.Heading("Создание персонажа", 32);
        title.Margin = new Thickness(0, 7, 0, 0);
        body.Children.Add(title);
        var roomName = Jx.S(room["name"], "комната");
        var lead = Ui.Txt("Комната «" + roomName + "». У вас ещё нет героя в этой комнате — создайте его. Имя, класс и вид будут сохранены в SQLite комнаты, после чего откроется полный лист персонажа для игры.", 13, "#A8A6B4", false, true);
        lead.LineHeight = 20;
        lead.Margin = new Thickness(0, 10, 0, 0);
        body.Children.Add(lead);

        var inner = new StackPanel();
        inner.Children.Add(_errorBox);
        inner.Children.Add(Field("Имя персонажа", _name, "Например, Айвен Сумрачный"));
        var row = new Grid();
        row.ColumnDefinitions.Add(new ColumnDefinition());
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(14) });
        row.ColumnDefinitions.Add(new ColumnDefinition());
        var cls = Field("Класс", _className, "Воин, волшебница…");
        var race = Field("Вид", _race, "Человек, эльфийка…");
        Grid.SetColumn(cls, 0);
        Grid.SetColumn(race, 2);
        row.Children.Add(cls);
        row.Children.Add(race);
        inner.Children.Add(row);
        var hint = Ui.Txt("Класс и вид можно изменить позже в листе, пока мастер не запретил редактирование. Остальные поля — характеристики, снаряжение и заметки — заполняются уже в полном листе.", 11.5, Ui.Faint, false, true);
        hint.LineHeight = 18;
        hint.Margin = new Thickness(0, 0, 0, 18);
        inner.Children.Add(hint);
        _submit = Ui.Btn("Создать героя и открыть лист", async (_, _) => await SubmitAsync(), true);
        _submit.HorizontalAlignment = HorizontalAlignment.Stretch;
        _submit.Padding = new Thickness(18, 13, 18, 13);
        inner.Children.Add(_submit);
        var card = Ui.Card(inner, 32, "#1C1C20", "#31313A", 18, new Thickness(0, 26, 0, 0));
        body.Children.Add(card);
        var scroll = Ui.Scroll(body);
        Grid.SetRow(scroll, 1);
        root.Children.Add(scroll);
        Content = root;
    }

    private static StackPanel Field(string label, TextBox input, string hint)
    {
        var p = new StackPanel { Margin = new Thickness(0, 0, 0, 16) };
        p.Children.Add(Ui.Label(label));
        input.Margin = new Thickness(0, 6, 0, 0);
        p.Children.Add(input);
        var h = Ui.Txt(hint, 11, Ui.Faint);
        h.Margin = new Thickness(2, 5, 0, 0);
        p.Children.Add(h);
        return p;
    }

    private void ShowError(string? message)
    {
        _errorBox.Visibility = string.IsNullOrWhiteSpace(message) ? Visibility.Collapsed : Visibility.Visible;
        _errorText.Text = message ?? "";
    }

    private async Task SubmitAsync()
    {
        if (_busy) return;
        var name = _name.Text.Trim();
        if (name.Length == 0) { ShowError("Введите имя персонажа."); _name.Focus(); return; }
        var cls = _className.Text.Trim();
        if (cls.Length == 0) cls = "Искатель приключений";
        var race = _race.Text.Trim();
        if (race.Length == 0) race = "Человек";
        ShowError(null);
        _busy = true;
        if (_submit != null) { _submit.IsEnabled = false; _submit.Content = "Создаём героя…"; }
        try
        {
            if (string.IsNullOrEmpty(_api.RoomId)) _api.ApplySession(new JsonObject { ["roomId"] = Jx.S(_room["id"]), ["role"] = "player" });
            var character = await _api.CreateCharacterAsync(Jx.S(_room["id"]), name, cls, race);
            var charId = Jx.S(character["id"]);
            if (charId.Length == 0) throw new ApiException(0, "Сервер не вернул идентификатор созданного героя.");
            var role = await _api.ChoosePlayerRoleAsync(Jx.S(_room["id"]), charId);
            if (Jx.B(role["needsCharacter"]) || _api.Role != "player" || string.IsNullOrEmpty(_api.CharacterId))
                throw new ApiException(0, "Сервер не подтвердил вход в комнату за созданного героя.");
            _busy = false;
            Created?.Invoke();
        }
        catch (ApiException ex) { ShowError(ex.Message); }
        catch (Exception ex) { ShowError("Не удалось создать героя: " + ex.Message); }
        finally
        {
            _busy = false;
            if (_submit != null) { _submit.IsEnabled = true; _submit.Content = "Создать героя и открыть лист"; }
        }
    }
}
