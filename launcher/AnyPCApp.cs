using System;
using System.Diagnostics;
using System.IO;
using System.Net.Sockets;
using System.Reflection;
using System.Threading;

[assembly: AssemblyTitle("AnyPC Enterprise Remote Desktop")]
[assembly: AssemblyDescription("AnyPC Enterprise - Control Remoto Web de Ultra Baja Latencia")]
[assembly: AssemblyCompany("AnyPC Enterprise")]
[assembly: AssemblyProduct("AnyPC Enterprise")]
[assembly: AssemblyCopyright("Copyright © 2026 AnyPC Enterprise")]
[assembly: AssemblyVersion("2.9.4.0")]
[assembly: AssemblyFileVersion("2.9.4.0")]
[assembly: AssemblyInformationalVersion("2.9.4 Enterprise")]

namespace AnyPCApp
{
    static class Program
    {
        [STAThread]
        static void Main(string[] args)
        {
            string appDir = AppDomain.CurrentDomain.BaseDirectory;
            
            // Check if server is running
            if (!IsPortOpen("127.0.0.1", 5050))
            {
                if (File.Exists(Path.Combine(appDir, "server.js")))
                {
                    ProcessStartInfo psi = new ProcessStartInfo();
                    psi.FileName = "cmd.exe";
                    psi.Arguments = "/c node server.js";
                    psi.WorkingDirectory = appDir;
                    psi.WindowStyle = ProcessWindowStyle.Hidden;
                    psi.CreateNoWindow = true;
                    Process.Start(psi);
                    
                    for (int i = 0; i < 30; i++)
                    {
                        Thread.Sleep(100);
                        if (IsPortOpen("127.0.0.1", 5050)) break;
                    }
                }
            }

            // Launch Standalone Application Window
            string edgePath = @"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe";
            if (!File.Exists(edgePath))
                edgePath = @"C:\Program Files\Microsoft\Edge\Application\msedge.exe";

            ProcessStartInfo appPsi = new ProcessStartInfo();
            if (File.Exists(edgePath))
            {
                appPsi.FileName = edgePath;
                appPsi.Arguments = "--app=http://localhost:5050/index.html?v=2.9.4 --window-size=1260,820 --app-id=AnyPCv294";
            }
            else
            {
                appPsi.FileName = "http://localhost:5050/index.html?v=2.9.4";
                appPsi.UseShellExecute = true;
            }

            Process.Start(appPsi);
        }

        static bool IsPortOpen(string host, int port)
        {
            try
            {
                using (var client = new TcpClient())
                {
                    var result = client.BeginConnect(host, port, null, null);
                    bool success = result.AsyncWaitHandle.WaitOne(300);
                    if (!success) return false;
                    client.EndConnect(result);
                    return true;
                }
            }
            catch
            {
                return false;
            }
        }
    }
}
