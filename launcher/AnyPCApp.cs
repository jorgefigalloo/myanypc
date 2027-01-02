using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

[assembly: AssemblyTitle("AnyPC Enterprise Remote Desktop")]
[assembly: AssemblyDescription("AnyPC Enterprise - Control Remoto Web, Móvil y Escritorio de Ultra Baja Latencia")]
[assembly: AssemblyCompany("AnyPC Enterprise")]
[assembly: AssemblyProduct("AnyPC Enterprise")]
[assembly: AssemblyCopyright("Copyright © 2026 AnyPC Enterprise")]
[assembly: AssemblyVersion("4.4.1.0")]
[assembly: AssemblyFileVersion("4.4.1.0")]
[assembly: AssemblyInformationalVersion("4.4.1 Enterprise")]

namespace AnyPCApp
{
    static class Program
    {
        public const string AppVersion = "4.4.1";
        public static readonly string AppDataRoot = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "AnyPC"
        );
        public static readonly string BinDir = Path.Combine(AppDataRoot, "bin");
        public const int DefaultPort = 5050;
        public static int ActivePort = DefaultPort;
        static NotifyIcon trayIcon;
        static long lastWindowLaunchMs = 0;

        static void TryCleanupOldBinary()
        {
            string[] candidates = new[]
            {
                Assembly.GetExecutingAssembly().Location + ".old",
                Assembly.GetExecutingAssembly().Location + ".new",
                Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "Programs", "AnyPC", "AnyPC.exe.old"
                )
            };
            foreach (string path in candidates)
            {
                try
                {
                    if (!string.IsNullOrEmpty(path) && File.Exists(path)) File.Delete(path);
                }
                catch { }
            }
        }

        [STAThread]
        static void Main(string[] args)
        {
            try { ServicePointManager.SecurityProtocol = (SecurityProtocolType)12288 | (SecurityProtocolType)3072; }
            catch { try { ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072; } catch { } }
            TryCleanupOldBinary();

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            bool isSilent = args != null && args.Any(a =>
                string.Equals(a, "--silent", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(a, "--startup", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(a, "--background", StringComparison.OrdinalIgnoreCase));

            // If port 5050 is already occupied, check whether it belongs to AnyPC or another local app
            if (IsPortOpen("127.0.0.1", DefaultPort))
            {
                if (IsAnyPcServer(DefaultPort))
                {
                    if (!IsRunningServerCurrent(DefaultPort))
                    {
                        RequestOldServerShutdown(DefaultPort);
                        for (int i = 0; i < 25; i++)
                        {
                            Thread.Sleep(100);
                            if (!IsPortOpen("127.0.0.1", DefaultPort)) break;
                        }
                    }

                    if (IsPortOpen("127.0.0.1", DefaultPort) && IsAnyPcServer(DefaultPort))
                    {
                        if (!isSilent) LaunchAppWindow();
                        return;
                    }
                }
                else
                {
                    // Clean up orphaned cloudflared.exe from BinDir if it inherited port 5050 after a crash
                    CleanupOrphanedCloudflared();
                    for (int i = 0; i < 15; i++)
                    {
                        if (!IsPortOpen("127.0.0.1", DefaultPort)) break;
                        Thread.Sleep(100);
                    }
                    if (IsPortOpen("127.0.0.1", DefaultPort) && !IsAnyPcServer(DefaultPort))
                    {
                        // Another program still occupies 5050: select first free fallback port (5051..5065)
                        ActivePort = FindFreeFallbackPort(DefaultPort + 1, 5065);
                        NativeServer.LogDiagnostic("Startup", "Puerto 5050 ocupado por otro proceso; usando puerto alternativo " + ActivePort);
                    }
                }
            }

            // Developer repo mode: if running inside the local git repository with Node.js + server.js
            string appDir = AppDomain.CurrentDomain.BaseDirectory;
            bool isDevRepo = Directory.Exists(Path.Combine(appDir, ".git")) &&
                             File.Exists(Path.Combine(appDir, "server.js")) &&
                             HasNodeJs();

            if (isDevRepo)
            {
                try
                {
                    ProcessStartInfo psi = new ProcessStartInfo
                    {
                        FileName = "node",
                        Arguments = "server.js",
                        WorkingDirectory = appDir,
                        WindowStyle = ProcessWindowStyle.Hidden,
                        CreateNoWindow = true,
                        UseShellExecute = false
                    };
                    psi.EnvironmentVariables["PORT"] = ActivePort.ToString();
                    Process.Start(psi);
                    for (int i = 0; i < 40; i++)
                    {
                        Thread.Sleep(100);
                        if (IsPortOpen("127.0.0.1", ActivePort)) break;
                    }
                    if (!isSilent) LaunchAppWindow();
                    return;
                }
                catch { }
            }

            // Standalone mode: run NativeServer directly in-process with a clean System Tray icon
            NativeServer.StartAsync(ActivePort);
            for (int i = 0; i < 50; i++)
            {
                Thread.Sleep(100);
                if (IsPortOpen("127.0.0.1", ActivePort)) break;
            }

            if (!isSilent) LaunchAppWindow();
            RunTrayLoop();
        }

        static void RunTrayLoop()
        {
            ApplicationContext ctx = new ApplicationContext();

            Icon appIcon = SystemIcons.Application;
            try
            {
                using (Stream s = Assembly.GetExecutingAssembly().GetManifestResourceStream("favicon.ico"))
                {
                    if (s != null) appIcon = new Icon(s);
                }
            }
            catch { }

            ContextMenu menu = new ContextMenu();
            MenuItem idItem = new MenuItem("Código: " + (NativeServer.GetDeviceId() ?? "Cargando..."), (s, e) =>
            {
                try
                {
                    string devId = NativeServer.GetDeviceId();
                    if (!string.IsNullOrEmpty(devId)) Clipboard.SetText(devId);
                }
                catch { }
            });
            MenuItem openItem = new MenuItem("Abrir Panel AnyPC", (s, e) => LaunchAppWindow());
            openItem.DefaultItem = true;
            MenuItem autoItem = new MenuItem("Iniciar en 2do plano con Windows", (s, e) =>
            {
                bool nextState = !NativeServer.IsAutostartEnabled();
                NativeServer.SetAutostart(nextState, Assembly.GetExecutingAssembly().Location);
            });
            menu.Popup += (s, e) =>
            {
                try
                {
                    string devId = NativeServer.GetDeviceId();
                    if (!string.IsNullOrEmpty(devId))
                        idItem.Text = "Código: " + devId + " (Clic para copiar)";
                    autoItem.Checked = NativeServer.IsAutostartEnabled();
                }
                catch { }
            };

            menu.MenuItems.Add(idItem);
            menu.MenuItems.Add(openItem);
            menu.MenuItems.Add(autoItem);
            menu.MenuItems.Add("-");
            menu.MenuItems.Add("Salir de AnyPC (Cerrar 2do Plano)", (s, e) => ShutdownApplication(ctx));

            trayIcon = new NotifyIcon
            {
                Icon = appIcon,
                Text = "AnyPC Enterprise v" + AppVersion + " (Activo en 2do plano)",
                ContextMenu = menu,
                Visible = true
            };
            trayIcon.DoubleClick += (s, e) => LaunchAppWindow();
            trayIcon.BalloonTipClicked += (s, e) => LaunchAppWindow();

            NativeServer.OnWakeHostUiRequested = (clientName, clientId) =>
            {
                try
                {
                    if (trayIcon != null)
                    {
                        trayIcon.ShowBalloonTip(6000, "Solicitud de Conexión AnyPC",
                            clientName + " (" + clientId + ") solicita conectarse a esta PC.",
                            ToolTipIcon.Info);
                    }
                }
                catch { }
                LaunchAppWindow();
            };

            NativeServer.OnSessionStartedNotification = (clientName, clientId) =>
            {
                try
                {
                    if (trayIcon != null)
                    {
                        trayIcon.ShowBalloonTip(4000, "Sesión Remota Activa",
                            clientName + " (" + clientId + ") se ha conectado a esta PC.",
                            ToolTipIcon.Info);
                    }
                }
                catch { }
            };

            NativeServer.OnShutdownRequested = () =>
            {
                try
                {
                    ShutdownApplication(ctx);
                }
                catch
                {
                    Environment.Exit(0);
                }
            };

            Application.Run(ctx);
        }

        static void ShutdownApplication(ApplicationContext ctx)
        {
            NativeServer.Stop();
            try
            {
                if (trayIcon != null)
                {
                    trayIcon.Visible = false;
                    trayIcon.Dispose();
                    trayIcon = null;
                }
            }
            catch { }
            if (ctx != null) ctx.ExitThread();
            Environment.Exit(0);
        }

        static void CleanupOrphanedCloudflared()
        {
            try
            {
                int myPid = Process.GetCurrentProcess().Id;
                bool otherAnyPcRunning = Process.GetProcessesByName("AnyPC").Any(p => p.Id != myPid);
                if (otherAnyPcRunning) return;

                string expectedCf = Path.Combine(BinDir, "cloudflared.exe");
                foreach (Process cf in Process.GetProcessesByName("cloudflared"))
                {
                    try
                    {
                        string procPath = "";
                        try { procPath = cf.MainModule != null ? cf.MainModule.FileName : ""; } catch { }
                        if (string.IsNullOrEmpty(procPath) || string.Equals(procPath, expectedCf, StringComparison.OrdinalIgnoreCase))
                        {
                            cf.Kill();
                            cf.WaitForExit(1000);
                            NativeServer.LogDiagnostic("Startup", "Proceso cloudflared huérfano terminado (PID " + cf.Id + ").");
                        }
                    }
                    catch { }
                }
            }
            catch { }
        }

        static bool IsAnyPcServer(int port)
        {
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/api/info");
                req.Method = "GET";
                req.Timeout = 1500;
                using (WebResponse resp = req.GetResponse())
                using (StreamReader sr = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                {
                    string body = sr.ReadToEnd();
                    return body.Contains("\"deviceId\"");
                }
            }
            catch
            {
                return false;
            }
        }

        static int FindFreeFallbackPort(int startPort, int endPort)
        {
            for (int p = startPort; p <= endPort; p++)
            {
                if (!IsPortOpen("127.0.0.1", p)) return p;
            }
            return DefaultPort;
        }

        static bool IsRunningServerCurrent(int port)
        {
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/api/info");
                req.Method = "GET";
                req.Timeout = 1500;
                using (WebResponse resp = req.GetResponse())
                using (StreamReader sr = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                {
                    string body = sr.ReadToEnd();
                    return body.Contains("\"version\":\"" + AppVersion + "\"") || body.Contains("\"version\": \"" + AppVersion + "\"");
                }
            }
            catch
            {
                return false;
            }
        }

        static void RequestOldServerShutdown(int port)
        {
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/api/settings/shutdown");
                req.Method = "POST";
                req.Timeout = 1500;
                req.Headers["X-AnyPC-Control"] = "local-upgrade";
                req.ContentLength = 0;
                using (WebResponse resp = req.GetResponse()) { }
            }
            catch { }

            try
            {
                int myPid = Process.GetCurrentProcess().Id;
                foreach (Process proc in Process.GetProcessesByName("AnyPC"))
                {
                    if (proc.Id != myPid)
                    {
                        try
                        {
                            if (!proc.CloseMainWindow()) proc.Kill();
                        }
                        catch { }
                    }
                }
            }
            catch { }
        }

        static bool HasNodeJs()
        {
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo("node", "-v")
                {
                    CreateNoWindow = true,
                    UseShellExecute = false,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true
                };
                using (Process p = Process.Start(psi))
                {
                    p.WaitForExit(1500);
                    return p.ExitCode == 0;
                }
            }
            catch
            {
                return false;
            }
        }

        public static void LaunchAppWindow()
        {
            long now = Environment.TickCount & int.MaxValue;
            if (Math.Abs(now - lastWindowLaunchMs) < 2500) return;
            lastWindowLaunchMs = now;

            string url = "http://127.0.0.1:" + ActivePort + "/index.html?v=" + AppVersion;
            string localApp = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            string[] browserCandidates = new[]
            {
                @"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
                @"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
                @"C:\Program Files\Google\Chrome\Application\chrome.exe",
                @"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
                Path.Combine(localApp, @"Google\Chrome\Application\chrome.exe"),
                @"C:\Program Files\BraveSoftware\Brave-Browser\Application\brave.exe",
                Path.Combine(localApp, @"BraveSoftware\Brave-Browser\Application\brave.exe")
            };

            string browserPath = browserCandidates.FirstOrDefault(File.Exists);
            ProcessStartInfo appPsi = new ProcessStartInfo();
            if (!string.IsNullOrEmpty(browserPath))
            {
                appPsi.FileName = browserPath;
                appPsi.Arguments = "--app=" + url + " --window-size=1260,820";
            }
            else
            {
                appPsi.FileName = url;
                appPsi.UseShellExecute = true;
            }

            try { Process.Start(appPsi); } catch { }
        }

        public static bool IsPortOpen(string host, int port)
        {
            try
            {
                using (var client = new TcpClient())
                {
                    var result = client.BeginConnect(host, port, null, null);
                    bool success = result.AsyncWaitHandle.WaitOne(250);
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

    static partial class NativeServer
    {
        public static Action OnShutdownRequested;
        public static Action<string, string> OnWakeHostUiRequested;
        public static Action<string, string> OnSessionStartedNotification;
        static volatile bool isStopping = false;
        static TcpListener activeListener = null;
        static Process activeCloudflared = null;
        static int isStartingTunnel = 0;

        static string deviceId;
        public static string GetDeviceId() { return deviceId; }
        static string deviceName;
        static string deviceSecret;
        static string temporaryPin;
        static string passwordHash;
        static string passwordSalt;
        static string relayUrl = "";
        static string relayKey = "";
        static bool disableCloudflared = false;
        static string publicTunnelUrl = "";
        static string lastTunnelError = "";
        static int serverPort = 5050;
        static int currentQuality = 60;
        static int targetFps = 30;
        static ImageCodecInfo jpegEncoder;
        static readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = 10485760 };
        static readonly ConcurrentDictionary<string, WsClient> clients = new ConcurrentDictionary<string, WsClient>();
        static readonly ConcurrentDictionary<string, ConsentReq> pendingConsents = new ConcurrentDictionary<string, ConsentReq>();
        static readonly ConcurrentDictionary<string, Dictionary<string, object>> lanPeers = new ConcurrentDictionary<string, Dictionary<string, object>>();

        class WsClient
        {
            public string Id = Guid.NewGuid().ToString("N");
            public TcpClient Tcp;
            public Stream Stream;
            public string Ip;
            public bool IsLocal;
            public bool IsOutboundClientMode;
            public string TransportMode = "direct";
            public bool IsHostMonitor;
            public bool IsAuthenticated;
            public string PermissionProfile = "full";
            public bool AllowInput = true;
            public bool AllowClipboard = true;
            public bool AllowFiles = true;
            public bool AllowTerminal = true;
            public bool AllowShortcuts = true;
            public bool AllowDisplay = true;
            public string ClientName = "Cliente Remoto";
            public string ClientDeviceId = "ANYPC-REMOTE";
            public string RequestId;
            internal E2eeSession E2ee;
            public int IsSendingFrame = 0;
            public readonly object WriteLock = new object();

            public void SendRawText(string text)
            {
                SendFrame(0x81, Encoding.UTF8.GetBytes(text));
            }

            public void SendText(string text)
            {
                string outText = E2ee != null ? E2ee.EncryptTextEnvelope(text) : text;
                SendFrame(0x81, Encoding.UTF8.GetBytes(outText));
            }

            public void SendClose()
            {
                SendFrame(0x88, new byte[0]);
            }

            public void SendPong(byte[] payload)
            {
                SendFrame(0x8A, payload ?? new byte[0]);
            }

            public void SendBinary(byte[] data)
            {
                if (Interlocked.CompareExchange(ref IsSendingFrame, 1, 0) != 0) return;
                ThreadPool.QueueUserWorkItem(_ =>
                {
                    try
                    {
                        byte[] outData = E2ee != null ? E2ee.EncryptBinaryFrame(data) : data;
                        SendFrame(0x82, outData);
                    }
                    finally { Interlocked.Exchange(ref IsSendingFrame, 0); }
                });
            }

            private void SendFrame(byte opcode, byte[] payload)
            {
                try
                {
                    lock (WriteLock)
                    {
                        if (IsOutboundClientMode)
                        {
                            WriteMaskedClientFrame(Stream, opcode, payload);
                            return;
                        }
                        using (MemoryStream ms = new MemoryStream())
                        {
                            ms.WriteByte(opcode);
                            if (payload.Length < 126)
                            {
                                ms.WriteByte((byte)payload.Length);
                            }
                            else if (payload.Length <= 65535)
                            {
                                ms.WriteByte(126);
                                ms.WriteByte((byte)((payload.Length >> 8) & 0xFF));
                                ms.WriteByte((byte)(payload.Length & 0xFF));
                            }
                            else
                            {
                                ms.WriteByte(127);
                                ulong len = (ulong)payload.Length;
                                for (int i = 7; i >= 0; i--)
                                    ms.WriteByte((byte)((len >> (i * 8)) & 0xFF));
                            }
                            ms.Write(payload, 0, payload.Length);
                            byte[] frame = ms.ToArray();
                            Stream.Write(frame, 0, frame.Length);
                            Stream.Flush();
                        }
                    }
                }
                catch { }
            }
        }

        class ConsentReq
        {
            public string RequestId;
            public WsClient Client;
            public System.Threading.Timer TimeoutTimer;
            public long CreatedAtMs;
        }
    }
}
