using System.Diagnostics;
using System.Security.Cryptography;
using System.Text.RegularExpressions;

internal static class InstallerCleanup {
    // Only the local NSIS post-install hook uses this mode. Nothing in the
    // remote input protocol can call it or provide an installer path.
    internal static void Run(string[] args) {
        if(args.Length!=4||!int.TryParse(args[1],out int pid)||pid<=0||pid==Environment.ProcessId||
           !Regex.IsMatch(args[3],@"^\d+\.\d+\.\d+$"))return;
        try {
            string version=args[3];
            string installer=Path.GetFullPath(args[2]);
            if(!Regex.IsMatch(Path.GetFileName(installer),
                @"^Control-Setup-"+Regex.Escape(version)+@"(?: \(\d+\))?\.exe$",RegexOptions.IgnoreCase|RegexOptions.CultureInvariant))return;

            using var setup=Process.GetProcessById(pid);
            // Match the path of the real, still-running installer process.
            string? runningPath=setup.MainModule?.FileName;
            if(runningPath==null||!string.Equals(Path.GetFullPath(runningPath),installer,StringComparison.OrdinalIgnoreCase))return;
            var info=FileVersionInfo.GetVersionInfo(installer);
            if(!string.Equals(info.ProductName,"Control",StringComparison.OrdinalIgnoreCase)||
               !(info.ProductVersion==version||info.ProductVersion==version+".0"))return;
            if((File.GetAttributes(installer)&FileAttributes.ReparsePoint)!=0)return;

            byte[] digest;
            using(var file=File.OpenRead(installer))digest=SHA256.HashData(file);
            // Wait for the same process handle, not an arbitrary timed command;
            // never remove setup after cancellation, failure, or a timeout.
            if(!setup.WaitForExit(30*60*1000)||setup.ExitCode!=0)return;
            for(int i=0;i<10;i++) {
                if(!File.Exists(installer)||(File.GetAttributes(installer)&FileAttributes.ReparsePoint)!=0)return;
                try {
                    byte[] current;
                    using(var file=File.OpenRead(installer))current=SHA256.HashData(file);
                    if(!CryptographicOperations.FixedTimeEquals(digest,current))return;
                    File.Delete(installer);
                    return;
                } catch(IOException) {Thread.Sleep(500);}
                  catch(UnauthorizedAccessException) {Thread.Sleep(500);}
            }
        } catch {
            // Best effort: keep the installer if anything cannot be verified.
            // Cleanup must never affect the successful installed application.
        }
    }
}
