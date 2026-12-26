using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using System.Globalization;
using System.Text.Json;
namespace PunchPeer;
public sealed partial class MainPage : Page
{
    private readonly Dictionary<string, Finding> _findings = new();
    private readonly DispatcherTimer _timer = new() { Interval = TimeSpan.FromSeconds(1) };
    private bool _connected, _syncing, _connecting, _initialized;
    private Task? _initialization;
    private bool _durable;
    private int _connectionVersion;
    private string _rendered = "";
    public MainPage()
    {
        InitializeComponent();
        _timer.Tick += async (_, _) => await SyncAsync();
        _timer.Start();
        Loaded += async (_, _) => await EnsureInitializedAsync();
        Unloaded += (_, _) => { _timer.Stop(); Disconnect(); };
    }
    private static void SetStatus(TextBlock control,string value)
    {
        control.Text=value;
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(control,value);
    }
    private Task EnsureInitializedAsync() => _initialization ??= InitializeAsync();
    private async Task InitializeAsync()
    {
        try
        {
            await BrowserTransport.InitializeAsync();
            _initialized = true;
            string json = await BrowserTransport.LoadDraftsAsync();
            using var saved = JsonDocument.Parse(json);
            foreach (var obj in saved.RootElement.EnumerateArray())
            {
                var f = new Finding(obj.GetProperty("id").GetString()!,obj.GetProperty("title").GetString()!,
                    obj.GetProperty("location").GetString()!,obj.GetProperty("resolved").GetBoolean(),
                    obj.GetProperty("revision").GetInt64(),obj.GetProperty("pending").GetBoolean());
                if(!_findings.TryGetValue(f.Id,out var current) || f.Revision>current.Revision)_findings[f.Id]=f;
            }
            _durable=true;
            SetStatus(OfflineText,"Saved locally • preparing offline app shell");
            Render();
            _ = PrepareOfflineAsync();
        }
        catch(Exception){SetStatus(OfflineText,"Local storage unavailable • drafts may be lost on reload");}
    }
    private async Task PrepareOfflineAsync()
    {
        try { SetStatus(OfflineText,await BrowserTransport.PrepareOfflineAsync()); }
        catch(Exception){SetStatus(OfflineText,"Findings saved locally • app shell not cached yet");}
    }
    private async Task PersistAsync()
    {
        if(!_durable)return;
        try
        {
            using var buffer=new System.IO.MemoryStream();
            using(var writer=new Utf8JsonWriter(buffer))
            {
                writer.WriteStartArray();
                foreach(var f in _findings.Values)
                {
                    writer.WriteStartObject();
                    writer.WriteString("id",f.Id);writer.WriteString("title",f.Title);writer.WriteString("location",f.Location);
                    writer.WriteBoolean("resolved",f.Resolved);writer.WriteNumber("revision",f.Revision);writer.WriteBoolean("pending",f.Pending);
                    writer.WriteEndObject();
                }
                writer.WriteEndArray();
            }
            await BrowserTransport.SaveDraftsAsync(System.Text.Encoding.UTF8.GetString(buffer.ToArray()));
        }
        catch(Exception){_durable=false;SetStatus(OfflineText,"Unable to save locally • keep this tab open");}
    }
    private async void Connect_Click(object sender, RoutedEventArgs args)
    {
        if (_connecting || _connected) return;
        _connecting = true;
        ConnectButton.IsEnabled = false;
        SetStatus(ConnectionText,"Connecting…");
        int version = ++_connectionVersion;
        try
        {
            await EnsureInitializedAsync();
            if(!_initialized)throw new InvalidOperationException("Browser transport unavailable");
            await BrowserTransport.ConnectAsync();
            if (version != _connectionVersion) { BrowserTransport.Disconnect(); return; }
            _connected = true;
            // Replaying the latest versions is safe/idempotent and restores a restarted review peer.
            foreach(var item in _findings.Values.ToList())_findings[item.Id]=item with {Pending=true};
            await PersistAsync();
            DisconnectButton.IsEnabled = true;
            SetStatus(ConnectionText,"Connected • WebRTC");
            await SyncAsync();
        }
        catch (Exception) { Disconnect("Offline • connection failed; local drafts retained"); }
        finally { _connecting = false; ConnectButton.IsEnabled = !_connected; }
    }
    private void Disconnect_Click(object sender, RoutedEventArgs args) => Disconnect();
    private void Disconnect(string message = "Offline • local drafts")
    {
        ++_connectionVersion;
        _connected = false;
        if (_initialized) BrowserTransport.Disconnect();
        SetStatus(ConnectionText,message);
        ConnectButton.IsEnabled = !_connecting;
        DisconnectButton.IsEnabled = false;
        Render();
    }
    private async void AddFinding_Click(object sender, RoutedEventArgs args)
    {
        await EnsureInitializedAsync();
        var title = TitleInput.Text.Trim();
        var location = LocationInput.Text.Trim();
        if (string.IsNullOrWhiteSpace(title) || string.IsNullOrWhiteSpace(location)) return;
        var item = new Finding(Guid.NewGuid().ToString("N"),title,location,false,1,true);
        _findings.Add(item.Id,item);
        TitleInput.Text = ""; LocationInput.Text = "";
        Render();
        await PersistAsync();
        await SyncAsync();
    }
    private async Task SyncAsync()
    {
        if (!_connected || _syncing) return;
        _syncing = true;
        int version = _connectionVersion;
        try
        {
            foreach (var item in _findings.Values.Where(f=>f.Pending).ToList())
            {
                var ack = await BrowserTransport.UpsertAsync(item.Id,item.Title,item.Location,item.Resolved?"resolved":"open",item.Revision.ToString(CultureInfo.InvariantCulture));
                if (version != _connectionVersion) return;
                if (_findings.TryGetValue(item.Id,out var current) && current.Revision == item.Revision
                    && long.Parse(ack,CultureInfo.InvariantCulture) >= item.Revision)
                    _findings[item.Id] = current with { Pending = false };
            }
            string json = await BrowserTransport.ListAsync();
            if (version != _connectionVersion) return;
            using var snapshot = JsonDocument.Parse(json);
            foreach (var obj in snapshot.RootElement.EnumerateArray())
            {
                var remote = new Finding(obj.GetProperty("id").GetString()!,obj.GetProperty("title").GetString()!,
                    obj.GetProperty("location").GetString()!,obj.GetProperty("status").GetString()=="resolved",
                    long.Parse(obj.GetProperty("revision").GetString()!,CultureInfo.InvariantCulture),false);
                if (!_findings.TryGetValue(remote.Id,out var current)
                    || remote.Revision > current.Revision
                    || (remote.Revision == current.Revision && !current.Pending))
                    _findings[remote.Id] = remote;
            }
            SetStatus(ConnectionText,"Connected • WebRTC");
            Render();
            await PersistAsync();
        }
        catch (Exception)
        {
            if (version == _connectionVersion) Disconnect("Offline • sync interrupted; local drafts retained");
        }
        finally { _syncing = false; }
    }
    private void Render()
    {
        var list=_findings.Values.OrderBy(f=>f.Title,StringComparer.Ordinal).ThenBy(f=>f.Id,StringComparer.Ordinal).ToList();
        var signature=string.Join("|",list.Select(f=>$"{f.Id}:{f.Title}:{f.Location}:{f.Revision}:{f.Resolved}:{f.Pending}"));
        if(signature==_rendered)return;
        _rendered=signature;
        FindingsList.Children.Clear();
        SummaryText.Text=$"{list.Count} findings • {list.Count(x=>!x.Resolved)} open • {list.Count(x=>x.Pending)} pending";
        foreach (var item in list)
        {
            var contents = new StackPanel { Spacing=8 };
            contents.Children.Add(new TextBlock { Text=item.Title,FontSize=18,FontWeight=Microsoft.UI.Text.FontWeights.SemiBold,TextWrapping=TextWrapping.Wrap,Foreground=new SolidColorBrush(Colors.DarkGreen) });
            contents.Children.Add(new TextBlock { Text=item.Location+(item.Resolved?" • Resolved":" • Open"),TextWrapping=TextWrapping.Wrap,Foreground=new SolidColorBrush(Colors.DarkSlateGray) });
            contents.Children.Add(new TextBlock { Text=item.Pending?"Awaiting sync":"Synced",FontSize=12,Foreground=new SolidColorBrush(Colors.DarkSlateGray) });
            var toggle = new Button { Content=item.Resolved?"Reopen":"Resolve",Tag=item.Id };
            toggle.Click += async (_,_) =>
            {
                if(!_findings.TryGetValue(item.Id,out var current))return;
                _findings[item.Id]=current with {Resolved=!current.Resolved,Revision=current.Revision+1,Pending=true};
                Render();
                await PersistAsync();
                await SyncAsync();
            };
            contents.Children.Add(toggle);
            FindingsList.Children.Add(new Border {Child=contents,Background=new SolidColorBrush(Colors.WhiteSmoke),CornerRadius=new CornerRadius(12),Padding=new Thickness(16)});
        }
    }
    private sealed record Finding(string Id,string Title,string Location,bool Resolved,long Revision,bool Pending);
}
