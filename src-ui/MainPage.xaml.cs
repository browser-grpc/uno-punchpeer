using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
namespace PunchPeer;
public sealed partial class MainPage : Page
{
    private readonly List<Finding> _findings = new();
    public MainPage() => InitializeComponent();
    private void AddFinding_Click(object sender, RoutedEventArgs args)
    {
        var title = TitleInput.Text.Trim();
        var location = LocationInput.Text.Trim();
        if (string.IsNullOrWhiteSpace(title) || string.IsNullOrWhiteSpace(location)) return;
        _findings.Add(new Finding(Guid.NewGuid().ToString("N"), title, location, false));
        TitleInput.Text = ""; LocationInput.Text = "";
        Render();
    }
    private void Render()
    {
        FindingsList.Children.Clear();
        SummaryText.Text = $"{_findings.Count} findings • {_findings.Count(x => !x.Resolved)} open";
        foreach (var item in _findings)
        {
            var contents = new StackPanel { Spacing = 8 };
            contents.Children.Add(new TextBlock { Text = item.Title, FontSize = 18, FontWeight = Microsoft.UI.Text.FontWeights.SemiBold, TextWrapping = TextWrapping.Wrap, Foreground = new SolidColorBrush(Colors.DarkGreen) });
            contents.Children.Add(new TextBlock { Text = item.Location + (item.Resolved ? " • Resolved" : " • Open"), TextWrapping = TextWrapping.Wrap, Foreground = new SolidColorBrush(Colors.DarkSlateGray) });
            var toggle = new Button { Content = item.Resolved ? "Reopen" : "Resolve", Tag = item.Id };
            toggle.Click += (_, _) =>
            {
                var index = _findings.FindIndex(f => f.Id == item.Id);
                if (index < 0) return;
                _findings[index] = _findings[index] with { Resolved = !_findings[index].Resolved };
                Render();
            };
            contents.Children.Add(toggle);
            FindingsList.Children.Add(new Border { Child = contents, Background = new SolidColorBrush(Colors.WhiteSmoke), CornerRadius = new CornerRadius(12), Padding = new Thickness(16) });
        }
    }
    private sealed record Finding(string Id, string Title, string Location, bool Resolved);
}
