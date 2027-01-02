using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing.Imaging;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

[assembly: AssemblyTitle("AnyPC Enterprise Service Desktop Worker")]
[assembly: AssemblyDescription("AnyPC Enterprise Pre-Login & Winlogon Desktop Worker")]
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
            Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData),
            "AnyPC"
        );
        public static readonly string BinDir = Path.Combine(AppDataRoot, "bin");
        public const int DefaultPort = 5050;
        public static int ActivePort = DefaultPort;

        static void Main(string[] args)
        {
            try { ServicePointManager.SecurityProtocol = (SecurityProtocolType)12288 | (SecurityProtocolType)3072; }
            catch { try { ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072; } catch { } }
            try
            {
                string selfPath = Assembly.GetExecutingAssembly().Location;
                if (File.Exists(selfPath + ".old")) File.Delete(selfPath + ".old");
                if (File.Exists(selfPath + ".new")) File.Delete(selfPath + ".new");
            }
            catch { }
            Directory.CreateDirectory(AppDataRoot);

            NativeServer.LogDiagnostic("Worker", "Iniciando AnyPCDesktopWorker en sesión " + Process.GetCurrentProcess().SessionId);

            NativeServer.OnShutdownRequested = () =>
            {
                NativeServer.Stop();
                Environment.Exit(0);
            };

            ManualResetEventSlim exitSignal = new ManualResetEventSlim(false);

            Thread stopWatcher = new Thread(() =>
            {
                try
                {
                    bool created;
                    using (EventWaitHandle stopEvt = new EventWaitHandle(false, EventResetMode.ManualReset, @"Global\AnyPCServiceStopEvent", out created))
                    {
                        stopEvt.WaitOne();
                        NativeServer.LogDiagnostic("Worker", "Evento de detención recibido.");
                        NativeServer.Stop();
                        exitSignal.Set();
                    }
                }
                catch { }
            }) { IsBackground = true };
            stopWatcher.Start();

            NativeServer.StartAsync(ActivePort);
            exitSignal.Wait();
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
