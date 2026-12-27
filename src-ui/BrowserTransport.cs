using System.Runtime.InteropServices.JavaScript;
namespace PunchPeer;
internal static partial class BrowserTransport
{
    internal static Task InitializeAsync() => JSHost.ImportAsync("punchpeer", "/punchpeer-bridge.mjs");
    [JSImport("connect","punchpeer")]
    internal static partial Task<string> ConnectAsync();
    [JSImport("connectionLabel","punchpeer")]
    internal static partial string ConnectionLabel();
    [JSImport("disconnect","punchpeer")]
    internal static partial void Disconnect();
    [JSImport("upsert","punchpeer")]
    internal static partial Task<string> UpsertAsync(string id,string title,string location,string status,string revision,string photo,int markPresent,int markX,int markY,string baseRevision);
    [JSImport("pickPhoto","punchpeer")]
    internal static partial Task<string> PickPhotoAsync();
    [JSImport("loadDrafts","punchpeer")]
    internal static partial Task<string> LoadDraftsAsync();
    [JSImport("saveDrafts","punchpeer")]
    internal static partial Task<string> SaveDraftsAsync(string json);
    [JSImport("prepareOffline","punchpeer")]
    internal static partial Task<string> PrepareOfflineAsync();
    [JSImport("history","punchpeer")]
    internal static partial Task<string> HistoryAsync(string id);
    [JSImport("list","punchpeer")]
    internal static partial Task<string> ListAsync();
}
