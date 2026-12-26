using Grpcdc;
var model = Dynamic.ParseDescriptorSet(File.ReadAllBytes(args[0]));
const string service = "punchpeer.PunchPeer";
var store = new Dictionary<string, (string Title, string Location, string Status, long Revision)>();
(ITransport left, ITransport right) = MemoryTransport.Pair();
var server = new Server();
Dynamic.RegisterDynamicService(server, model, service, new Findings(store));
server.ServeTransport(right);
var client = new Dynamic.DynamicClient(new Channel(left), model);
var type = model.Messages[".punchpeer.Finding"];
var finding = new Dynamic.GenericMessage(type).Set(1, "P-1").Set(2, "Loose handrail").Set(3, "Level 2").Set(4, "open").Set(5, 1L);
var ack = client.Unary(service, "Upsert", finding);
if (ack.GetString(1) != "P-1" || ack.GetInt(2) != 1 || store["P-1"].Title != "Loose handrail")
    throw new Exception("NuGet RPC upsert verification failed");
var update = new Dynamic.GenericMessage(type).Set(1, "P-1").Set(2, "Loose handrail").Set(3, "Level 2").Set(4, "resolved").Set(5, 2L);
ack = client.Unary(service, "Upsert", update);
if (ack.GetInt(2) != 2 || store["P-1"].Status != "resolved") throw new Exception("NuGet RPC update verification failed");
Console.WriteLine("PASS: GrpcDc NuGet package, descriptor-driven finding upsert and revision ack (memory transport).");
left.Close();
right.Close();
sealed class Findings(Dictionary<string, (string Title, string Location, string Status, long Revision)> store) : Dynamic.IDynamicHandler
{
    public Dynamic.GenericMessage Unary(Endpoint.CallContext ctx, Dynamic.MethodModel method, Dynamic.GenericMessage req)
    {
        var id = req.GetString(1);
        var rev = req.GetInt(5);
        if (!store.TryGetValue(id, out var previous) || rev > previous.Revision)
            store[id] = (req.GetString(2), req.GetString(3), req.GetString(4), rev);
        return new Dynamic.GenericMessage(method.Output).Set(1, id).Set(2, store[id].Revision);
    }
    public void ServerStream(Endpoint.CallContext ctx, Dynamic.MethodModel method, Dynamic.GenericMessage req, Dynamic.SendFn send) => throw new NotSupportedException();
    public Dynamic.GenericMessage ClientStream(Endpoint.CallContext ctx, Dynamic.MethodModel method, Dynamic.RecvFn recv) => throw new NotSupportedException();
    public void Bidi(Endpoint.CallContext ctx, Dynamic.MethodModel method, Dynamic.RecvFn recv, Dynamic.SendFn send) => throw new NotSupportedException();
}
