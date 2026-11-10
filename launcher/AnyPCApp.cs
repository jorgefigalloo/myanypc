using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("AnyPC Enterprise Remote Desktop")]
[assembly: AssemblyDescription("AnyPC Enterprise - Control Remoto Web y Escritorio de Ultra Baja Latencia")]
[assembly: AssemblyCompany("AnyPC Enterprise")]
[assembly: AssemblyProduct("AnyPC Enterprise")]
[assembly: AssemblyCopyright("Copyright © 2026 AnyPC Enterprise")]
[assembly: AssemblyVersion("3.3.6.0")]
[assembly: AssemblyFileVersion("3.3.6.0")]
[assembly: AssemblyInformationalVersion("3.3.6 Enterprise")]

namespace AnyPCApp
{
    static class Program
    {
        public const string AppVersion = "3.3.6";
        public static readonly string AppDataRoot = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "AnyPC"
        );
        public static readonly string BinDir = Path.Combine(AppDataRoot, "bin");
        public const int DefaultPort = 5050;
        static NotifyIcon trayIcon;
        static long lastWindowLaunchMs = 0;

        [STAThread]
        static void Main(string[] args)
        {
            try { ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072 | SecurityProtocolType.Tls; } catch { }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            bool isSilent = args != null && args.Any(a =>
                string.Equals(a, "--silent", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(a, "--startup", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(a, "--background", StringComparison.OrdinalIgnoreCase));

            // If an older server version is listening on port 5050, request a clean upgrade shutdown
            if (IsPortOpen("127.0.0.1", DefaultPort) && !IsRunningServerCurrent(DefaultPort))
            {
                RequestOldServerShutdown(DefaultPort);
                for (int i = 0; i < 25; i++)
                {
                    Thread.Sleep(100);
                    if (!IsPortOpen("127.0.0.1", DefaultPort)) break;
                }
            }

            // If current server is already active, open/focus the UI window (unless started silently at boot)
            if (IsPortOpen("127.0.0.1", DefaultPort))
            {
                if (!isSilent) LaunchAppWindow();
                return;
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
                    Process.Start(psi);
                    for (int i = 0; i < 40; i++)
                    {
                        Thread.Sleep(100);
                        if (IsPortOpen("127.0.0.1", DefaultPort)) break;
                    }
                    if (!isSilent) LaunchAppWindow();
                    return;
                }
                catch { }
            }

            // Standalone mode: run NativeServer directly in-process with a clean System Tray icon
            NativeServer.StartAsync(DefaultPort);
            for (int i = 0; i < 50; i++)
            {
                Thread.Sleep(100);
                if (IsPortOpen("127.0.0.1", DefaultPort)) break;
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

            // Clean managed fallback for older standalone AnyPC instances on the same machine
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

            // Use 127.0.0.1 directly to guarantee IPv4 loopback connection (avoids IPv6 localhost ::1 resolution issues)
            string url = "http://127.0.0.1:" + DefaultPort + "/index.html?v=" + AppVersion;
            string[] browserCandidates = new[]
            {
                @"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
                @"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
                @"C:\Program Files\Google\Chrome\Application\chrome.exe",
                @"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"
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

    // =========================================================================
    // BUILT-IN ZERO-DEPENDENCY NATIVE C# SERVER (HTTP + WS + GDI+ + UDP + CLOUD)
    // =========================================================================
    static class NativeServer
    {
        [DllImport("user32.dll")] static extern bool SetCursorPos(int X, int Y);
        [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);
        [DllImport("user32.dll")] static extern bool LockWorkStation();

        const uint INPUT_MOUSE = 0;
        const uint INPUT_KEYBOARD = 1;
        const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
        const uint MOUSEEVENTF_LEFTUP = 0x0004;
        const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
        const uint MOUSEEVENTF_RIGHTUP = 0x0010;
        const uint MOUSEEVENTF_MIDDLEDOWN = 0x0020;
        const uint MOUSEEVENTF_MIDDLEUP = 0x0040;
        const uint MOUSEEVENTF_WHEEL = 0x0800;
        const uint KEYEVENTF_EXTENDEDKEY = 0x0001;
        const uint KEYEVENTF_KEYUP = 0x0002;

        [StructLayout(LayoutKind.Sequential)]
        struct MOUSEINPUT
        {
            public int dx;
            public int dy;
            public uint mouseData;
            public uint dwFlags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        struct KEYBDINPUT
        {
            public ushort wVk;
            public ushort wScan;
            public uint dwFlags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        struct HARDWAREINPUT
        {
            public uint uMsg;
            public ushort wParamL;
            public ushort wParamH;
        }

        [StructLayout(LayoutKind.Explicit)]
        struct INPUT_UNION
        {
            [FieldOffset(0)] public MOUSEINPUT mi;
            [FieldOffset(0)] public KEYBDINPUT ki;
            [FieldOffset(0)] public HARDWAREINPUT hi;
        }

        [StructLayout(LayoutKind.Sequential)]
        struct INPUT
        {
            public uint type;
            public INPUT_UNION U;
        }

        static void SendMouseFlags(uint flags, int wheelDelta = 0)
        {
            INPUT[] inp = new INPUT[1];
            inp[0].type = INPUT_MOUSE;
            inp[0].U.mi.dwFlags = flags;
            inp[0].U.mi.mouseData = unchecked((uint)wheelDelta);
            SendInput(1, inp, Marshal.SizeOf(typeof(INPUT)));
        }

        static void SendKey(ushort vk, bool keyUp)
        {
            bool isExt = (vk >= 0x21 && vk <= 0x2E) || vk == 0x5B || vk == 0x5C || vk == 0x5D || vk == 0x6F || vk == 0xA3 || vk == 0xA5;
            uint flags = (keyUp ? KEYEVENTF_KEYUP : 0u) | (isExt ? KEYEVENTF_EXTENDEDKEY : 0u);
            INPUT[] inp = new INPUT[1];
            inp[0].type = INPUT_KEYBOARD;
            inp[0].U.ki.wVk = vk;
            inp[0].U.ki.dwFlags = flags;
            SendInput(1, inp, Marshal.SizeOf(typeof(INPUT)));
        }

        static void SendKeyCombo(params ushort[] vks)
        {
            foreach (ushort vk in vks) SendKey(vk, false);
            Thread.Sleep(25);
            for (int i = vks.Length - 1; i >= 0; i--) SendKey(vks[i], true);
        }

        static Size GetScreenBounds()
        {
            try
            {
                Rectangle b = Screen.PrimaryScreen.Bounds;
                return new Size(b.Width, b.Height);
            }
            catch
            {
                return new Size(1366, 768);
            }
        }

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
        static string temporaryPin;
        static string passwordHash;
        static string passwordSalt;
        static string publicTunnelUrl = "";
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
            public Stream Stream;
            public string Ip;
            public bool IsLocal;
            public bool IsHostMonitor;
            public bool IsAuthenticated;
            public string PermissionProfile = "full";
            public bool AllowInput = true;
            public bool AllowClipboard = true;
            public bool AllowFiles = true;
            public bool AllowShortcuts = true;
            public bool AllowDisplay = true;
            public string ClientName = "Cliente Remoto";
            public string ClientDeviceId = "ANYPC-REMOTE";
            public string RequestId;
            public int IsSendingFrame = 0;
            public readonly object WriteLock = new object();

            public void SendText(string text)
            {
                SendFrame(0x81, Encoding.UTF8.GetBytes(text));
            }

            public void SendBinary(byte[] data)
            {
                if (Interlocked.CompareExchange(ref IsSendingFrame, 1, 0) != 0) return;
                ThreadPool.QueueUserWorkItem(_ =>
                {
                    try { SendFrame(0x82, data); }
                    finally { Interlocked.Exchange(ref IsSendingFrame, 0); }
                });
            }

            private void SendFrame(byte opcode, byte[] payload)
            {
                try
                {
                    lock (WriteLock)
                    {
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

        static string ConfigFilePath
        {
            get { return Path.Combine(Program.AppDataRoot, "config.json"); }
        }

        public static void StartAsync(int port)
        {
            Thread t = new Thread(() => Run(port)) { IsBackground = true };
            t.Start();
        }

        public static void Stop()
        {
            isStopping = true;
            try { if (activeListener != null) activeListener.Stop(); } catch { }
            try
            {
                if (activeCloudflared != null && !activeCloudflared.HasExited)
                    activeCloudflared.Kill();
            }
            catch { }
        }

        public static void Run(int port)
        {
            serverPort = port;
            isStopping = false;
            foreach (var c in ImageCodecInfo.GetImageEncoders())
            {
                if (c.MimeType == "image/jpeg") { jpegEncoder = c; break; }
            }

            // 1. Bind and start listener immediately so port opens in <2ms
            TcpListener listener = null;
            for (int attempt = 0; attempt < 10; attempt++)
            {
                try
                {
                    if (Socket.OSSupportsIPv6)
                    {
                        try
                        {
                            listener = new TcpListener(IPAddress.IPv6Any, port);
                            listener.Server.SetSocketOption(SocketOptionLevel.IPv6, SocketOptionName.IPv6Only, false);
                            listener.Server.SetSocketOption(SocketOptionLevel.Socket, SocketOptionName.ReuseAddress, true);
                            listener.ExclusiveAddressUse = false;
                            listener.Start();
                        }
                        catch
                        {
                            listener = new TcpListener(IPAddress.Any, port);
                            listener.Server.SetSocketOption(SocketOptionLevel.Socket, SocketOptionName.ReuseAddress, true);
                            listener.ExclusiveAddressUse = false;
                            listener.Start();
                        }
                    }
                    else
                    {
                        listener = new TcpListener(IPAddress.Any, port);
                        listener.Server.SetSocketOption(SocketOptionLevel.Socket, SocketOptionName.ReuseAddress, true);
                        listener.ExclusiveAddressUse = false;
                        listener.Start();
                    }
                    break;
                }
                catch
                {
                    Thread.Sleep(200);
                }
            }

            if (listener == null) return;
            activeListener = listener;

            // 2. Initialize configuration, UDP LAN discovery, and cloud tunnel asynchronously
            ThreadPool.QueueUserWorkItem(_ =>
            {
                try
                {
                    LoadOrCreateConfig();
                    StartLanUdpDiscovery();
                    StartCloudflaredTunnel();
                    PublishToCloud();
                }
                catch { }
            });

            Thread captureThread = new Thread(CaptureLoop) { IsBackground = true };
            captureThread.Start();

            Thread cloudHeartbeat = new Thread(() =>
            {
                Thread.Sleep(8000);
                if (!isStopping) PublishToCloud(true);
                int tick = 0;
                while (!isStopping)
                {
                    Thread.Sleep(30000);
                    if (isStopping) break;
                    tick++;
                    try
                    {
                        if (activeCloudflared == null || activeCloudflared.HasExited || string.IsNullOrEmpty(publicTunnelUrl))
                        {
                            StartCloudflaredTunnel();
                        }
                    }
                    catch { }
                    PublishToCloud(tick % 6 == 0);
                }
            }) { IsBackground = true };
            cloudHeartbeat.Start();

            // 3. Connection accept loop
            while (!isStopping)
            {
                try
                {
                    TcpClient tcp = listener.AcceptTcpClient();
                    ThreadPool.QueueUserWorkItem(__ => HandleTcpConnection(tcp));
                }
                catch
                {
                    if (isStopping) break;
                }
            }
        }

        static void LoadOrCreateConfig()
        {
            Directory.CreateDirectory(Program.AppDataRoot);
            deviceName = Environment.MachineName;
            Random rng = new Random(Guid.NewGuid().GetHashCode());

            if (File.Exists(ConfigFilePath))
            {
                try
                {
                    var dict = json.Deserialize<Dictionary<string, object>>(File.ReadAllText(ConfigFilePath, Encoding.UTF8));
                    string savedHost = dict.ContainsKey("deviceName") && dict["deviceName"] != null ? dict["deviceName"].ToString() : "";
                    if (string.Equals(savedHost, deviceName, StringComparison.OrdinalIgnoreCase))
                    {
                        deviceId = dict.ContainsKey("deviceId") && dict["deviceId"] != null ? dict["deviceId"].ToString() : null;
                        temporaryPin = dict.ContainsKey("temporaryPin") && dict["temporaryPin"] != null ? dict["temporaryPin"].ToString() : null;
                        passwordHash = dict.ContainsKey("passwordHash") && dict["passwordHash"] != null ? dict["passwordHash"].ToString() : null;
                        passwordSalt = dict.ContainsKey("passwordSalt") && dict["passwordSalt"] != null ? dict["passwordSalt"].ToString() : null;
                    }
                }
                catch { }
            }

            if (string.IsNullOrEmpty(deviceId))
                deviceId = string.Format("ANYPC-{0}-{1}", rng.Next(100, 999), rng.Next(100, 999));
            if (string.IsNullOrEmpty(temporaryPin))
                temporaryPin = rng.Next(100000, 999999).ToString();

            SaveConfig();
        }

        static void SaveConfig()
        {
            try
            {
                var dict = new Dictionary<string, object>
                {
                    { "deviceId", deviceId },
                    { "deviceName", deviceName },
                    { "temporaryPin", temporaryPin },
                    { "passwordHash", passwordHash },
                    { "passwordSalt", passwordSalt },
                    { "updatedAt", DateTime.UtcNow.ToString("o") }
                };
                File.WriteAllText(ConfigFilePath, json.Serialize(dict), Encoding.UTF8);
            }
            catch { }
        }

        static string HashPassword(string password, string saltHex)
        {
            using (var hmac = new HMACSHA512(Encoding.UTF8.GetBytes(saltHex)))
            {
                byte[] data = Encoding.UTF8.GetBytes(password);
                for (int i = 0; i < 5000; i++) data = hmac.ComputeHash(data);
                return BitConverter.ToString(data).Replace("-", "").ToLowerInvariant();
            }
        }

        static List<Dictionary<string, string>> GetLocalIps()
        {
            var list = new List<Dictionary<string, string>>();
            var virtualList = new List<Dictionary<string, string>>();
            try
            {
                foreach (NetworkInterface ni in NetworkInterface.GetAllNetworkInterfaces())
                {
                    if (ni.OperationalStatus != OperationalStatus.Up || ni.NetworkInterfaceType == NetworkInterfaceType.Loopback)
                        continue;

                    bool isVirt = Regex.IsMatch(ni.Name + " " + ni.Description, "virtual|vbox|vmware|wsl|vethernet|hyper-v|docker", RegexOptions.IgnoreCase);
                    foreach (UnicastIPAddressInformation ip in ni.GetIPProperties().UnicastAddresses)
                    {
                        if (ip.Address.AddressFamily == AddressFamily.InterNetwork)
                        {
                            string addr = ip.Address.ToString();
                            var item = new Dictionary<string, string> { { "name", ni.Name }, { "address", addr } };
                            if (isVirt || addr.StartsWith("192.168.56.")) virtualList.Add(item);
                            else list.Add(item);
                        }
                    }
                }
            }
            catch { }
            list.AddRange(virtualList);
            return list;
        }

        static long UnixTimeMs()
        {
            return (long)(DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds;
        }

        static string NormalizeId(string raw)
        {
            if (string.IsNullOrEmpty(raw)) return "";
            string main = raw.Split('(')[0].Trim().ToUpperInvariant();
            main = Regex.Replace(main, "^ANYPC[-_\\s]*", "");
            return Regex.Replace(main, "[^A-Z0-9]", "");
        }

        static void PublishToCloud(bool includeNtfy = true)
        {
            ThreadPool.QueueUserWorkItem(_ =>
            {
                try
                {
                    try { ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072 | SecurityProtocolType.Tls; } catch { }
                    string clean = NormalizeId(deviceId);
                    if (string.IsNullOrEmpty(clean)) return;

                    var ips = GetLocalIps().Select(x => x["address"]).ToList();
                    var payload = new Dictionary<string, object>
                    {
                        { "id", deviceId },
                        { "name", deviceName },
                        { "tunnelUrl", publicTunnelUrl ?? "" },
                        { "localUrl", ips.Count > 0 ? "http://" + ips[0] + ":" + serverPort : "" },
                        { "lanIps", ips },
                        { "port", serverPort },
                        { "ts", UnixTimeMs() }
                    };

                    byte[] bytes = Encoding.UTF8.GetBytes(json.Serialize(payload));

                    // 1. Publish to Vercel Serverless Registry (No rate limits)
                    try
                    {
                        HttpWebRequest vReq = (HttpWebRequest)WebRequest.Create("https://myanypc.vercel.app/api/peer");
                        vReq.Method = "POST";
                        vReq.ContentType = "application/json";
                        vReq.Timeout = 5000;
                        using (Stream s = vReq.GetRequestStream()) s.Write(bytes, 0, bytes.Length);
                        using (WebResponse resp = vReq.GetResponse()) { }
                    }
                    catch { }

                    // 2. Publish to ntfy.sh
                    if (includeNtfy)
                    {
                        try
                        {
                            HttpWebRequest req = (HttpWebRequest)WebRequest.Create("https://ntfy.sh/anypc_peer_v2_" + clean);
                            req.Method = "POST";
                            req.ContentType = "text/plain; charset=utf-8";
                            req.Headers["Title"] = "AnyPC Peer " + deviceId;
                            req.Timeout = 6000;
                            using (Stream s = req.GetRequestStream()) s.Write(bytes, 0, bytes.Length);
                            using (WebResponse resp = req.GetResponse()) { }
                        }
                        catch { }
                    }
                }
                catch { }
            });
        }

        static Dictionary<string, object> LookupCloudPeer(string queryId)
        {
            try
            {
                try { ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072 | SecurityProtocolType.Tls; } catch { }
                string clean = NormalizeId(queryId);
                if (string.IsNullOrEmpty(clean)) return null;

                // 1. Try Vercel Serverless Registry first
                try
                {
                    HttpWebRequest vReq = (HttpWebRequest)WebRequest.Create("https://myanypc.vercel.app/api/peer?id=" + clean);
                    vReq.Method = "GET";
                    vReq.Timeout = 4000;
                    using (WebResponse vResp = vReq.GetResponse())
                    using (StreamReader vSr = new StreamReader(vResp.GetResponseStream(), Encoding.UTF8))
                    {
                        var vDict = json.Deserialize<Dictionary<string, object>>(vSr.ReadToEnd());
                        if (vDict != null && vDict.ContainsKey("found") && Convert.ToBoolean(vDict["found"]) && vDict.ContainsKey("peer"))
                        {
                            var pObj = vDict["peer"] as Dictionary<string, object>;
                            if (pObj != null) return pObj;
                        }
                    }
                }
                catch { }

                // 2. Fallback to ntfy.sh
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create("https://ntfy.sh/anypc_peer_v2_" + clean + "/json?poll=1&since=30m");
                req.Method = "GET";
                req.Timeout = 8000;
                using (WebResponse resp = req.GetResponse())
                using (StreamReader sr = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                {
                    string body = sr.ReadToEnd();
                    string[] lines = body.Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries);
                    long now = UnixTimeMs();
                    Dictionary<string, object> newest = null;
                    Dictionary<string, object> newestWithTunnel = null;
                    foreach (string line in lines)
                    {
                        try
                        {
                            var evt = json.Deserialize<Dictionary<string, object>>(line);
                            if (evt != null && evt.ContainsKey("message") && evt["message"] != null)
                            {
                                var msgObj = json.Deserialize<Dictionary<string, object>>(evt["message"].ToString());
                                if (msgObj != null && msgObj.ContainsKey("id"))
                                {
                                    long ts = msgObj.ContainsKey("ts") ? Convert.ToInt64(msgObj["ts"]) : 0;
                                    if (ts == 0 && evt.ContainsKey("time")) ts = Convert.ToInt64(evt["time"]) * 1000;
                                    if (Math.Abs(now - ts) < 900000)
                                    {
                                        newest = msgObj;
                                        if (msgObj.ContainsKey("tunnelUrl") && msgObj["tunnelUrl"] != null && !string.IsNullOrEmpty(msgObj["tunnelUrl"].ToString()))
                                            newestWithTunnel = msgObj;
                                    }
                                }
                            }
                        }
                        catch { }
                    }
                    return newestWithTunnel ?? newest;
                }
            }
            catch
            {
                return null;
            }
        }

        static void StartLanUdpDiscovery()
        {
            ThreadPool.QueueUserWorkItem(_ =>
            {
                try
                {
                    UdpClient udp = new UdpClient();
                    udp.Client.SetSocketOption(SocketOptionLevel.Socket, SocketOptionName.ReuseAddress, true);
                    udp.Client.Bind(new IPEndPoint(IPAddress.Any, 5055));
                    udp.EnableBroadcast = true;

                    ThreadPool.QueueUserWorkItem(__ =>
                    {
                        while (!isStopping)
                        {
                            try
                            {
                                Size sc = GetScreenBounds();
                                var beacon = new Dictionary<string, object>
                                {
                                    { "type", "anypc_beacon" },
                                    { "id", deviceId },
                                    { "name", deviceName },
                                    { "port", serverPort },
                                    { "screen", sc.Width + "x" + sc.Height }
                                };
                                byte[] data = Encoding.UTF8.GetBytes(json.Serialize(beacon));
                                udp.Send(data, data.Length, new IPEndPoint(IPAddress.Broadcast, 5055));
                                foreach (var ipInfo in GetLocalIps())
                                {
                                    string[] parts = ipInfo["address"].Split('.');
                                    if (parts.Length == 4)
                                    {
                                        parts[3] = "255";
                                        IPAddress bcast;
                                        if (IPAddress.TryParse(string.Join(".", parts), out bcast))
                                            udp.Send(data, data.Length, new IPEndPoint(bcast, 5055));
                                    }
                                }
                            }
                            catch { }
                            Thread.Sleep(3000);
                        }
                    });

                    IPEndPoint remoteEp = new IPEndPoint(IPAddress.Any, 0);
                    while (!isStopping)
                    {
                        try
                        {
                            byte[] recv = udp.Receive(ref remoteEp);
                            var pkt = json.Deserialize<Dictionary<string, object>>(Encoding.UTF8.GetString(recv));
                            if (pkt != null && pkt.ContainsKey("type") && pkt["type"].ToString() == "anypc_beacon" && pkt.ContainsKey("id"))
                            {
                                string pid = pkt["id"].ToString();
                                if (NormalizeId(pid) != NormalizeId(deviceId))
                                {
                                    lanPeers[NormalizeId(pid)] = new Dictionary<string, object>
                                    {
                                        { "id", pid },
                                        { "name", pkt.ContainsKey("name") ? pkt["name"].ToString() : "PC Remota" },
                                        { "ip", remoteEp.Address.ToString() },
                                        { "port", pkt.ContainsKey("port") ? pkt["port"] : 5050 },
                                        { "screen", pkt.ContainsKey("screen") ? pkt["screen"].ToString() : "" },
                                        { "lastSeen", UnixTimeMs() }
                                    };
                                }
                            }
                        }
                        catch { }
                    }
                }
                catch { }
            });
        }

        static void DownloadBinaryToFile(string url, string destPath)
        {
            string tmp = destPath + ".tmp";
            HttpWebRequest req = (HttpWebRequest)WebRequest.Create(url);
            req.Method = "GET";
            req.UserAgent = "AnyPC-Enterprise";
            req.Timeout = 60000;
            req.AllowAutoRedirect = true;
            using (WebResponse resp = req.GetResponse())
            using (Stream rs = resp.GetResponseStream())
            using (FileStream fs = new FileStream(tmp, FileMode.Create, FileAccess.Write))
            {
                rs.CopyTo(fs);
            }
            if (File.Exists(destPath)) File.Delete(destPath);
            File.Move(tmp, destPath);
        }

        static void StartCloudflaredTunnel()
        {
            try
            {
                if (activeCloudflared != null && !activeCloudflared.HasExited) return;
            }
            catch { }
            if (Interlocked.CompareExchange(ref isStartingTunnel, 1, 0) != 0) return;

            ThreadPool.QueueUserWorkItem(_ =>
            {
                try
                {
                    try { ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072 | SecurityProtocolType.Tls; } catch { }
                    string[] cfCandidates = new[]
                    {
                        Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "cloudflared.exe"),
                        Path.Combine(Program.BinDir, "cloudflared.exe"),
                        @"C:\Program Files\cloudflared\cloudflared.exe",
                        @"C:\Program Files (x86)\cloudflared\cloudflared.exe"
                    };
                    string cfPath = cfCandidates.FirstOrDefault(File.Exists) ?? Path.Combine(Program.BinDir, "cloudflared.exe");

                    if (!File.Exists(cfPath))
                    {
                        Directory.CreateDirectory(Program.BinDir);
                        DownloadBinaryToFile("https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe", cfPath);
                    }

                    if (isStopping || !File.Exists(cfPath)) return;

                    ProcessStartInfo psi = new ProcessStartInfo
                    {
                        FileName = cfPath,
                        Arguments = "tunnel --url http://127.0.0.1:" + serverPort + " --no-autoupdate",
                        CreateNoWindow = true,
                        WindowStyle = ProcessWindowStyle.Hidden,
                        UseShellExecute = false,
                        RedirectStandardOutput = true,
                        RedirectStandardError = true
                    };

                    Process p = Process.Start(psi);
                    activeCloudflared = p;
                    DataReceivedEventHandler handler = (s, e) =>
                    {
                        if (string.IsNullOrEmpty(e.Data)) return;
                        Match m = Regex.Match(e.Data, @"https://[a-z0-9-]+\.trycloudflare\.com", RegexOptions.IgnoreCase);
                        if (m.Success && m.Value != publicTunnelUrl)
                        {
                            publicTunnelUrl = m.Value;
                            PublishToCloud(true);
                            BroadcastToHostMonitors(new Dictionary<string, object>
                            {
                                { "type", "tunnel_ready" },
                                { "publicTunnelUrl", publicTunnelUrl }
                            });
                        }
                    };
                    p.OutputDataReceived += handler;
                    p.ErrorDataReceived += handler;
                    p.BeginOutputReadLine();
                    p.BeginErrorReadLine();
                }
                catch { }
                finally
                {
                    Interlocked.Exchange(ref isStartingTunnel, 0);
                }
            });
        }

        static Bitmap reusableScreenBmp = null;
        static Graphics reusableScreenGfx = null;
        static Bitmap reusableScaledBmp = null;
        static Graphics reusableScaledGfx = null;
        static int cachedW = 0, cachedH = 0, cachedOutW = 0, cachedOutH = 0;
        static readonly MemoryStream reusableMs = new MemoryStream(131072);
        static readonly EncoderParameters reusableEp = new EncoderParameters(1);

        static void CaptureLoop()
        {
            while (!isStopping)
            {
                int delay = Math.Max(15, 1000 / Math.Max(5, Math.Min(60, targetFps)));
                try
                {
                    var authed = clients.Values.Where(c => c.IsAuthenticated && c.AllowDisplay && c.IsSendingFrame == 0).ToList();
                    if (authed.Count > 0)
                    {
                        byte[] jpeg = CaptureScreenJpeg(currentQuality);
                        if (jpeg != null && jpeg.Length > 0)
                        {
                            byte[] frame = new byte[9 + jpeg.Length];
                            frame[0] = 0x01;
                            byte[] tsBytes = BitConverter.GetBytes(UnixTimeMs());
                            Buffer.BlockCopy(tsBytes, 0, frame, 1, 8);
                            Buffer.BlockCopy(jpeg, 0, frame, 9, jpeg.Length);

                            foreach (var c in authed) c.SendBinary(frame);
                        }
                    }
                }
                catch { }
                Thread.Sleep(delay);
            }
        }

        static byte[] CaptureScreenJpeg(int quality)
        {
            Size sc = GetScreenBounds();
            int w = sc.Width;
            int h = sc.Height;
            if (w <= 0 || h <= 0) return null;

            int maxW = quality >= 80 ? w : 1280;
            int outW = w > maxW ? maxW : w;
            int outH = w > maxW ? (int)Math.Round((double)h * maxW / w) : h;

            try
            {
                if (reusableScreenBmp == null || cachedW != w || cachedH != h)
                {
                    if (reusableScreenGfx != null) reusableScreenGfx.Dispose();
                    if (reusableScreenBmp != null) reusableScreenBmp.Dispose();
                    reusableScreenBmp = new Bitmap(w, h, PixelFormat.Format24bppRgb);
                    reusableScreenGfx = Graphics.FromImage(reusableScreenBmp);
                    cachedW = w;
                    cachedH = h;
                }

                reusableScreenGfx.CopyFromScreen(0, 0, 0, 0, new Size(w, h), CopyPixelOperation.SourceCopy);

                Bitmap targetBmp = reusableScreenBmp;
                if (outW != w || outH != h)
                {
                    if (reusableScaledBmp == null || cachedOutW != outW || cachedOutH != outH)
                    {
                        if (reusableScaledGfx != null) reusableScaledGfx.Dispose();
                        if (reusableScaledBmp != null) reusableScaledBmp.Dispose();
                        reusableScaledBmp = new Bitmap(outW, outH, PixelFormat.Format24bppRgb);
                        reusableScaledGfx = Graphics.FromImage(reusableScaledBmp);
                        reusableScaledGfx.CompositingMode = CompositingMode.SourceCopy;
                        reusableScaledGfx.CompositingQuality = CompositingQuality.HighSpeed;
                        reusableScaledGfx.InterpolationMode = InterpolationMode.Bilinear;
                        reusableScaledGfx.SmoothingMode = SmoothingMode.None;
                        reusableScaledGfx.PixelOffsetMode = PixelOffsetMode.HighSpeed;
                        cachedOutW = outW;
                        cachedOutH = outH;
                    }
                    reusableScaledGfx.DrawImage(reusableScreenBmp, 0, 0, outW, outH);
                    targetBmp = reusableScaledBmp;
                }

                reusableMs.Position = 0;
                reusableMs.SetLength(0);
                reusableEp.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, (long)quality);
                targetBmp.Save(reusableMs, jpegEncoder, reusableEp);
                return reusableMs.ToArray();
            }
            catch
            {
                return null;
            }
        }

        static void HandleTcpConnection(TcpClient tcp)
        {
            try
            {
                tcp.NoDelay = true;
                NetworkStream stream = tcp.GetStream();
                string remoteIp = ((IPEndPoint)tcp.Client.RemoteEndPoint).Address.ToString();
                if (remoteIp.StartsWith("::ffff:", StringComparison.OrdinalIgnoreCase)) remoteIp = remoteIp.Substring(7);

                // Read HTTP header
                List<byte> headerBytes = new List<byte>();
                int b;
                while ((b = stream.ReadByte()) != -1)
                {
                    headerBytes.Add((byte)b);
                    int count = headerBytes.Count;
                    if (count >= 4 &&
                        headerBytes[count - 4] == '\r' && headerBytes[count - 3] == '\n' &&
                        headerBytes[count - 2] == '\r' && headerBytes[count - 1] == '\n')
                        break;
                    if (count > 16384) { tcp.Close(); return; }
                }

                if (headerBytes.Count == 0) { tcp.Close(); return; }
                string headerStr = Encoding.UTF8.GetString(headerBytes.ToArray());
                string[] lines = headerStr.Split(new[] { "\r\n" }, StringSplitOptions.None);
                string[] reqParts = lines[0].Split(' ');
                if (reqParts.Length < 2) { tcp.Close(); return; }

                string method = reqParts[0].ToUpperInvariant();
                string fullUrl = reqParts[1];
                string urlPath = fullUrl.Split('?')[0];

                var headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                for (int i = 1; i < lines.Length; i++)
                {
                    int idx = lines[i].IndexOf(':');
                    if (idx > 0)
                        headers[lines[i].Substring(0, idx).Trim()] = lines[i].Substring(idx + 1).Trim();
                }

                bool viaProxy = headers.ContainsKey("cf-connecting-ip") || headers.ContainsKey("x-forwarded-for") || headers.ContainsKey("cf-ray");
                bool isLocal = (remoteIp == "127.0.0.1" || remoteIp == "::1") && !viaProxy;
                if (headers.ContainsKey("cf-connecting-ip")) remoteIp = headers["cf-connecting-ip"];

                // Check WebSocket Upgrade
                if (headers.ContainsKey("Upgrade") && headers["Upgrade"].Equals("websocket", StringComparison.OrdinalIgnoreCase) && headers.ContainsKey("Sec-WebSocket-Key"))
                {
                    string wsKey = headers["Sec-WebSocket-Key"];
                    string acceptKey = Convert.ToBase64String(SHA1.Create().ComputeHash(Encoding.ASCII.GetBytes(wsKey + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")));
                    string hs = "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + acceptKey + "\r\n\r\n";
                    byte[] hsBytes = Encoding.UTF8.GetBytes(hs);
                    stream.Write(hsBytes, 0, hsBytes.Length);
                    HandleWebSocketClient(tcp, stream, remoteIp, isLocal);
                    return;
                }

                // Read HTTP Body if Content-Length > 0
                string bodyStr = "";
                if (headers.ContainsKey("Content-Length"))
                {
                    int contentLen;
                    if (int.TryParse(headers["Content-Length"], out contentLen) && contentLen > 0 && contentLen < 1048576)
                    {
                        byte[] bodyBuf = new byte[contentLen];
                        int readTotal = 0;
                        while (readTotal < contentLen)
                        {
                            int r = stream.Read(bodyBuf, readTotal, contentLen - readTotal);
                            if (r <= 0) break;
                            readTotal += r;
                        }
                        bodyStr = Encoding.UTF8.GetString(bodyBuf, 0, readTotal);
                    }
                }

                HandleHttpRequest(stream, method, fullUrl, urlPath, headers, bodyStr, isLocal);
                tcp.Close();
            }
            catch
            {
                try { tcp.Close(); } catch { }
            }
        }

        static void WriteJsonResponse(Stream stream, int statusCode, object obj)
        {
            byte[] body = Encoding.UTF8.GetBytes(json.Serialize(obj));
            WriteHttpResponse(stream, statusCode, "application/json; charset=utf-8", body, null);
        }

        static void WriteHttpResponse(Stream stream, int statusCode, string contentType, byte[] body, string extraHeaders)
        {
            string statusText = statusCode == 200 ? "OK" : (statusCode == 401 ? "Unauthorized" : (statusCode == 403 ? "Forbidden" : "Not Found"));
            StringBuilder sb = new StringBuilder();
            sb.AppendFormat("HTTP/1.1 {0} {1}\r\n", statusCode, statusText);
            sb.AppendFormat("Content-Type: {0}\r\n", contentType);
            sb.AppendFormat("Content-Length: {0}\r\n", body.Length);
            sb.Append("Cache-Control: no-cache, no-store, must-revalidate\r\n");
            sb.Append("Connection: close\r\n");
            if (!string.IsNullOrEmpty(extraHeaders)) sb.Append(extraHeaders);
            sb.Append("\r\n");
            byte[] hdr = Encoding.UTF8.GetBytes(sb.ToString());
            stream.Write(hdr, 0, hdr.Length);
            if (body.Length > 0) stream.Write(body, 0, body.Length);
            stream.Flush();
        }

        static void HandleHttpRequest(Stream stream, string method, string fullUrl, string urlPath, Dictionary<string, string> headers, string bodyStr, bool isLocal)
        {
            if (urlPath == "/api/info" && method == "GET")
            {
                Size sc = GetScreenBounds();
                WriteJsonResponse(stream, 200, new Dictionary<string, object>
                {
                    { "version", Program.AppVersion },
                    { "deviceId", deviceId },
                    { "deviceName", deviceName },
                    { "platform", "win32" },
                    { "screen", new Dictionary<string, int> { { "width", sc.Width }, { "height", sc.Height } } },
                    { "isLocalHost", isLocal },
                    { "temporaryPin", isLocal ? temporaryPin : null },
                    { "hasMasterPassword", !string.IsNullOrEmpty(passwordHash) },
                    { "autostart", IsAutostartEnabled() },
                    { "publicTunnelUrl", string.IsNullOrEmpty(publicTunnelUrl) ? null : publicTunnelUrl },
                    { "lanIps", GetLocalIps() },
                    { "port", serverPort }
                });
                return;
            }

            if (urlPath.StartsWith("/api/settings/") && !isLocal)
            {
                WriteJsonResponse(stream, 403, new Dictionary<string, object> { { "error", "Solo permitido en la PC anfitriona." } });
                return;
            }

            if (urlPath == "/api/settings/shutdown" && method == "POST")
            {
                string ctrl = headers.ContainsKey("x-anypc-control") ? headers["x-anypc-control"] : "";
                if (ctrl != "local-upgrade")
                {
                    WriteJsonResponse(stream, 403, new Dictionary<string, object> { { "error", "Header de control requerido." } });
                    return;
                }
                WriteJsonResponse(stream, 200, new Dictionary<string, object> { { "success", true } });
                ThreadPool.QueueUserWorkItem(_ =>
                {
                    Thread.Sleep(100);
                    if (OnShutdownRequested != null) OnShutdownRequested();
                    else { Stop(); Environment.Exit(0); }
                });
                return;
            }

            if (urlPath == "/api/settings/password" && method == "POST")
            {
                var data = string.IsNullOrEmpty(bodyStr) ? new Dictionary<string, object>() : json.Deserialize<Dictionary<string, object>>(bodyStr);
                string curKey = data.ContainsKey("currentKey") && data["currentKey"] != null ? data["currentKey"].ToString() : "";
                string newPwd = data.ContainsKey("newPassword") && data["newPassword"] != null ? data["newPassword"].ToString() : "";

                if (!string.IsNullOrEmpty(passwordHash))
                {
                    bool validMaster = HashPassword(curKey, passwordSalt) == passwordHash;
                    bool validPin = curKey == temporaryPin;
                    if (!validMaster && !validPin)
                    {
                        WriteJsonResponse(stream, 401, new Dictionary<string, object> { { "error", "La clave actual ingresada es incorrecta." } });
                        return;
                    }
                }

                if (string.IsNullOrEmpty(newPwd) || newPwd.Length < 6)
                {
                    WriteJsonResponse(stream, 400, new Dictionary<string, object> { { "error", "La nueva contraseña debe tener al menos 6 caracteres." } });
                    return;
                }

                passwordSalt = Guid.NewGuid().ToString("N");
                passwordHash = HashPassword(newPwd, passwordSalt);
                SaveConfig();
                SetAutostart(true, Assembly.GetExecutingAssembly().Location);
                WriteJsonResponse(stream, 200, new Dictionary<string, object>
                {
                    { "success", true },
                    { "autostart", true },
                    { "message", "Contraseña guardada e inicio en segundo plano con Windows activado." }
                });
                return;
            }

            if (urlPath == "/api/settings/remove-password" && method == "POST")
            {
                passwordHash = null;
                passwordSalt = null;
                SaveConfig();
                WriteJsonResponse(stream, 200, new Dictionary<string, object> { { "success", true } });
                return;
            }

            if (urlPath == "/api/settings/regenerate-pin" && method == "POST")
            {
                temporaryPin = new Random(Guid.NewGuid().GetHashCode()).Next(100000, 999999).ToString();
                SaveConfig();
                WriteJsonResponse(stream, 200, new Dictionary<string, object> { { "success", true }, { "newPin", temporaryPin } });
                return;
            }

            if (urlPath == "/api/settings/autostart")
            {
                if (method == "GET")
                {
                    WriteJsonResponse(stream, 200, new Dictionary<string, object> { { "enabled", IsAutostartEnabled() } });
                    return;
                }
                var data = string.IsNullOrEmpty(bodyStr) ? new Dictionary<string, object>() : json.Deserialize<Dictionary<string, object>>(bodyStr);
                bool en = data.ContainsKey("enabled") && Convert.ToBoolean(data["enabled"]);
                SetAutostart(en, Assembly.GetExecutingAssembly().Location);
                WriteJsonResponse(stream, 200, new Dictionary<string, object> { { "success", true }, { "enabled", en } });
                return;
            }

            if (urlPath == "/api/settings/install" && method == "POST")
            {
                bool ok = InstallShortcutsAndApp();
                WriteJsonResponse(stream, 200, new Dictionary<string, object> { { "success", ok }, { "message", "Instalado en Escritorio y Menú Inicio." } });
                return;
            }

            if (urlPath == "/api/lan_peers" && method == "GET")
            {
                long now = UnixTimeMs();
                var active = lanPeers.Values.Where(p => now - Convert.ToInt64(p["lastSeen"]) < 15000).ToList();
                WriteJsonResponse(stream, 200, new Dictionary<string, object> { { "peers", active } });
                return;
            }

            if (urlPath == "/api/peers/lookup" && method == "GET")
            {
                string qId = "";
                int qIdx = fullUrl.IndexOf("id=", StringComparison.OrdinalIgnoreCase);
                if (qIdx >= 0) qId = Uri.UnescapeDataString(fullUrl.Substring(qIdx + 3).Split('&')[0]);
                string clean = NormalizeId(qId);

                List<string> candidateUrls = new List<string>();
                Dictionary<string, object> lanPeer;
                if (lanPeers.TryGetValue(clean, out lanPeer) && (UnixTimeMs() - Convert.ToInt64(lanPeer["lastSeen"]) < 15000))
                {
                    candidateUrls.Add("ws://" + lanPeer["ip"] + ":" + lanPeer["port"]);
                }

                var cloudPeer = LookupCloudPeer(clean);
                if (cloudPeer != null)
                {
                    if (cloudPeer.ContainsKey("lanIps") && cloudPeer["lanIps"] is System.Collections.IEnumerable)
                    {
                        int cPort = cloudPeer.ContainsKey("port") && cloudPeer["port"] != null ? Convert.ToInt32(cloudPeer["port"]) : 5050;
                        foreach (object ipObj in (System.Collections.IEnumerable)cloudPeer["lanIps"])
                        {
                            if (ipObj != null && !ipObj.ToString().StartsWith("192.168.56."))
                            {
                                string lUrl = "ws://" + ipObj.ToString() + ":" + cPort;
                                if (!candidateUrls.Contains(lUrl)) candidateUrls.Add(lUrl);
                            }
                        }
                    }
                    string tUrl = cloudPeer.ContainsKey("tunnelUrl") && cloudPeer["tunnelUrl"] != null ? cloudPeer["tunnelUrl"].ToString() : "";
                    if (!string.IsNullOrEmpty(tUrl))
                    {
                        string wsUrl = Regex.Replace(tUrl, "^http", "ws", RegexOptions.IgnoreCase);
                        if (!candidateUrls.Contains(wsUrl)) candidateUrls.Add(wsUrl);
                    }
                }

                if (candidateUrls.Count > 0)
                {
                    WriteJsonResponse(stream, 200, new Dictionary<string, object>
                    {
                        { "found", true },
                        { "type", lanPeer != null ? "lan" : "wan" },
                        { "peer", (object)cloudPeer ?? lanPeer },
                        { "url", candidateUrls[0] },
                        { "candidateUrls", candidateUrls }
                    });
                    return;
                }

                WriteJsonResponse(stream, 200, new Dictionary<string, object> { { "found", false } });
                return;
            }

            if (urlPath.Equals("/AnyPC.exe", StringComparison.OrdinalIgnoreCase))
            {
                byte[] exeBytes = null;
                using (FileStream fs = new FileStream(Assembly.GetExecutingAssembly().Location, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
                using (MemoryStream ms = new MemoryStream())
                {
                    fs.CopyTo(ms);
                    exeBytes = ms.ToArray();
                }
                WriteHttpResponse(stream, 200, "application/octet-stream", exeBytes, "Content-Disposition: attachment; filename=\"AnyPC.exe\"\r\n");
                return;
            }

            // Serve static files from local public\ folder (if running in repo) or Embedded Assembly Resources
            string relName = urlPath == "/" ? "index.html" : urlPath.TrimStart('/');
            if (relName.Contains(".."))
            {
                WriteHttpResponse(stream, 403, "text/plain", Encoding.UTF8.GetBytes("Forbidden"), null);
                return;
            }

            byte[] content = null;
            string localPublic = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "public", relName);
            if (File.Exists(localPublic))
            {
                try { content = File.ReadAllBytes(localPublic); } catch { }
            }

            if (content == null)
            {
                Assembly asm = Assembly.GetExecutingAssembly();
                string[] resCandidates = new[] { relName, "public/" + relName, "public\\" + relName, "public." + relName };
                foreach (string cName in resCandidates)
                {
                    using (Stream rs = asm.GetManifestResourceStream(cName))
                    {
                        if (rs != null)
                        {
                            using (MemoryStream ms = new MemoryStream())
                            {
                                rs.CopyTo(ms);
                                content = ms.ToArray();
                                break;
                            }
                        }
                    }
                }
            }

            if (content == null)
            {
                WriteHttpResponse(stream, 404, "text/plain", Encoding.UTF8.GetBytes("404 Not Found"), null);
                return;
            }

            string ext = Path.GetExtension(relName).ToLowerInvariant();
            string mime = ext == ".html" ? "text/html; charset=utf-8" :
                          ext == ".css" ? "text/css; charset=utf-8" :
                          ext == ".js" ? "application/javascript; charset=utf-8" :
                          ext == ".ico" ? "image/x-icon" :
                          ext == ".png" ? "image/png" : "application/octet-stream";
            WriteHttpResponse(stream, 200, mime, content, null);
        }

        static void BroadcastToHostMonitors(object msgObj)
        {
            string str = json.Serialize(msgObj);
            foreach (var c in clients.Values)
            {
                if (c.IsHostMonitor) c.SendText(str);
            }
        }

        static void HandleWebSocketClient(TcpClient tcp, Stream stream, string clientIp, bool isLocal)
        {
            var client = new WsClient { Stream = stream, Ip = clientIp, IsLocal = isLocal };
            clients[client.Id] = client;

            try
            {
                while (tcp.Connected)
                {
                    int b0 = stream.ReadByte();
                    int b1 = stream.ReadByte();
                    if (b0 == -1 || b1 == -1) break;

                    int opcode = b0 & 0x0F;
                    if (opcode == 0x08) break; // Close

                    bool masked = (b1 & 0x80) != 0;
                    long payloadLen = b1 & 0x7F;
                    if (payloadLen == 126)
                    {
                        payloadLen = (stream.ReadByte() << 8) | stream.ReadByte();
                    }
                    else if (payloadLen == 127)
                    {
                        payloadLen = 0;
                        for (int i = 0; i < 8; i++) payloadLen = (payloadLen << 8) | (uint)stream.ReadByte();
                    }

                    byte[] mask = new byte[4];
                    if (masked)
                    {
                        for (int i = 0; i < 4; i++) mask[i] = (byte)stream.ReadByte();
                    }

                    if (payloadLen > 30000000) break;
                    byte[] payload = new byte[payloadLen];
                    int read = 0;
                    while (read < payloadLen)
                    {
                        int r = stream.Read(payload, read, (int)payloadLen - read);
                        if (r <= 0) break;
                        read += r;
                    }

                    if (masked)
                    {
                        for (int i = 0; i < payload.Length; i++) payload[i] ^= mask[i % 4];
                    }

                    if (opcode == 0x01) // Text frame
                    {
                        string text = Encoding.UTF8.GetString(payload);
                        ProcessWsMessage(client, text);
                    }
                }
            }
            catch { }
            finally
            {
                WsClient removed;
                clients.TryRemove(client.Id, out removed);
                if (client.IsAuthenticated)
                {
                    BroadcastToHostMonitors(new Dictionary<string, object> { { "type", "active_session_ended" }, { "clientName", client.ClientName } });
                }
                if (!string.IsNullOrEmpty(client.RequestId))
                {
                    ConsentReq cr;
                    if (pendingConsents.TryRemove(client.RequestId, out cr))
                    {
                        try { cr.TimeoutTimer.Dispose(); } catch { }
                        BroadcastToHostMonitors(new Dictionary<string, object> { { "type", "incoming_request_cancelled" }, { "requestId", client.RequestId } });
                    }
                }
            }
        }

        static void ProcessWsMessage(WsClient ws, string rawJson)
        {
            var data = json.Deserialize<Dictionary<string, object>>(rawJson);
            if (data == null || !data.ContainsKey("type")) return;
            string type = data["type"].ToString();

            if (type == "register_host_monitor")
            {
                if (!ws.IsLocal) { ws.SendText(json.Serialize(new { type = "host_monitor_denied" })); return; }
                ws.IsHostMonitor = true;
                ws.SendText(json.Serialize(new { type = "host_monitor_registered" }));

                // Replay any pending consent requests so a newly woken UI window immediately displays the modal
                long nowMs = UnixTimeMs();
                foreach (var kv in pendingConsents)
                {
                    var pending = kv.Value;
                    if (pending != null && pending.Client != null)
                    {
                        int elapsedSec = (int)Math.Max(0, (nowMs - pending.CreatedAtMs) / 1000);
                        int remSec = Math.Max(5, 35 - elapsedSec);
                        ws.SendText(json.Serialize(new Dictionary<string, object>
                        {
                            { "type", "incoming_request" },
                            { "requestId", pending.RequestId },
                            { "clientName", pending.Client.ClientName },
                            { "clientDeviceId", pending.Client.ClientDeviceId },
                            { "clientIp", pending.Client.Ip },
                            { "profile", pending.Client.PermissionProfile },
                            { "timeoutSec", remSec }
                        }));
                    }
                }

                // Replay active session state if an unattended or remote session is already connected
                var activeClient = clients.Values.FirstOrDefault(c => c.IsAuthenticated && !c.IsHostMonitor);
                if (activeClient != null)
                {
                    ws.SendText(json.Serialize(new Dictionary<string, object>
                    {
                        { "type", "active_session_started" },
                        { "clientName", activeClient.ClientName },
                        { "visitorName", activeClient.ClientName },
                        { "clientDeviceId", activeClient.ClientDeviceId },
                        { "visitorId", activeClient.ClientDeviceId },
                        { "clientIp", activeClient.Ip },
                        { "visitorIp", activeClient.Ip },
                        { "profile", activeClient.PermissionProfile }
                    }));
                }
                return;
            }

            if (type == "auth")
            {
                string key = data.ContainsKey("key") && data["key"] != null ? data["key"].ToString() : "";
                bool validMaster = !string.IsNullOrEmpty(passwordHash) && HashPassword(key, passwordSalt) == passwordHash;
                bool validPin = !string.IsNullOrEmpty(temporaryPin) && key == temporaryPin;
                if (validMaster || validPin)
                {
                    ws.IsAuthenticated = true;
                    ws.PermissionProfile = data.ContainsKey("profile") && data["profile"] != null ? data["profile"].ToString() : "full";
                    ws.ClientName = data.ContainsKey("clientName") && data["clientName"] != null ? data["clientName"].ToString() : "Cliente Remoto";
                    ws.ClientDeviceId = data.ContainsKey("clientDeviceId") && data["clientDeviceId"] != null ? data["clientDeviceId"].ToString() : "ANYPC-REMOTE";

                    Size scAuth = GetScreenBounds();
                    ws.SendText(json.Serialize(new Dictionary<string, object>
                    {
                        { "type", "auth_ok" },
                        { "deviceId", deviceId },
                        { "deviceName", deviceName },
                        { "screen", new Dictionary<string, int> { { "width", scAuth.Width }, { "height", scAuth.Height } } },
                        { "profile", ws.PermissionProfile }
                    }));

                    BroadcastToHostMonitors(new Dictionary<string, object>
                    {
                        { "type", "active_session_started" },
                        { "clientName", ws.ClientName },
                        { "visitorName", ws.ClientName },
                        { "clientDeviceId", ws.ClientDeviceId },
                        { "visitorId", ws.ClientDeviceId },
                        { "clientIp", ws.Ip },
                        { "visitorIp", ws.Ip },
                        { "profile", ws.PermissionProfile }
                    });

                    if (OnSessionStartedNotification != null)
                    {
                        OnSessionStartedNotification(ws.ClientName, ws.ClientDeviceId);
                    }
                }
                else
                {
                    ws.SendText(json.Serialize(new Dictionary<string, object> { { "type", "auth_fail" }, { "error", "Contraseña o PIN incorrecto." } }));
                }
                return;
            }

            if (type == "request_consent")
            {
                string reqId = "req_" + Guid.NewGuid().ToString("N").Substring(0, 8);
                ws.RequestId = reqId;
                ws.ClientName = data.ContainsKey("clientName") && data["clientName"] != null ? data["clientName"].ToString() : "Laptop Remota";
                ws.ClientDeviceId = data.ContainsKey("clientDeviceId") && data["clientDeviceId"] != null ? data["clientDeviceId"].ToString() : "ANYPC-REMOTE";
                ws.PermissionProfile = data.ContainsKey("profile") && data["profile"] != null ? data["profile"].ToString() : "full";

                var cr = new ConsentReq { RequestId = reqId, Client = ws, CreatedAtMs = UnixTimeMs() };
                cr.TimeoutTimer = new System.Threading.Timer(_ =>
                {
                    ConsentReq removed;
                    if (pendingConsents.TryRemove(reqId, out removed))
                    {
                        ws.SendText(json.Serialize(new Dictionary<string, object> { { "type", "consent_timeout" }, { "error", "El anfitrión no respondió a la solicitud." } }));
                        BroadcastToHostMonitors(new Dictionary<string, object> { { "type", "incoming_request_expired" }, { "requestId", reqId } });
                    }
                }, null, 35000, Timeout.Infinite);
                pendingConsents[reqId] = cr;

                bool hasMonitor = clients.Values.Any(c => c.IsHostMonitor);
                BroadcastToHostMonitors(new Dictionary<string, object>
                {
                    { "type", "incoming_request" },
                    { "requestId", reqId },
                    { "clientName", ws.ClientName },
                    { "clientDeviceId", ws.ClientDeviceId },
                    { "clientIp", ws.Ip },
                    { "profile", ws.PermissionProfile },
                    { "timeoutSec", 35 }
                });
                if (!hasMonitor && OnWakeHostUiRequested != null)
                {
                    OnWakeHostUiRequested(ws.ClientName, ws.ClientDeviceId);
                }
                ws.SendText(json.Serialize(new Dictionary<string, object> { { "type", "waiting_for_host" }, { "requestId", reqId } }));
                return;
            }

            if (type == "respond_consent" && ws.IsLocal && ws.IsHostMonitor)
            {
                string reqId = data.ContainsKey("requestId") ? data["requestId"].ToString() : "";
                ConsentReq cr;
                if (!pendingConsents.TryRemove(reqId, out cr)) return;
                try { cr.TimeoutTimer.Dispose(); } catch { }

                bool accepted = (data.ContainsKey("action") && data["action"].ToString() == "accept") ||
                                (data.ContainsKey("accept") && Convert.ToBoolean(data["accept"]));
                if (accepted)
                {
                    cr.Client.IsAuthenticated = true;
                    Size scConsent = GetScreenBounds();
                    cr.Client.SendText(json.Serialize(new Dictionary<string, object>
                    {
                        { "type", "auth_ok" },
                        { "deviceId", deviceId },
                        { "deviceName", deviceName },
                        { "screen", new Dictionary<string, int> { { "width", scConsent.Width }, { "height", scConsent.Height } } },
                        { "profile", cr.Client.PermissionProfile }
                    }));

                    BroadcastToHostMonitors(new Dictionary<string, object>
                    {
                        { "type", "active_session_started" },
                        { "clientName", cr.Client.ClientName },
                        { "visitorName", cr.Client.ClientName },
                        { "clientDeviceId", cr.Client.ClientDeviceId },
                        { "visitorId", cr.Client.ClientDeviceId },
                        { "clientIp", cr.Client.Ip },
                        { "visitorIp", cr.Client.Ip },
                        { "profile", cr.Client.PermissionProfile }
                    });
                }
                else
                {
                    cr.Client.SendText(json.Serialize(new Dictionary<string, object> { { "type", "auth_fail" }, { "error", "El anfitrión rechazó la solicitud." } }));
                }
                return;
            }

            if (type == "terminate_sessions" && ws.IsLocal)
            {
                foreach (var c in clients.Values)
                {
                    if (c.Id != ws.Id && c.IsAuthenticated)
                    {
                        c.IsAuthenticated = false;
                        c.SendText(json.Serialize(new Dictionary<string, object> { { "type", "session_terminated" }, { "error", "El anfitrión ha finalizado la sesión." } }));
                    }
                }
                return;
            }

            if (type == "chat_message")
            {
                string msgStr = json.Serialize(new Dictionary<string, object>
                {
                    { "type", "chat_message" },
                    { "sender", data.ContainsKey("sender") ? data["sender"].ToString() : "Usuario" },
                    { "text", data.ContainsKey("text") ? data["text"].ToString() : "" },
                    { "time", DateTime.Now.ToString("HH:mm") }
                });
                foreach (var c in clients.Values)
                {
                    if (c.Id != ws.Id && (c.IsHostMonitor || c.IsAuthenticated)) c.SendText(msgStr);
                }
                return;
            }

            if (type == "update_permissions" && ws.IsLocal && ws.IsHostMonitor)
            {
                var perms = data.ContainsKey("permissions") && data["permissions"] is Dictionary<string, object>
                    ? (Dictionary<string, object>)data["permissions"]
                    : new Dictionary<string, object>();
                string prof = data.ContainsKey("profile") && data["profile"] != null ? data["profile"].ToString() : "full";
                foreach (var c in clients.Values)
                {
                    if (c.IsAuthenticated && !c.IsHostMonitor)
                    {
                        c.PermissionProfile = prof;
                        if (perms.ContainsKey("input")) c.AllowInput = Convert.ToBoolean(perms["input"]);
                        if (perms.ContainsKey("clipboard")) c.AllowClipboard = Convert.ToBoolean(perms["clipboard"]);
                        if (perms.ContainsKey("files")) c.AllowFiles = Convert.ToBoolean(perms["files"]);
                        if (perms.ContainsKey("shortcuts")) c.AllowShortcuts = Convert.ToBoolean(perms["shortcuts"]);
                        if (perms.ContainsKey("display")) c.AllowDisplay = Convert.ToBoolean(perms["display"]);
                        c.SendText(json.Serialize(new Dictionary<string, object>
                        {
                            { "type", "permissions_updated" },
                            { "profile", c.PermissionProfile },
                            { "permissions", new Dictionary<string, bool>
                                {
                                    { "input", c.AllowInput },
                                    { "clipboard", c.AllowClipboard },
                                    { "files", c.AllowFiles },
                                    { "shortcuts", c.AllowShortcuts },
                                    { "display", c.AllowDisplay }
                                }
                            }
                        }));
                    }
                }
                return;
            }

            if (type == "file_transfer")
            {
                if (!ws.IsHostMonitor && (!ws.IsAuthenticated || !ws.AllowFiles))
                {
                    ws.SendText(json.Serialize(new Dictionary<string, object> { { "type", "file_transfer_blocked" }, { "error", "El anfitrión ha desactivado la transferencia de archivos." } }));
                    return;
                }
                string fileMsg = json.Serialize(new Dictionary<string, object>
                {
                    { "type", "file_transfer" },
                    { "sender", data.ContainsKey("sender") ? data["sender"].ToString() : "Usuario" },
                    { "fileName", data.ContainsKey("fileName") ? data["fileName"].ToString() : "archivo" },
                    { "fileSize", data.ContainsKey("fileSize") ? data["fileSize"] : 0 },
                    { "dataUrl", data.ContainsKey("dataUrl") ? data["dataUrl"].ToString() : "" },
                    { "time", DateTime.Now.ToString("HH:mm") }
                });
                foreach (var c in clients.Values)
                {
                    if (c.Id != ws.Id && (c.IsHostMonitor || c.IsAuthenticated)) c.SendText(fileMsg);
                }
                return;
            }

            if (type == "ping")
            {
                ws.SendText(json.Serialize(new Dictionary<string, object>
                {
                    { "type", "pong" },
                    { "clientTime", data.ContainsKey("clientTime") ? data["clientTime"] : 0 }
                }));
                return;
            }

            if (!ws.IsAuthenticated) return;

            if (type == "text" && data.ContainsKey("text"))
            {
                if (!ws.AllowClipboard) return;
                try { SendKeys.SendWait(data["text"].ToString()); } catch { }
                return;
            }
            else if (type == "shortcut")
            {
                if (!ws.AllowShortcuts) return;
                string sc = (data.ContainsKey("action") ? data["action"].ToString() : (data.ContainsKey("name") ? data["name"].ToString() : "")).ToLowerInvariant();
                if (sc == "lock") LockWorkStation();
                else if (sc == "taskmgr") SendKeyCombo(0x11, 0x10, 0x1B); // Ctrl + Shift + Esc
                else if (sc == "desktop") SendKeyCombo(0x5B, 0x44);       // Win + D
                else if (sc == "alttab") SendKeyCombo(0x12, 0x09);        // Alt + Tab
                else if (sc == "esc") SendKeyCombo(0x1B);                 // Escape
                return;
            }
            else if (type == "set_quality" && data.ContainsKey("quality"))
            {
                currentQuality = Math.Max(10, Math.Min(95, Convert.ToInt32(data["quality"])));
                return;
            }
            else if (type == "settings")
            {
                if (data.ContainsKey("quality")) currentQuality = Math.Max(10, Math.Min(95, Convert.ToInt32(data["quality"])));
                if (data.ContainsKey("fps")) targetFps = Math.Max(5, Math.Min(60, Convert.ToInt32(data["fps"])));
                return;
            }

            if (ws.PermissionProfile == "view_only" || !ws.AllowInput) return;

            if (type == "move" || type == "mouse_move")
            {
                SetCursorPos(Convert.ToInt32(data["x"]), Convert.ToInt32(data["y"]));
            }
            else if (type == "mouse")
            {
                if (data.ContainsKey("x") && data.ContainsKey("y"))
                    SetCursorPos(Convert.ToInt32(data["x"]), Convert.ToInt32(data["y"]));
                int btn = data.ContainsKey("btn") ? Convert.ToInt32(data["btn"]) : 0;
                string act = data.ContainsKey("action") ? data["action"].ToString() : "";
                if (act == "down")
                {
                    if (btn == 0) SendMouseFlags(MOUSEEVENTF_LEFTDOWN);
                    else if (btn == 2) SendMouseFlags(MOUSEEVENTF_RIGHTDOWN);
                    else if (btn == 1) SendMouseFlags(MOUSEEVENTF_MIDDLEDOWN);
                }
                else if (act == "up")
                {
                    if (btn == 0) SendMouseFlags(MOUSEEVENTF_LEFTUP);
                    else if (btn == 2) SendMouseFlags(MOUSEEVENTF_RIGHTUP);
                    else if (btn == 1) SendMouseFlags(MOUSEEVENTF_MIDDLEUP);
                }
                else if (act == "dblclick")
                {
                    SendMouseFlags(MOUSEEVENTF_LEFTDOWN);
                    SendMouseFlags(MOUSEEVENTF_LEFTUP);
                    Thread.Sleep(25);
                    SendMouseFlags(MOUSEEVENTF_LEFTDOWN);
                    SendMouseFlags(MOUSEEVENTF_LEFTUP);
                }
            }
            else if (type == "wheel")
            {
                int dy = data.ContainsKey("deltaY") ? Convert.ToInt32(data["deltaY"]) : 0;
                int winDelta = dy > 0 ? -120 : (dy < 0 ? 120 : 0);
                if (winDelta != 0) SendMouseFlags(MOUSEEVENTF_WHEEL, winDelta);
            }
            else if (type == "key")
            {
                ushort vk = Convert.ToUInt16(data["vk"]);
                string act = data.ContainsKey("action") ? data["action"].ToString() : "";
                SendKey(vk, act == "up");
            }
        }

        public static bool IsAutostartEnabled()
        {
            try
            {
                using (RegistryKey key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run", false))
                {
                    return key != null && key.GetValue("AnyPC") != null;
                }
            }
            catch { return false; }
        }

        static string EnsureInstalledBinary()
        {
            string currentExe = Assembly.GetExecutingAssembly().Location;
            try
            {
                string installDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "AnyPC");
                Directory.CreateDirectory(installDir);
                string installedExe = Path.Combine(installDir, "AnyPC.exe");
                if (!string.Equals(currentExe, installedExe, StringComparison.OrdinalIgnoreCase))
                {
                    File.Copy(currentExe, installedExe, true);
                }
                return installedExe;
            }
            catch
            {
                return currentExe;
            }
        }

        public static void SetAutostart(bool enable, string exePath)
        {
            try
            {
                using (RegistryKey key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run", true))
                {
                    if (key == null) return;
                    if (enable)
                    {
                        string targetExe = EnsureInstalledBinary();
                        key.SetValue("AnyPC", "\"" + targetExe + "\" --silent");
                    }
                    else
                    {
                        key.DeleteValue("AnyPC", false);
                    }
                }
            }
            catch { }
        }

        static bool InstallShortcutsAndApp()
        {
            try
            {
                string installedExe = EnsureInstalledBinary();
                string installDir = Path.GetDirectoryName(installedExe);

                string desktopLnk = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "AnyPC Enterprise.lnk");
                string startMenuLnk = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "AnyPC Enterprise.lnk");

                CreateShortcut(desktopLnk, installedExe, installDir);
                CreateShortcut(startMenuLnk, installedExe, installDir);
                SetAutostart(true, installedExe);
                return true;
            }
            catch
            {
                return false;
            }
        }

        [ComImport]
        [Guid("00021401-0000-0000-C000-000000000046")]
        class ShellLink { }

        [ComImport]
        [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        [Guid("000214F9-0000-0000-C000-000000000046")]
        interface IShellLinkW
        {
            void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszFile, int cchMaxPath, IntPtr pfd, int fFlags);
            void GetIDList(out IntPtr ppidl);
            void SetIDList(IntPtr pidl);
            void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszName, int cchMaxName);
            void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string pszName);
            void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszDir, int cchMaxPath);
            void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string pszDir);
            void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszArgs, int cchMaxPath);
            void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string pszArgs);
            void GetHotkey(out short pwHotkey);
            void SetHotkey(short wHotkey);
            void GetShowCmd(out int piShowCmd);
            void SetShowCmd(int iShowCmd);
            void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszIconPath, int cchIconPath, out int piIcon);
            void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string pszIconPath, int iIcon);
            void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string pszPathRel, int dwReserved);
            void Resolve(IntPtr hwnd, int fFlags);
            void SetPath([MarshalAs(UnmanagedType.LPWStr)] string pszFile);
        }

        [ComImport]
        [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        [Guid("0000010b-0000-0000-C000-000000000046")]
        interface IPersistFile
        {
            void GetClassID(out Guid pClassID);
            [PreserveSig] int IsDirty();
            void Load([MarshalAs(UnmanagedType.LPWStr)] string pszFileName, uint dwMode);
            void Save([MarshalAs(UnmanagedType.LPWStr)] string pszFileName, [MarshalAs(UnmanagedType.Bool)] bool fRemember);
            void SaveCompleted([MarshalAs(UnmanagedType.LPWStr)] string pszFileName);
            void GetCurFile([MarshalAs(UnmanagedType.LPWStr)] out string ppszFileName);
        }

        static void CreateShortcut(string lnkPath, string targetExe, string workDir)
        {
            Thread staThread = new Thread(() =>
            {
                try
                {
                    IShellLinkW link = (IShellLinkW)new ShellLink();
                    link.SetPath(targetExe);
                    link.SetWorkingDirectory(workDir);
                    link.SetDescription("AnyPC Enterprise Remote Desktop");
                    link.SetIconLocation(targetExe, 0);
                    IPersistFile file = (IPersistFile)link;
                    file.Save(lnkPath, false);
                }
                catch { }
            });
            staThread.SetApartmentState(ApartmentState.STA);
            staThread.Start();
            staThread.Join(3000);
        }
    }
}
