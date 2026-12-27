using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Media.Imaging;
using Microsoft.UI.Xaml.Shapes;
using Windows.Storage.Streams;
using System.Globalization;
using System.Text.Json;
namespace PunchPeer;
public sealed partial class MainPage : Page
{
    private readonly Dictionary<string, Finding> _findings = new();
    private readonly Dictionary<string, Finding> _conflictRemotes = new();
    private readonly Dictionary<string, HistoryEntry[]> _historyCache = new();
    private string? _expandedHistory;
    private bool _historyLoading;
    private string _historyMessage="";
    private int _historyVersion;
    private readonly DispatcherTimer _timer = new() { Interval = TimeSpan.FromSeconds(1) };
    private bool _connected, _syncing, _connecting, _initialized;
    private Task? _initialization;
    private bool _durable;
    private int _connectionVersion;
    private string _connectionLabel = "Connected • WebRTC";
    private string _rendered = "";
    private string _draftPhoto="";
    private bool _draftMarked;
    private int _draftX,_draftY;
    private string? _persistedJson;
    public MainPage()
    {
        InitializeComponent();
        _timer.Tick += async (_, _) => await SyncAsync();
        _timer.Start();
        Loaded += async (_, _) => await EnsureInitializedAsync();
        Unloaded += (_, _) => { _timer.Stop(); Disconnect(); };
    }
    private void Workspace_SizeChanged(object sender,SizeChangedEventArgs args)
    {
        bool wide=args.NewSize.Width>=800;
        FormColumn.Width=wide?new GridLength(400):new GridLength(1,GridUnitType.Star);
        ListColumn.Width=wide?new GridLength(1,GridUnitType.Star):new GridLength(0);
        Workspace.ColumnSpacing=wide?24:0;
        Grid.SetRow(ListPanel,wide?0:1);
        Grid.SetColumn(ListPanel,wide?1:0);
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
            _persistedJson=json;
            using var saved = JsonDocument.Parse(json);
            foreach (var obj in saved.RootElement.EnumerateArray())
            {
                var f = new Finding(obj.GetProperty("id").GetString()!,obj.GetProperty("title").GetString()!,
                    obj.GetProperty("location").GetString()!,obj.GetProperty("resolved").GetBoolean(),
                    obj.GetProperty("revision").GetInt64(),obj.GetProperty("pending").GetBoolean(),
                    obj.TryGetProperty("photo",out var photo)?photo.GetString()??"":"",obj.TryGetProperty("marked",out var marked)&&marked.GetBoolean(),
                    obj.TryGetProperty("markX",out var x)?x.GetInt32():0,obj.TryGetProperty("markY",out var y)?y.GetInt32():0,
                    obj.TryGetProperty("baseRevision",out var baseRev)?baseRev.GetInt64():Math.Max(0,obj.GetProperty("revision").GetInt64()-(obj.GetProperty("pending").GetBoolean()?1:0)),
                    obj.TryGetProperty("conflict",out var conflict)&&conflict.GetBoolean());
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
                    writer.WriteNumber("baseRevision",f.BaseRevision);writer.WriteBoolean("conflict",f.Conflict);
                    writer.WriteString("photo",f.Photo);writer.WriteBoolean("marked",f.Marked);writer.WriteNumber("markX",f.MarkX);writer.WriteNumber("markY",f.MarkY);
                    writer.WriteEndObject();
                }
                writer.WriteEndArray();
            }
            var json=System.Text.Encoding.UTF8.GetString(buffer.ToArray());
            if(json==_persistedJson)return;
            await BrowserTransport.SaveDraftsAsync(json);
            _persistedJson=json;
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
            var connectionLabel = BrowserTransport.ConnectionLabel();
            if (version != _connectionVersion) { BrowserTransport.Disconnect(); return; }
            _connectionLabel = connectionLabel;
            _connected = true;
            // The durable peer owns acknowledged revisions. Replay only pending local edits.
            DisconnectButton.IsEnabled = true;
            SetStatus(ConnectionText,_connectionLabel);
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
        var item = new Finding(Guid.NewGuid().ToString("N"),title,location,false,1,true,_draftPhoto,_draftMarked,_draftX,_draftY);
        _findings.Add(item.Id,item);
        TitleInput.Text = ""; LocationInput.Text = "";
        ClearPhoto();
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
            foreach (var item in _findings.Values.Where(f=>f.Pending&&!f.Conflict).ToList())
            {
                var ack = await BrowserTransport.UpsertAsync(item.Id,item.Title,item.Location,item.Resolved?"resolved":"open",item.Revision.ToString(CultureInfo.InvariantCulture),item.Photo,item.Marked?1:0,item.MarkX,item.MarkY,item.BaseRevision.ToString(CultureInfo.InvariantCulture));
                if (version != _connectionVersion) return;
                using var result=JsonDocument.Parse(ack);
                var accepted=result.RootElement.GetProperty("accepted").GetBoolean();
                var acknowledged=long.Parse(result.RootElement.GetProperty("revision").GetString()!,CultureInfo.InvariantCulture);
                if (!_findings.TryGetValue(item.Id,out var current)) continue;
                if (accepted)
                {
                    if(current==item)
                        _findings[item.Id]=current with {Pending=false,BaseRevision=acknowledged,Revision=acknowledged};
                    else if(current.Pending&&!current.Conflict)
                        _findings[item.Id]=current with {BaseRevision=acknowledged,Revision=checked(acknowledged+1)};
                }
                else
                {
                    // Keep the user's actual edit, not merely the older server revision.
                    _findings[item.Id]=current with {Pending=true,Conflict=true};
                    // Persist the conflict even if the subsequent reviewer snapshot fails.
                    await PersistAsync();
                    if(version!=_connectionVersion)return;
                }
            }
            string json = await BrowserTransport.ListAsync();
            if (version != _connectionVersion) return;
            using var snapshot = JsonDocument.Parse(json);
            _conflictRemotes.Clear();
            foreach (var obj in snapshot.RootElement.EnumerateArray())
            {
                var remoteRevision=long.Parse(obj.GetProperty("revision").GetString()!,CultureInfo.InvariantCulture);
                var remote = new Finding(obj.GetProperty("id").GetString()!,obj.GetProperty("title").GetString()!,
                    obj.GetProperty("location").GetString()!,obj.GetProperty("status").GetString()=="resolved",
                    remoteRevision,false,obj.GetProperty("photo").GetString()??"",obj.GetProperty("markPresent").GetInt32()==1,obj.GetProperty("markX").GetInt32(),obj.GetProperty("markY").GetInt32(),remoteRevision);
                if (!_findings.TryGetValue(remote.Id,out var current))
                    _findings[remote.Id]=remote;
                else if(current.Conflict)
                    _conflictRemotes[remote.Id]=remote;
                else if(!current.Pending && remote.Revision>=current.Revision)
                    _findings[remote.Id]=remote;
                // Pending changes are never overwritten by list polling.
            }
            SetStatus(ConnectionText,_connectionLabel);
            Render();
            await PersistAsync();
        }
        catch (Exception)
        {
            if (version == _connectionVersion) Disconnect("Offline • sync interrupted; local drafts retained");
        }
        finally { _syncing = false; }
    }
    private async void Photo_Click(object sender,RoutedEventArgs args)
    {
        if(!_initialized){SetStatus(PhotoStatus,"Photo tools are still loading");return;}
        try
        {
            string jpeg=await BrowserTransport.PickPhotoAsync();
            if(string.IsNullOrEmpty(jpeg))return;
            _draftPhoto=jpeg;_draftMarked=false;_draftX=_draftY=0;
            DraftMarkers.Children.Clear();
            await SetImageAsync(DraftPhoto,jpeg);
            DraftPhotoView.Visibility=Visibility.Visible;
            MarkCenterButton.Visibility=Visibility.Visible;
            RemovePhotoButton.Visibility=Visibility.Visible;
            SetStatus(PhotoStatus,"Photo ready • tap image to mark defect");
        }
        catch(Exception){ClearPhoto();SetStatus(PhotoStatus,"Unable to import image; select a smaller supported photo");}
    }
    private void DraftPhoto_PointerPressed(object sender,Microsoft.UI.Xaml.Input.PointerRoutedEventArgs args)
    {
        if(string.IsNullOrEmpty(_draftPhoto))return;
        var point=args.GetCurrentPoint(DraftPhotoGrid).Position;
        MarkPhoto((int)Math.Round(point.X/320*1000),(int)Math.Round(point.Y/240*1000));
    }
    private void MarkCenter_Click(object sender,RoutedEventArgs args)=>MarkPhoto(500,500);
    private void MarkPhoto(int x,int y)
    {
        if(string.IsNullOrEmpty(_draftPhoto))return;
        _draftMarked=true;_draftX=Math.Clamp(x,0,1000);_draftY=Math.Clamp(y,0,1000);
        DrawMarker(DraftMarkers,_draftX,_draftY);
        SetStatus(PhotoStatus,"Photo ready • defect marked");
    }
    private void RemovePhoto_Click(object sender,RoutedEventArgs args)=>ClearPhoto();
    private void ClearPhoto()
    {
        _draftPhoto="";_draftMarked=false;_draftX=_draftY=0;
        DraftPhoto.Source=null;DraftMarkers.Children.Clear();
        DraftPhotoView.Visibility=Visibility.Collapsed;MarkCenterButton.Visibility=Visibility.Collapsed;RemovePhotoButton.Visibility=Visibility.Collapsed;
        SetStatus(PhotoStatus,"Optional optimized evidence photo");
    }
    private static async Task SetImageAsync(Image image,string jpeg)
    {
        var bits=Convert.FromBase64String(jpeg);
        using var memory=new System.IO.MemoryStream(bits,false);
        using var stream=memory.AsRandomAccessStream();
        var bitmap=new BitmapImage();
        await bitmap.SetSourceAsync(stream);
        image.Source=bitmap;
    }
    private static async Task ShowEvidenceAsync(Image image,string jpeg,TextBlock evidenceLabel,bool marked)
    {
        try{await SetImageAsync(image,jpeg);SetStatus(evidenceLabel,marked?"Photo evidence • marked defect":"Photo evidence");}
        catch(Exception){image.Visibility=Visibility.Collapsed;SetStatus(evidenceLabel,"Photo could not decode");}
    }
    private static void DrawMarker(Canvas canvas,int x,int y)
    {
        canvas.Children.Clear();
        var dot=new Ellipse{Width=22,Height=22,Fill=new SolidColorBrush(Colors.OrangeRed),Stroke=new SolidColorBrush(Colors.White),StrokeThickness=3};
        Canvas.SetLeft(dot,Math.Clamp(x*320.0/1000-11,0,298));Canvas.SetTop(dot,Math.Clamp(y*240.0/1000-11,0,218));
        canvas.Children.Add(dot);
    }
    private async Task ToggleHistoryAsync(string id)
    {
        if(_expandedHistory==id){_expandedHistory=null;_historyLoading=false;++_historyVersion;Render();return;}
        _expandedHistory=id;await RefreshHistoryAsync(id);
    }
    private async Task RefreshHistoryAsync(string id)
    {
        int version=++_historyVersion;
        if(!_connected)
        {
            _historyLoading=false;
            _historyMessage=_historyCache.ContainsKey(id)?"Last loaded reviewer history • offline":"Connect to load reviewer history.";
            Render();return;
        }
        _historyLoading=true;_historyMessage="Loading review history…";Render();
        try
        {
            using var json=JsonDocument.Parse(await BrowserTransport.HistoryAsync(id));
            if(version!=_historyVersion||_expandedHistory!=id)return;
            _historyCache[id]=json.RootElement.EnumerateArray().Select(e=>new HistoryEntry(
                long.Parse(e.GetProperty("sequence").GetString()!,CultureInfo.InvariantCulture),
                long.Parse(e.GetProperty("revision").GetString()!,CultureInfo.InvariantCulture),
                e.GetProperty("status").GetString()!,e.GetProperty("commit").GetString()!)).ToArray();
            _historyMessage=_historyCache[id].Length==0?"No committed reviewer history available.":"Accepted reviewer revisions · Git journal";
        }
        catch(Exception){if(version==_historyVersion&&_expandedHistory==id)_historyMessage="Could not load reviewer history. Reconnect and retry.";}
        finally{if(version==_historyVersion&&_expandedHistory==id){_historyLoading=false;Render();}}
    }
    private void AddHistoryControls(StackPanel contents,Finding item)
    {
        bool expanded=_expandedHistory==item.Id;
        var history=new Button{Content=expanded?"Hide revision history":"Revision history",CornerRadius=new CornerRadius(8),MinHeight=38};
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(history,(expanded?"Hide history for ":"View history for ")+item.Title);
        history.Click+=async (_,_)=>await ToggleHistoryAsync(item.Id);
        contents.Children.Add(history);
        if(!expanded)return;
        var panel=new StackPanel{Spacing=7};
        panel.Children.Add(new TextBlock{Text="Review history",FontSize=16,FontWeight=Microsoft.UI.Text.FontWeights.SemiBold,Foreground=new SolidColorBrush(Colors.DarkGreen)});
        panel.Children.Add(new TextBlock{Text=_historyMessage,TextWrapping=TextWrapping.Wrap,Foreground=new SolidColorBrush(Colors.DarkSlateGray),FontSize=12});
        if(_historyCache.TryGetValue(item.Id,out var entries))
        {
            foreach(var e in entries)
            {
                var row=new StackPanel{Spacing=2};
                row.Children.Add(new TextBlock{Text=$"Revision {e.Revision} • {(e.Status=="resolved"?"Resolved":"Open")}",FontWeight=Microsoft.UI.Text.FontWeights.SemiBold,Foreground=new SolidColorBrush(Colors.DarkSlateGray)});
                row.Children.Add(new TextBlock{Text=$"Event {e.Sequence} • Git {e.Commit[..Math.Min(12,e.Commit.Length)]}",FontSize=12,Foreground=new SolidColorBrush(Colors.DarkSlateGray),TextWrapping=TextWrapping.Wrap});
                panel.Children.Add(new Border{Background=new SolidColorBrush(Colors.White),CornerRadius=new CornerRadius(8),Padding=new Thickness(8),Child=row});
            }
            if(entries.Length>0 && entries[0].Revision<item.BaseRevision)
                panel.Children.Add(new TextBlock{Text="Newer revision available • refresh history",FontSize=12,TextWrapping=TextWrapping.Wrap,Foreground=new SolidColorBrush(Colors.DarkSlateGray)});
        }
        var refresh=new Button{Content="Refresh history",IsEnabled=_connected&&!_historyLoading,CornerRadius=new CornerRadius(8)};
        refresh.Click+=async (_,_)=>await RefreshHistoryAsync(item.Id);panel.Children.Add(refresh);
        contents.Children.Add(new Border{Background=new SolidColorBrush(Colors.Gainsboro),CornerRadius=new CornerRadius(12),Padding=new Thickness(12),Child=panel});
    }
    private void Render()
    {
        var list=_findings.Values.OrderBy(f=>f.Title,StringComparer.Ordinal).ThenBy(f=>f.Id,StringComparer.Ordinal).ToList();
        var historySignature=_expandedHistory is not null&&_historyCache.TryGetValue(_expandedHistory,out var loaded)?string.Join(",",loaded.Select(e=>e.Commit)):"";
        var signature=$"{_connected}|{_expandedHistory}|{_historyLoading}|{_historyMessage}|{historySignature}|"+string.Join("|",list.Select(f=>$"{f.Id}:{f.Title}:{f.Location}:{f.Revision}:{f.BaseRevision}:{f.Resolved}:{f.Pending}:{f.Conflict}:{f.Photo.Length}:{f.Marked}:{f.MarkX}:{f.MarkY}:{(_conflictRemotes.TryGetValue(f.Id,out var rr)?rr.Revision:0)}"));
        if(signature==_rendered)return;
        _rendered=signature;
        FindingsList.Children.Clear();
        var conflicts=list.Count(x=>x.Conflict);
        SetStatus(SummaryText,$"{list.Count} findings • {list.Count(x=>!x.Resolved)} open • {list.Count(x=>x.Pending)} pending"+(conflicts>0?$" • {conflicts} conflict": ""));
        foreach (var item in list)
        {
            var contents = new StackPanel { Spacing=8 };
            contents.Children.Add(new TextBlock { Text=item.Title,FontSize=18,FontWeight=Microsoft.UI.Text.FontWeights.SemiBold,TextWrapping=TextWrapping.Wrap,Foreground=new SolidColorBrush(Colors.DarkGreen) });
            contents.Children.Add(new TextBlock { Text=item.Location+(item.Resolved?" • Resolved":" • Open"),TextWrapping=TextWrapping.Wrap,Foreground=new SolidColorBrush(Colors.DarkSlateGray) });
            if(!string.IsNullOrEmpty(item.Photo))
            {
                var image=new Image{Stretch=Stretch.Fill};
                Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(image,"Finding evidence image");
                var marks=new Canvas{IsHitTestVisible=false};
                var grid=new Grid{Width=320,Height=240};
                grid.Children.Add(image);grid.Children.Add(marks);
                if(item.Marked)DrawMarker(marks,item.MarkX,item.MarkY);
                contents.Children.Add(new Viewbox{Child=grid,MaxWidth=380,MaxHeight=285,Stretch=Stretch.Uniform});
                var evidenceLabel=new TextBlock{Text="Loading photo…",Foreground=new SolidColorBrush(Colors.DarkSlateGray)};
                contents.Children.Add(evidenceLabel);
                _=ShowEvidenceAsync(image,item.Photo,evidenceLabel,item.Marked);
            }
            if(item.Conflict)
            {
                contents.Children.Add(new TextBlock { Text="Conflict • your change kept locally",FontSize=13,Foreground=new SolidColorBrush(Colors.DarkOrange),FontWeight=Microsoft.UI.Text.FontWeights.SemiBold,TextWrapping=TextWrapping.Wrap });
                _conflictRemotes.TryGetValue(item.Id,out var review);
                bool available=_connected && review is not null;
                if(available)
                    contents.Children.Add(new TextBlock{Text=$"Reviewer: {(review!.Resolved?"Resolved":"Open")} • revision {review.Revision}",Foreground=new SolidColorBrush(Colors.DarkSlateGray),TextWrapping=TextWrapping.Wrap});
                else
                    contents.Children.Add(new TextBlock{Text="Reconnect to review the other version.",Foreground=new SolidColorBrush(Colors.DarkSlateGray),TextWrapping=TextWrapping.Wrap});
                var discard=new Button {Content="Use reviewer version",IsEnabled=available,CornerRadius=new CornerRadius(8),MinHeight=38};
                var retain=new Button {Content="Keep my change",IsEnabled=available,CornerRadius=new CornerRadius(8),MinHeight=38,Background=new SolidColorBrush(Colors.DarkGreen),Foreground=new SolidColorBrush(Colors.White)};
                discard.Click+=async (_,_)=>{
                    if(!_connected||!_conflictRemotes.TryGetValue(item.Id,out var latest))return;
                    _findings[item.Id]=latest;_conflictRemotes.Remove(item.Id);Render();await PersistAsync();
                };
                retain.Click+=async (_,_)=>{
                    if(!_connected||!_findings.TryGetValue(item.Id,out var local)||!_conflictRemotes.TryGetValue(item.Id,out var latest))return;
                    _findings[item.Id]=local with {BaseRevision=latest.Revision,Revision=checked(latest.Revision+1),Pending=true,Conflict=false};
                    _conflictRemotes.Remove(item.Id);Render();await PersistAsync();await SyncAsync();
                };
                contents.Children.Add(discard);contents.Children.Add(retain);
            }
            else
            {
                contents.Children.Add(new TextBlock { Text=item.Pending?"Awaiting sync":"Synced",FontSize=12,Foreground=new SolidColorBrush(Colors.DarkSlateGray) });
                var toggle = new Button { Content=item.Resolved?"Reopen":"Resolve",Tag=item.Id,CornerRadius=new CornerRadius(8),MinHeight=38,Background=new SolidColorBrush(item.Resolved?Colors.Gainsboro:Colors.DarkGreen),Foreground=new SolidColorBrush(item.Resolved?Colors.DarkSlateGray:Colors.White) };
                toggle.Click += async (_,_) =>
                {
                    if(!_findings.TryGetValue(item.Id,out var current)||current.Conflict)return;
                    _findings[item.Id]=current with {Resolved=!current.Resolved,Revision=checked(current.BaseRevision+1),Pending=true};
                    Render();
                    await PersistAsync();
                    await SyncAsync();
                };
                contents.Children.Add(toggle);
            }
            AddHistoryControls(contents,item);
            FindingsList.Children.Add(new Border {Child=contents,Background=new SolidColorBrush(Colors.WhiteSmoke),CornerRadius=new CornerRadius(12),Padding=new Thickness(16)});
        }
    }
    private sealed record HistoryEntry(long Sequence,long Revision,string Status,string Commit);
    private sealed record Finding(string Id,string Title,string Location,bool Resolved,long Revision,bool Pending,string Photo,bool Marked,int MarkX,int MarkY,long BaseRevision=0,bool Conflict=false);
}
