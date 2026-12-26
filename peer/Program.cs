using System.Text.Json;
using System.Net;
using System.Net.Sockets;
using Grpcdc;

// The native review peer owns the state and consumes the published NuGet package.
// The local WebRTC sidecar forwards one length-prefixed frame per DataChannel message.
var model = Dynamic.ParseDescriptorSet(File.ReadAllBytes(args[0]));
var handler = new Findings(args.Length > 1 ? args[1] : null);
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
    private readonly string? _storePath;
    private Dictionary<string, Finding> _findings;

    public Findings(string? storePath)
    {
        _storePath = string.IsNullOrWhiteSpace(storePath) ? null : Path.GetFullPath(storePath);
        _findings = new(StringComparer.Ordinal);
        if (_storePath is null) return;
        Directory.CreateDirectory(Path.GetDirectoryName(_storePath)!);
        if (File.Exists(_storePath))
        {
            // Fail visibly on damaged state, rather than silently starting an empty site.
            var saved = JsonSerializer.Deserialize<Finding[]>(File.ReadAllBytes(_storePath))
                ?? throw new InvalidDataException("Invalid review workspace.");
            _findings = saved.ToDictionary(f => f.Id, StringComparer.Ordinal);
        }
    }

    private void SaveSnapshot(Dictionary<string, Finding> next)
    {
        if (_storePath is null) return;
        var temp = _storePath + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            using (var stream = new FileStream(temp, new FileStreamOptions
            {
                Mode = FileMode.CreateNew, Access = FileAccess.Write, Share = FileShare.None,
                UnixCreateMode = UnixFileMode.UserRead | UnixFileMode.UserWrite
            }))
            {
                JsonSerializer.Serialize(stream, next.Values.OrderBy(f => f.Id, StringComparer.Ordinal).ToArray());
                stream.Flush(flushToDisk: true);
            }
            File.Move(temp, _storePath, overwrite: true);
        }
        catch (IOException)
        {
            throw new StatusException(Wire.CodeInternal, "Unable to save the review workspace.");
        }
        catch (UnauthorizedAccessException)
        {
            throw new StatusException(Wire.CodeInternal, "Unable to save the review workspace.");
        }
        finally
        {
            // Only remove our own leftover temporary snapshot, never the committed file.
            if (File.Exists(temp)) try { File.Delete(temp); } catch (IOException) {} catch (UnauthorizedAccessException) {}
        }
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
            // Serialize the commit: durable snapshot first, in-memory publication and ACK second.
            var next = new Dictionary<string, Finding>(_findings, StringComparer.Ordinal) { [id] = incoming };
            SaveSnapshot(next);
            _findings = next;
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
        if (method.Name != "List") throw new NotSupportedException();
        Finding[] snapshot;
        lock (_gate) snapshot = _findings.Values.OrderBy(f => f.Id, StringComparer.Ordinal).ToArray();
        foreach (var f in snapshot)
            send(new Dynamic.GenericMessage(method.Output).Set(1, f.Id).Set(2, f.Title).Set(3, f.Location).Set(4, f.Status).Set(5,f.Revision).Set(6,f.Photo).Set(7,f.MarkPresent).Set(8,f.MarkX).Set(9,f.MarkY));
    }
    public Dynamic.GenericMessage ClientStream(Endpoint.CallContext ctx, Dynamic.MethodModel method, Dynamic.RecvFn recv) => throw new NotSupportedException();
    public void Bidi(Endpoint.CallContext ctx, Dynamic.MethodModel method, Dynamic.RecvFn recv, Dynamic.SendFn send) => throw new NotSupportedException();
}
