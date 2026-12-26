using System.Net;
using System.Net.Sockets;
using Grpcdc;

// The native review peer owns the state and consumes the published NuGet package.
// The local WebRTC sidecar forwards one length-prefixed frame per DataChannel message.
var model = Dynamic.ParseDescriptorSet(File.ReadAllBytes(args[0]));
var handler = new Findings(args.Length > 1 ? args[1] : null, args.Length > 2 ? int.Parse(args[2]) : 100);
var listener = new TcpListener(IPAddress.Loopback, 0);
listener.Start();
Console.WriteLine($"READY {((IPEndPoint)listener.LocalEndpoint).Port}");
while (true)
{
    var connection = await listener.AcceptTcpClientAsync();
    var server = new Server();
    Dynamic.RegisterDynamicService(server, model, "punchpeer.PunchPeer", handler);
    server.ServeTransport(new SidecarTransport(connection));
}

sealed record Finding(string Id, string Title, string Location, string Status, long Revision, string Photo, long MarkPresent, long MarkX, long MarkY);

sealed class Findings : Dynamic.IDynamicHandler
{
    private readonly object _gate = new();
    private readonly GitJournal? _journal;
    private Dictionary<string, Finding> _findings;

    public Findings(string? repositoryPath,int checkpointInterval)
    {
        _journal=string.IsNullOrWhiteSpace(repositoryPath)?null:new GitJournal(repositoryPath,checkpointInterval);
        _findings=_journal is null ? new(StringComparer.Ordinal) : new(_journal.Recovered,StringComparer.Ordinal);
    }
    public Dynamic.GenericMessage Unary(Endpoint.CallContext ctx, Dynamic.MethodModel method, Dynamic.GenericMessage req)
    {
        string id = req.GetString(1);
        if (string.IsNullOrWhiteSpace(id) || id.Length > 128)
            throw new StatusException(Wire.CodeInvalidArgument, "A finding ID is required.");
        if (method.Name == "Get")
        {
            lock (_gate)
            {
                if (!_findings.TryGetValue(id, out var existing))
                    throw new StatusException(Wire.CodeNotFound, "Finding not found.");
                return new Dynamic.GenericMessage(method.Output).Set(1, existing.Id).Set(2, existing.Title).Set(3, existing.Location).Set(4, existing.Status).Set(5, existing.Revision).Set(6, existing.Photo).Set(7, existing.MarkPresent).Set(8, existing.MarkX).Set(9, existing.MarkY);
            }
        }
        var incoming = new Finding(id, req.GetString(2), req.GetString(3), req.GetString(4), req.GetInt(5),req.GetString(6),req.GetInt(7),req.GetInt(8),req.GetInt(9));
        if (string.IsNullOrWhiteSpace(incoming.Title) || incoming.Title.Length > 256 ||
            string.IsNullOrWhiteSpace(incoming.Location) || incoming.Location.Length > 256 ||
            incoming.Status is not ("open" or "resolved") || incoming.Revision < 1)
            throw new StatusException(Wire.CodeInvalidArgument, "Invalid finding.");
        if(incoming.Photo.Length>40000 || incoming.MarkPresent is <0 or >1 || incoming.MarkX is <0 or >1000 || incoming.MarkY is <0 or >1000 || (incoming.MarkPresent==1 && string.IsNullOrEmpty(incoming.Photo)))
            throw new StatusException(Wire.CodeInvalidArgument,"Invalid photo or mark.");
        if(incoming.Photo.Length>0)
        {
            try{var bytes=Convert.FromBase64String(incoming.Photo);if(bytes.Length<4 || bytes[0]!=0xff || bytes[1]!=0xd8) throw new FormatException();}
            catch(FormatException){throw new StatusException(Wire.CodeInvalidArgument,"Photo must be a bounded JPEG.");}
        }
        lock (_gate)
        {
            var currentRevision = _findings.TryGetValue(id, out var old) ? old.Revision : 0;
            var baseRevision = req.GetInt(10);
            // Exact replay is idempotent even when a prior ACK was lost.
            if (old is not null && incoming == old)
            {
                TraceAck(incoming.Revision,baseRevision,currentRevision,"replay");
                return new Dynamic.GenericMessage(method.Output).Set(1, id).Set(2, currentRevision).Set(3, 1L);
            }
            // Never overwrite another reviewer's update using a stale base.
            if (baseRevision != currentRevision || currentRevision == long.MaxValue || incoming.Revision != currentRevision + 1)
            {
                TraceAck(incoming.Revision,baseRevision,currentRevision,"conflict");
                return new Dynamic.GenericMessage(method.Output).Set(1, id).Set(2, currentRevision).Set(3, 0L);
            }
            // Publish the linear Git event first, then update memory and acknowledge.
            try { _journal?.Append(incoming,baseRevision); }
            catch(IOException) { throw new StatusException(Wire.CodeInternal,"Unable to commit the review workspace."); }
            catch(UnauthorizedAccessException) { throw new StatusException(Wire.CodeInternal,"Unable to commit the review workspace."); }
            _findings[id]=incoming;
            TraceAck(incoming.Revision,baseRevision,currentRevision,"accepted");
            return new Dynamic.GenericMessage(method.Output).Set(1, id).Set(2, incoming.Revision).Set(3, 1L);
        }
    }
    private static void TraceAck(long incoming,long basis,long current,string outcome)
    {
        if(Environment.GetEnvironmentVariable("PUNCHPEER_TRACE_REVISIONS")=="1")
            Console.WriteLine($"Revision ACK: {outcome} incoming={incoming} base={basis} current={current}");
    }
    public void ServerStream(Endpoint.CallContext ctx, Dynamic.MethodModel method, Dynamic.GenericMessage req, Dynamic.SendFn send)
    {
        if(method.Name=="History")
        {
            var id=req.GetString(1);var requested=req.GetInt(2);
            if(string.IsNullOrWhiteSpace(id)||id.Length>128||requested>50||requested<0)throw new StatusException(Wire.CodeInvalidArgument,"Invalid history request.");
            RevisionHistory[] events;
            lock(_gate)
            {
                if(!_findings.ContainsKey(id))throw new StatusException(Wire.CodeNotFound,"Finding not found.");
                try{events=_journal?.History(id,requested==0?20:(int)requested)??Array.Empty<RevisionHistory>();}
                catch(IOException){throw new StatusException(Wire.CodeInternal,"Unable to read review history.");}
            }
            foreach(var e in events)send(new Dynamic.GenericMessage(method.Output).Set(1,e.Id).Set(2,e.Sequence).Set(3,e.Revision).Set(4,e.BaseRevision).Set(5,e.Status).Set(6,e.CommitOid));
            return;
        }
        if (method.Name != "List") throw new NotSupportedException();
        Finding[] snapshot;
        lock (_gate) snapshot = _findings.Values.OrderBy(f => f.Id, StringComparer.Ordinal).ToArray();
        foreach (var f in snapshot)
            send(new Dynamic.GenericMessage(method.Output).Set(1, f.Id).Set(2, f.Title).Set(3, f.Location).Set(4, f.Status).Set(5,f.Revision).Set(6,f.Photo).Set(7,f.MarkPresent).Set(8,f.MarkX).Set(9,f.MarkY));
    }
    public Dynamic.GenericMessage ClientStream(Endpoint.CallContext ctx, Dynamic.MethodModel method, Dynamic.RecvFn recv) => throw new NotSupportedException();
    public void Bidi(Endpoint.CallContext ctx, Dynamic.MethodModel method, Dynamic.RecvFn recv, Dynamic.SendFn send) => throw new NotSupportedException();
}
