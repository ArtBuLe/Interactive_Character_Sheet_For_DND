using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;

namespace DndDesktop.Views;


public static class Ui
{
    public const string Bg = "#181818";
    public const string BgDeep = "#121214";
    public const string Panel = "#1C1C1E";
    public const string PanelAlt = "#212124";
    public const string Field = "#232325";
    public const string Edge = "#303036";
    public const string EdgeSoft = "#29292C";
    public const string Accent = "#A495F1";
    public const string AccentSoft = "#C4BAFA";
    public const string Text = "#ECEBF3";
    public const string Muted = "#9896A6";
    public const string Faint = "#777584";
    public const string Gold = "#E4C26A";
    public const string Green = "#75D6A0";
    public const string Red = "#FF929D";
    public const string Blue = "#7DC8F5";

    public static SolidColorBrush Br(string hex)
    {
        var brush = new SolidColorBrush((Color)ColorConverter.ConvertFromString(hex));
        brush.Freeze();
        return brush;
    }

    private static Brush? _paper;


    public static Brush PaperBrush => _paper ??= CreatePaper();

    private static Brush? _gridNotes;

    public static Brush GridNoteBrush => _gridNotes ??= CreateGridNotes();

    private static Brush CreatePaper()
    {
        var group = new DrawingGroup();
        group.Children.Add(new GeometryDrawing(Br("#181818"), null, new RectangleGeometry(new Rect(0, 0, 24, 24))));
        var lines = new GeometryGroup();
        lines.Children.Add(new LineGeometry(new Point(0, 24), new Point(24, 24)));
        lines.Children.Add(new LineGeometry(new Point(24, 0), new Point(24, 24)));
        lines.Freeze();
        var pen = new Pen(Br("#222227"), 0.7);
        pen.Freeze();
        group.Children.Add(new GeometryDrawing(null, pen, lines));
        group.Freeze();
        var brush = new DrawingBrush(group)
        {
            TileMode = TileMode.Tile,
            Viewport = new Rect(0, 0, 24, 24),
            ViewportUnits = BrushMappingMode.Absolute,
            Stretch = Stretch.None
        };
        brush.Freeze();
        return brush;
    }

    private static Brush CreateGridNotes()
    {
        const double w = 18, h = 16;
        var group = new DrawingGroup();
        group.Children.Add(new GeometryDrawing(Br("#1F1F22"), null, new RectangleGeometry(new Rect(0, 0, w, h))));
        var lines = new GeometryGroup();
        lines.Children.Add(new LineGeometry(new Point(0, h - 0.5), new Point(w, h - 0.5)));
        lines.Children.Add(new LineGeometry(new Point(w - 0.5, 0), new Point(w - 0.5, h)));
        lines.Freeze();
        var pen = new Pen(Br("#2C2C31"), 0.7);
        pen.Freeze();
        group.Children.Add(new GeometryDrawing(null, pen, lines));
        group.Freeze();
        var brush = new DrawingBrush(group) { TileMode = TileMode.Tile, Viewport = new Rect(0, 0, w, h), ViewportUnits = BrushMappingMode.Absolute, Stretch = Stretch.None };
        brush.Freeze();
        return brush;
    }

    public static TextBlock Txt(string text, double size = 13, string color = Text, bool bold = false, bool wrap = false, string? family = null)
    {
        var tb = new TextBlock
        {
            Text = text,
            FontSize = size,
            Foreground = Br(color),
            TextWrapping = wrap ? TextWrapping.Wrap : TextWrapping.NoWrap,
            VerticalAlignment = VerticalAlignment.Center
        };
        if (bold) tb.FontWeight = FontWeights.SemiBold;
        if (family != null) tb.FontFamily = new FontFamily(family);
        return tb;
    }

    public static TextBlock Heading(string text, double size = 28) =>
        Txt(text, size, "#F6F4FC", false, false, "Georgia");


    public static Grid OrnamentHeading(string title, double size = 31, double lineOpacity = 1)
    {
        var grid = new Grid { Margin = new Thickness(0, 2, 0, 0) };
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        var left = new Border { Height = 1, Background = Br("#34343A"), VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(0, 5, 22, 0) };
        var right = new Border { Height = 1, Background = Br("#34343A"), VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(22, 5, 0, 0) };
        var text = Heading(title, size);
        text.HorizontalAlignment = HorizontalAlignment.Center;
        Grid.SetColumn(left, 0);
        Grid.SetColumn(text, 1);
        Grid.SetColumn(right, 2);
        grid.Children.Add(left);
        grid.Children.Add(text);
        grid.Children.Add(right);
        return grid;
    }

    public static TextBlock Label(string text, string color = Muted, double size = 10.5)
    {
        var tb = Txt(text.ToUpperInvariant(), size, color, true);
        return tb;
    }

    public static Border Card(UIElement child, double padding = 16, string background = Panel, string border = Edge, double radius = 12, Thickness? margin = null)
    {
        return new Border
        {
            Child = child,
            Padding = new Thickness(padding),
            Background = Br(background),
            BorderBrush = Br(border),
            BorderThickness = new Thickness(1),
            CornerRadius = new CornerRadius(radius),
            Margin = margin ?? new Thickness(0)
        };
    }

    public static Border Badge(string text, string foreground = AccentSoft, string background = "#29243B", string border = "#443D63")
    {
        return new Border
        {
            Child = Txt(text, 10.5, foreground, true),
            Background = Br(background),
            BorderBrush = Br(border),
            BorderThickness = new Thickness(1),
            CornerRadius = new CornerRadius(10),
            Padding = new Thickness(9, 3, 9, 3),
            HorizontalAlignment = HorizontalAlignment.Left,
            VerticalAlignment = VerticalAlignment.Center
        };
    }

    public static Border Divider(double topBottom = 10)
    {
        return new Border { Height = 1, Background = Br(EdgeSoft), Margin = new Thickness(0, topBottom, 0, topBottom) };
    }

    public static Button Btn(string text, RoutedEventHandler click, bool primary = false, bool small = false)
    {
        var button = new Button
        {
            Content = text,
            Cursor = Cursors.Hand,
            FocusVisualStyle = null,
            VerticalAlignment = VerticalAlignment.Center
        };
        var key = primary ? "PrimaryButton" : "GhostButton";
        if ((Application.Current?.MainWindow?.TryFindResource(key) ?? Application.Current?.TryFindResource(key)) is Style style) button.Style = style;
        if (small)
        {
            button.Padding = new Thickness(10, 6, 10, 6);
            button.FontSize = 12;
        }
        button.Click += click;
        return button;
    }

    public static TextBox Input(string value = "", double width = double.NaN, bool multiline = false, bool readOnly = false, double minHeight = 0)
    {
        var box = new TextBox
        {
            Text = value ?? "",
            Style = Application.Current?.TryFindResource("NativeInput") as Style,
            AcceptsReturn = multiline,
            TextWrapping = multiline ? TextWrapping.Wrap : TextWrapping.NoWrap,
            VerticalScrollBarVisibility = multiline ? ScrollBarVisibility.Auto : ScrollBarVisibility.Disabled,
            IsReadOnly = readOnly,
            VerticalContentAlignment = multiline ? VerticalAlignment.Top : VerticalAlignment.Center
        };
        if (!double.IsNaN(width)) box.Width = width;
        if (minHeight > 0) box.MinHeight = minHeight;
        if (multiline) box.Background = GridNoteBrush;
        if (readOnly)
        {
            box.Background = Br("#18181B");
            box.Foreground = Br("#B8B6C5");
        }
        return box;
    }

    public static PasswordBox Password(string value = "")
    {
        return new PasswordBox
        {
            Password = value,
            Style = Application.Current?.TryFindResource("NativePassword") as Style
        };
    }

    public static StackPanel VStack(params UIElement[] children) => Stack(Orientation.Vertical, 0, children);
    public static StackPanel HStack(params UIElement[] children) => Stack(Orientation.Horizontal, 0, children);

    public static StackPanel Stack(Orientation orientation, double gap, params UIElement[] children)
    {
        var panel = new StackPanel { Orientation = orientation };
        for (int i = 0; i < children.Length; i++)
        {
            var child = children[i];
            if (child is FrameworkElement fe)
            {
                var m = fe.Margin;
                if (orientation == Orientation.Vertical)
                    fe.Margin = new Thickness(m.Left, m.Top, m.Right, i == children.Length - 1 ? m.Bottom : m.Bottom + gap);
                else
                    fe.Margin = new Thickness(m.Left, m.Top, i == children.Length - 1 ? m.Right : m.Right + gap, m.Bottom);
            }
            panel.Children.Add(child);
        }
        return panel;
    }

    public static StackPanel With(params UIElement[] children)
    {
        var panel = new StackPanel();
        foreach (var c in children) panel.Children.Add(c);
        return panel;
    }

    public static ProgressBar Progress(double value, string color = Accent, double height = 8)
    {
        return new ProgressBar
        {
            Minimum = 0,
            Maximum = 100,
            Value = Math.Clamp(value, 0, 100),
            Height = height,
            Foreground = Br(color),
            Background = Br("#2A2A31"),
            BorderThickness = new Thickness(0)
        };
    }

    public static ScrollViewer Scroll(UIElement content)
    {
        return new ScrollViewer
        {
            Content = content,
            VerticalScrollBarVisibility = ScrollBarVisibility.Auto,
            HorizontalScrollBarVisibility = ScrollBarVisibility.Disabled,
            Background = Brushes.Transparent,
            Padding = new Thickness(0)
        };
    }
}
