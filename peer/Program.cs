using System.Collections.Concurrent;
using System.Net;
using System.Net.Sockets;
using Grpcdc;

// The native review peer owns the state and consumes the published NuGet package.
// The local WebRTC sidecar forwards one length-prefixed frame per DataChannel message.
var model = Dynamic.ParseDescriptorSet(File.ReadAllBytes(args[0]));
var handler = new Findings();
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

sealed record Finding(string Id, string Title, string Location, string Status, long Revision);

sealed class Findings : Dynamic.IDynamicHandler
{
    private readonly ConcurrentDictionary<string, Finding> _findings = new();
    public Dynamic.GenericMessage Unary(Endpoint.CallContext ctx, Dynamic.MethodModel method, Dynamic.GenericMessage req)
    {
        string id = req.GetString(1);
        if (string.IsNullOrWhiteSpace(id) || id.Length > 128)
            throw new StatusException(Wire.CodeInvalidArgument, "A finding ID is required.");
        if (method.Name == "Get")
        {
            if (!_findings.TryGetValue(id, out var existing))
                throw new StatusException(Wire.CodeNotFound, "Finding not found.");
            return new Dynamic.GenericMessage(method.Output).Set(1, existing.Id).Set(2, existing.Title).Set(3, existing.Location).Set(4, existing.Status).Set(5, existing.Revision);
        }
        var incoming = new Finding(id, req.GetString(2), req.GetString(3), req.GetString(4), req.GetInt(5));
        if (string.IsNullOrWhiteSpace(incoming.Title) || incoming.Title.Length > 256 ||
            string.IsNullOrWhiteSpace(incoming.Location) || incoming.Location.Length > 256 ||
            incoming.Status is not ("open" or "resolved") || incoming.Revision < 1)
            throw new StatusException(Wire.CodeInvalidArgument, "Invalid finding.");
        var accepted = _findings.AddOrUpdate(id, incoming, (_, old) => incoming.Revision > old.Revision ? incoming : old);
        return new Dynamic.GenericMessage(method.Output).Set(1, id).Set(2, accepted.Revision);
    }
    public void ServerStream(Endpoint.CallContext ctx, Dynamic.MethodModel method, Dynamic.GenericMessage req, Dynamic.SendFn send)
    {
        if (method.Name != "List") throw new NotSupportedException();
        foreach (var f in _findings.Values.OrderBy(f => f.Id, StringComparer.Ordinal))
            send(new Dynamic.GenericMessage(method.Output).Set(1, f.Id).Set(2, f.Title).Set(3, f.Location).Set(4, f.Status).Set(5, f.Revision));
    }
    public Dynamic.GenericMessage ClientStream(Endpoint.CallContext ctx, Dynamic.MethodModel method, Dynamic.RecvFn recv) => throw new NotSupportedException();
    public void Bidi(Endpoint.CallContext ctx, Dynamic.MethodModel method, Dynamic.RecvFn recv, Dynamic.SendFn send) => throw new NotSupportedException();
}
