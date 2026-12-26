using System.Diagnostics;
using System.Text;
using Google.Protobuf;
using PunchPeer.Persistence;

// Local bare Git repository; no worktree, remotes, pushes, hooks, or user identity.
// One linear event commit per accepted optimistic update. Sparse checkpoints
// bound event replay without repeating the workspace for every mutation.
sealed class GitJournal
{
    private const string Branch = "refs/heads/workspace";
    private const uint Schema = 1;
    private readonly string _directory;
    private readonly int _interval;
    private readonly int _oidLength;
    private string? _head;
    private ulong _sequence;
    private readonly Dictionary<string, FindingVersion> _records = new(StringComparer.Ordinal);
    private readonly Dictionary<string, string> _photos = new(StringComparer.Ordinal);
    public Dictionary<string, Finding> Recovered { get; } = new(StringComparer.Ordinal);

    public GitJournal(string directory, int interval)
    {
        if (interval is < 1 or > 10000) throw new ArgumentOutOfRangeException(nameof(interval));
        _interval = interval;
        _directory = Path.GetFullPath(directory);
        if (!Directory.Exists(_directory))
        {
            if (OperatingSystem.IsWindows()) Directory.CreateDirectory(_directory);
            else Directory.CreateDirectory(_directory, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
        }
        if (!File.Exists(Path.Combine(_directory, "HEAD")))
        {
            if (Directory.EnumerateFileSystemEntries(_directory).Any()) throw new InvalidDataException("Journal directory is not empty.");
            Text("init", "--bare", "--initial-branch=workspace");
        }
        if (Text("rev-parse", "--is-bare-repository") != "true") throw new InvalidDataException("Journal must be a bare Git repository.");
        _oidLength = Text("rev-parse", "--show-object-format") switch { "sha1" => 40, "sha256" => 64, _ => throw new InvalidDataException("Unknown Git object format.") };
        var reference = Run(null,"rev-parse","--verify","--quiet",Branch);
        if (reference.Code == 0) { _head = Oid(reference.Text); Recover(); }
        else if (reference.Code != 1) throw new IOException("Cannot read workspace branch.");
        else if (Text("symbolic-ref", "HEAD") != Branch) throw new InvalidDataException("Missing workspace branch in existing repository.");
    }

    public void Append(Finding incoming,long basis)
    {
        var photo = incoming.Photo.Length == 0 ? "" : Blob(Convert.FromBase64String(incoming.Photo));
        var record = new FindingVersion { Id=incoming.Id, Title=incoming.Title, Location=incoming.Location, Status=incoming.Status,
            Revision=checked((ulong)incoming.Revision), BaseRevision=checked((ulong)basis), PhotoOid=photo,
            MarkPresent=checked((uint)incoming.MarkPresent), MarkX=checked((uint)incoming.MarkX), MarkY=checked((uint)incoming.MarkY) };
        Validate(record);
        var sequence=checked(_sequence+1);
        var ev=new WorkspaceEvent { SchemaVersion=Schema, Sequence=sequence, Finding=record };
        var tree=new StringBuilder($"100644 blob {Blob(ev.ToByteArray())}\tevent.pb\n");
        if(photo.Length>0)tree.Append($"100644 blob {photo}\tphoto.jpg\n");
        if(sequence%(ulong)_interval==0)
        {
            var checkpoint=new WorkspaceCheckpoint { SchemaVersion=Schema, Sequence=sequence };
            checkpoint.Findings.AddRange(_records.Values.Where(r=>r.Id!=record.Id).Append(record).OrderBy(r=>r.Id,StringComparer.Ordinal));
            tree.Append($"100644 blob {Blob(checkpoint.ToByteArray())}\tcheckpoint.pb\n");
        }
        var treeOid=Oid(Checked(Encoding.UTF8.GetBytes(tree.ToString()),"mktree").Text);
        var args=new List<string>{"commit-tree",treeOid};
        if(_head is not null){args.Add("-p");args.Add(_head);}
        args.AddRange(new[]{"-m",$"Workspace event {sequence}"});
        var commit=Oid(Text(args.ToArray()));
        // Compare-and-swap: another writer cannot advance this branch unnoticed.
        Text("update-ref",Branch,commit,_head??new string('0',_oidLength));
        _head=commit;_sequence=sequence;_records[record.Id]=record;
        if(photo.Length>0)_photos[photo]=incoming.Photo;
    }

    // Newest-first accepted event metadata. No photo or unrelated finding payloads are returned.
    public RevisionHistory[] History(string id,int limit)
    {
        if(_head is null)return Array.Empty<RevisionHistory>();
        var found=new List<RevisionHistory>();
        foreach(var hash in Text("rev-list","--first-parent",_head).Split('\n',StringSplitOptions.RemoveEmptyEntries))
        {
            var commit=Oid(hash);
            var entries=ReadTree(commit);
            if(!entries.TryGetValue("event.pb",out var eventOid))throw new InvalidDataException("Missing journal event.");
            var ev=WorkspaceEvent.Parser.ParseFrom(ReadBlob(eventOid));
            if(ev.SchemaVersion!=Schema||ev.Finding is null)throw new InvalidDataException("Invalid history event.");
            if(ev.Finding.Id!=id)continue;
            Validate(ev.Finding);
            found.Add(new RevisionHistory(ev.Finding.Id,checked((long)ev.Sequence),checked((long)ev.Finding.Revision),checked((long)ev.Finding.BaseRevision),ev.Finding.Status,commit));
            if(found.Count>=limit)break;
        }
        return found.ToArray();
    }

    private void Recover()
    {
        var commits=Text("rev-list","--first-parent",_head!).Split('\n',StringSplitOptions.RemoveEmptyEntries);
        var pending=new List<WorkspaceEvent>();
        for(int index=0;index<commits.Length;index++)
        {
            var entries=ReadTree(Oid(commits[index]));
            if(!entries.TryGetValue("event.pb",out var eventOid))throw new InvalidDataException("Missing journal event.");
            var ev=WorkspaceEvent.Parser.ParseFrom(ReadBlob(eventOid));
            if(ev.SchemaVersion!=Schema || ev.Sequence!=(ulong)(commits.Length-index) || ev.Finding is null)
                throw new InvalidDataException("Invalid journal event sequence or schema.");
            Validate(ev.Finding);
            if((entries.GetValueOrDefault("photo.jpg")??"")!=ev.Finding.PhotoOid)throw new InvalidDataException("Photo reference differs from event tree.");
            if(entries.TryGetValue("checkpoint.pb",out var checkpointOid))
            {
                var cp=WorkspaceCheckpoint.Parser.ParseFrom(ReadBlob(checkpointOid));
                if(cp.SchemaVersion!=Schema||cp.Sequence!=ev.Sequence)throw new InvalidDataException("Invalid checkpoint sequence.");
                foreach(var row in cp.Findings)
                {
                    Validate(row);
                    if(!_records.TryAdd(row.Id,row))throw new InvalidDataException("Duplicate checkpoint finding.");
                }
                if(!_records.TryGetValue(ev.Finding.Id,out var checkpointRow)||!checkpointRow.Equals(ev.Finding))throw new InvalidDataException("Checkpoint does not include its event.");
                _sequence=cp.Sequence;break;
            }
            pending.Add(ev);
        }
        foreach(var ev in pending.AsEnumerable().Reverse())
        {
            var row=ev.Finding;
            var prior=_records.TryGetValue(row.Id,out var current)?current.Revision:0;
            if(ev.Sequence!=_sequence+1 || row.BaseRevision!=prior || row.Revision!=prior+1)
                throw new InvalidDataException("Journal revision precondition failed during replay.");
            _records[row.Id]=row;_sequence=ev.Sequence;
        }
        if(_sequence!=(ulong)commits.Length)throw new InvalidDataException("Incomplete journal replay.");
        foreach(var row in _records.Values)
        {
            string evidence="";
            if(row.PhotoOid.Length>0)
            {
                if(!_photos.TryGetValue(row.PhotoOid,out evidence!))
                {
                    var bytes=ReadBlob(row.PhotoOid);
                    if(bytes.Length is <4 or >30000 || bytes[0]!=0xff || bytes[1]!=0xd8)throw new InvalidDataException("Invalid journal JPEG.");
                    evidence=Convert.ToBase64String(bytes);_photos[row.PhotoOid]=evidence;
                }
            }
            Recovered.Add(row.Id,new Finding(row.Id,row.Title,row.Location,row.Status,checked((long)row.Revision),evidence,row.MarkPresent,row.MarkX,row.MarkY));
        }
    }

    private Dictionary<string,string> ReadTree(string commit)
    {
        var entries=new Dictionary<string,string>(StringComparer.Ordinal);
        foreach(var line in Text("ls-tree",commit).Split('\n',StringSplitOptions.RemoveEmptyEntries))
        {
            var fields=line.Split('\t');var header=fields[0].Split(' ');
            if(fields.Length!=2||header.Length!=3||header[0]!="100644"||header[1]!="blob"||fields[1] is not ("event.pb" or "checkpoint.pb" or "photo.jpg"))throw new InvalidDataException("Unexpected journal tree entry.");
            entries.Add(fields[1],Oid(header[2]));
        }
        return entries;
    }
    private void Validate(FindingVersion row)
    {
        if(string.IsNullOrWhiteSpace(row.Id)||row.Id.Length>128||string.IsNullOrWhiteSpace(row.Title)||row.Title.Length>256||string.IsNullOrWhiteSpace(row.Location)||row.Location.Length>256||row.Status is not ("open" or "resolved")||row.Revision is 0 or >long.MaxValue||row.BaseRevision!=row.Revision-1||row.MarkPresent>1||row.MarkX>1000||row.MarkY>1000||(row.MarkPresent==1&&row.PhotoOid.Length==0))throw new InvalidDataException("Invalid finding in workspace journal.");
        if(row.PhotoOid.Length>0)Oid(row.PhotoOid);
    }
    private string Oid(string value)
    {
        if(value.Length!=_oidLength||value.Any(c=>!Uri.IsHexDigit(c)))throw new InvalidDataException("Invalid Git object ID.");
        return value;
    }
    private string Blob(byte[] value)=>Oid(Checked(value,"hash-object","-w","--stdin").Text);
    private byte[] ReadBlob(string oid)=>Checked(null,"cat-file","blob",Oid(oid)).Bytes;
    private string Text(params string[] args)=>Checked(null,args).Text;
    private GitResult Checked(byte[]? input,params string[] args)
    {
        var result=Run(input,args);
        if(result.Code!=0)throw new IOException($"Git journal command failed: {args[0]} ({result.Code}).");
        return result;
    }
    private GitResult Run(byte[]? input,params string[] args)
    {
        var info=new ProcessStartInfo("git") { RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true,UseShellExecute=false,CreateNoWindow=true };
        info.ArgumentList.Add("--git-dir="+_directory);
        foreach(var arg in new[]{"-c","core.fsync=committed","-c","core.fsyncMethod=fsync","-c","core.hooksPath=/dev/null"})info.ArgumentList.Add(arg);
        foreach(var arg in args)info.ArgumentList.Add(arg);
        foreach(var name in new[]{"GIT_DIR","GIT_WORK_TREE","GIT_INDEX_FILE","GIT_COMMON_DIR","GIT_OBJECT_DIRECTORY","GIT_ALTERNATE_OBJECT_DIRECTORIES","GIT_CONFIG_COUNT"})info.Environment.Remove(name);
        info.Environment["GIT_CONFIG_NOSYSTEM"]="1";info.Environment["GIT_CONFIG_GLOBAL"]="/dev/null";info.Environment["GIT_TERMINAL_PROMPT"]="0";
        foreach(var role in new[]{"AUTHOR","COMMITTER"}){info.Environment[$"GIT_{role}_NAME"]="PunchPeer";info.Environment[$"GIT_{role}_EMAIL"]="journal@punchpeer.invalid";}
        using var process=Process.Start(info)??throw new IOException("Cannot start Git.");
        using var stdout=new MemoryStream();
        var read=process.StandardOutput.BaseStream.CopyToAsync(stdout);var errors=process.StandardError.ReadToEndAsync();
        if(input is not null)process.StandardInput.BaseStream.Write(input);
        process.StandardInput.Close();
        process.WaitForExit();Task.WhenAll(read,errors).GetAwaiter().GetResult();
        return new GitResult(process.ExitCode,stdout.ToArray());
    }
    private sealed record GitResult(int Code,byte[] Bytes){public string Text=>Encoding.UTF8.GetString(Bytes).TrimEnd('\r','\n');}
}

sealed record RevisionHistory(string Id,long Sequence,long Revision,long BaseRevision,string Status,string CommitOid);
