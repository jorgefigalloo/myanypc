using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net.Security;
using System.Net.Sockets;
using System.Security.Authentication;
using System.Security.Cryptography;
using System.Text;
using System.Threading;

namespace AnyPCApp
{
    static partial class NativeServer
    {
        static volatile bool relayConnected = false;
        static string lastRelayError = "";
        static Thread relayControlThread = null;
        static TcpClient activeRelayControlTcp = null;
        static int relayGeneration = 0;

        static string NormalizeRelayWsBase(string raw)
        {
            if (string.IsNullOrEmpty(raw)) return "";
            string trimmed = raw.Trim().TrimEnd('/');
            if (trimmed.Length == 0) return "";
            if (trimmed.StartsWith("wss://", StringComparison.OrdinalIgnoreCase) ||
                trimmed.StartsWith("ws://", StringComparison.OrdinalIgnoreCase))
                return trimmed;
            if (trimmed.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
                return "wss://" + trimmed.Substring(8);
            if (trimmed.StartsWith("http://", StringComparison.OrdinalIgnoreCase))
                return "ws://" + trimmed.Substring(7);
            return "wss://" + trimmed;
        }

        static string RelayUrlToHttpBase(string raw)
        {
            string wsBase = NormalizeRelayWsBase(raw);
            if (string.IsNullOrEmpty(wsBase)) return "";
            if (wsBase.StartsWith("wss://", StringComparison.OrdinalIgnoreCase))
                return "https://" + wsBase.Substring(6);
            if (wsBase.StartsWith("ws://", StringComparison.OrdinalIgnoreCase))
                return "http://" + wsBase.Substring(5);
            return wsBase;
        }

        static void StopRelayClient()
        {
            Interlocked.Increment(ref relayGeneration);
            relayConnected = false;
            try { if (activeRelayControlTcp != null) activeRelayControlTcp.Close(); } catch { }
            activeRelayControlTcp = null;
        }

        static void StartOrRestartRelayClient()
        {
            StopRelayClient();
            string wsBase = NormalizeRelayWsBase(relayUrl);
            if (string.IsNullOrEmpty(wsBase))
            {
                lastRelayError = "";
                BroadcastRelayStatus();
                return;
            }

            int gen = Interlocked.Increment(ref relayGeneration);
            relayControlThread = new Thread(() => RelayControlLoop(wsBase, gen)) { IsBackground = true };
            relayControlThread.Start();
        }

        static void BroadcastRelayStatus()
        {
            BroadcastToHostMonitors(new Dictionary<string, object>
            {
                { "type", "relay_status" },
                { "configured", !string.IsNullOrEmpty(NormalizeRelayWsBase(relayUrl)) },
                { "connected", relayConnected },
                { "relayUrl", NormalizeRelayWsBase(relayUrl) },
                { "lastError", string.IsNullOrEmpty(lastRelayError) ? null : lastRelayError }
            });
        }

        static void OpenOutboundWebSocket(string wsUrl, out TcpClient tcp, out Stream stream)
        {
            Uri uri = new Uri(wsUrl);
            bool isTls = uri.Scheme.Equals("wss", StringComparison.OrdinalIgnoreCase);
            int port = uri.IsDefaultPort ? (isTls ? 443 : 80) : uri.Port;

            tcp = new TcpClient();
            tcp.NoDelay = true;
            tcp.ReceiveTimeout = 15000;
            tcp.SendTimeout = 15000;
            tcp.Connect(uri.Host, port);

            Stream s = tcp.GetStream();
            if (isTls)
            {
                SslStream ssl = new SslStream(s, false);
                try
                {
                    // Prefer TLS 1.2 + TLS 1.3 (12288)
                    ssl.AuthenticateAsClient(uri.Host, null, (SslProtocols)3072 | (SslProtocols)12288, false);
                }
                catch
                {
                    // Fallback to TLS 1.2 on older Windows builds without TLS 1.3
                    ssl.AuthenticateAsClient(uri.Host, null, (SslProtocols)3072, false);
                }
                s = ssl;
            }

            byte[] keyBytes = new byte[16];
            using (var rng = new RNGCryptoServiceProvider()) rng.GetBytes(keyBytes);
            string secKey = Convert.ToBase64String(keyBytes);
            string hostHeader = uri.IsDefaultPort ? uri.Host : (uri.Host + ":" + port);
            string pathAndQuery = string.IsNullOrEmpty(uri.PathAndQuery) ? "/" : uri.PathAndQuery;

            string req = "GET " + pathAndQuery + " HTTP/1.1\r\n" +
                         "Host: " + hostHeader + "\r\n" +
                         "Upgrade: websocket\r\n" +
                         "Connection: Upgrade\r\n" +
                         "Sec-WebSocket-Key: " + secKey + "\r\n" +
                         "Sec-WebSocket-Version: 13\r\n" +
                         "User-Agent: AnyPC-Enterprise/" + Program.AppVersion + "\r\n\r\n";

            byte[] reqBytes = Encoding.ASCII.GetBytes(req);
            s.Write(reqBytes, 0, reqBytes.Length);
            s.Flush();

            // Read HTTP 101 Switching Protocols response headers
            List<byte> headerBuf = new List<byte>();
            while (headerBuf.Count < 8192)
            {
                int b = s.ReadByte();
                if (b < 0) throw new IOException("Relay closed during handshake");
                headerBuf.Add((byte)b);
                int n = headerBuf.Count;
                if (n >= 4 && headerBuf[n - 4] == '\r' && headerBuf[n - 3] == '\n' && headerBuf[n - 2] == '\r' && headerBuf[n - 1] == '\n')
                    break;
            }
            string respHeaders = Encoding.ASCII.GetString(headerBuf.ToArray());
            if (!respHeaders.StartsWith("HTTP/1.1 101", StringComparison.OrdinalIgnoreCase))
            {
                throw new IOException("Relay WebSocket handshake failed: " + respHeaders.Split('\r')[0]);
            }

            tcp.ReceiveTimeout = 0;
            stream = s;
        }

        static void WriteMaskedClientFrame(Stream stream, byte opcode, byte[] payload)
        {
            byte[] mask = new byte[4];
            using (var rng = new RNGCryptoServiceProvider()) rng.GetBytes(mask);
            using (MemoryStream ms = new MemoryStream())
            {
                ms.WriteByte(opcode);
                if (payload.Length < 126)
                {
                    ms.WriteByte((byte)(0x80 | payload.Length));
                }
                else if (payload.Length <= 65535)
                {
                    ms.WriteByte(0x80 | 126);
                    ms.WriteByte((byte)((payload.Length >> 8) & 0xFF));
                    ms.WriteByte((byte)(payload.Length & 0xFF));
                }
                else
                {
                    ms.WriteByte(0x80 | 127);
                    ulong len = (ulong)payload.Length;
                    for (int i = 7; i >= 0; i--)
                        ms.WriteByte((byte)((len >> (i * 8)) & 0xFF));
                }
                ms.Write(mask, 0, 4);
                byte[] masked = new byte[payload.Length];
                for (int i = 0; i < payload.Length; i++) masked[i] = (byte)(payload[i] ^ mask[i % 4]);
                ms.Write(masked, 0, masked.Length);
                byte[] frame = ms.ToArray();
                stream.Write(frame, 0, frame.Length);
                stream.Flush();
            }
        }

        static void OpenRelayHostSession(string wsBase, string sessionId, string sessionToken, string clientIp)
        {
            Thread t = new Thread(() =>
            {
                TcpClient sTcp = null;
                Stream sStream = null;
                try
                {
                    string sessionUrl = wsBase + "/relay?role=host_session&sessionId=" +
                                        Uri.EscapeDataString(sessionId) + "&token=" + Uri.EscapeDataString(sessionToken);
                    OpenOutboundWebSocket(sessionUrl, out sTcp, out sStream);
                    HandleWebSocketClient(sTcp, sStream, string.IsNullOrEmpty(clientIp) ? "relay" : clientIp, false, true);
                }
                catch (Exception ex)
                {
                    LogDiagnostic("Relay", "Error abriendo sesión Relay: " + ex.Message);
                    try { if (sTcp != null) sTcp.Close(); } catch { }
                }
            }) { IsBackground = true };
            t.Start();
        }

        static void RelayControlLoop(string wsBase, int gen)
        {
            int backoffMs = 2000;
            while (!isStopping && gen == relayGeneration)
            {
                TcpClient tcp = null;
                Stream stream = null;
                object ctrlWriteLock = new object();
                System.Threading.Timer pingTimer = null;

                try
                {
                    OpenOutboundWebSocket(wsBase + "/relay?role=host", out tcp, out stream);
                    activeRelayControlTcp = tcp;
                    backoffMs = 2000;

                    var ips = GetLocalIps().Select(x => x["address"].ToString()).ToList();
                    string regJson = json.Serialize(new Dictionary<string, object>
                    {
                        { "type", "relay_register_host" },
                        { "deviceId", deviceId },
                        { "deviceName", deviceName },
                        { "ownerKey", DeriveOwnerKey(deviceSecret) },
                        { "relayKey", relayKey ?? "" },
                        { "lanIps", ips },
                        { "port", serverPort }
                    });
                    lock (ctrlWriteLock) { WriteMaskedClientFrame(stream, 0x81, Encoding.UTF8.GetBytes(regJson)); }

                    pingTimer = new System.Threading.Timer(_ =>
                    {
                        try
                        {
                            string pingMsg = json.Serialize(new Dictionary<string, object> { { "type", "relay_ping" }, { "ts", UnixTimeMs() } });
                            lock (ctrlWriteLock) { WriteMaskedClientFrame(stream, 0x81, Encoding.UTF8.GetBytes(pingMsg)); }
                        }
                        catch { }
                    }, null, 25000, 25000);

                    while (!isStopping && gen == relayGeneration && tcp.Connected)
                    {
                        int b0 = stream.ReadByte();
                        int b1 = stream.ReadByte();
                        if (b0 == -1 || b1 == -1) break;

                        int opcode = b0 & 0x0F;
                        bool masked = (b1 & 0x80) != 0;
                        long payloadLen = b1 & 0x7F;
                        if (payloadLen == 126)
                            payloadLen = (stream.ReadByte() << 8) | stream.ReadByte();
                        else if (payloadLen == 127)
                        {
                            payloadLen = 0;
                            for (int i = 0; i < 8; i++) payloadLen = (payloadLen << 8) | (uint)stream.ReadByte();
                        }

                        byte[] mask = new byte[4];
                        if (masked) { for (int i = 0; i < 4; i++) mask[i] = (byte)stream.ReadByte(); }
                        if (payloadLen > 2097152) break;

                        byte[] payload = new byte[payloadLen];
                        int read = 0;
                        while (read < payloadLen)
                        {
                            int r = stream.Read(payload, read, (int)payloadLen - read);
                            if (r <= 0) break;
                            read += r;
                        }
                        if (masked) { for (int i = 0; i < payload.Length; i++) payload[i] ^= mask[i % 4]; }

                        if (opcode == 0x08) break;
                        if (opcode == 0x09)
                        {
                            lock (ctrlWriteLock) { WriteMaskedClientFrame(stream, 0x8A, payload); }
                            continue;
                        }
                        if (opcode != 0x01) continue;

                        var msg = json.Deserialize<Dictionary<string, object>>(Encoding.UTF8.GetString(payload));
                        if (msg == null || !msg.ContainsKey("type")) continue;
                        string mType = msg["type"].ToString();

                        if (mType == "relay_registered")
                        {
                            relayConnected = true;
                            lastRelayError = "";
                            LogDiagnostic("Relay", "Conectado a Relay 443: " + wsBase);
                            PublishToCloud(false);
                            BroadcastRelayStatus();
                        }
                        else if (mType == "relay_error")
                        {
                            relayConnected = false;
                            lastRelayError = msg.ContainsKey("error") && msg["error"] != null ? msg["error"].ToString() : "Error en Relay";
                            LogDiagnostic("Relay", lastRelayError);
                            BroadcastRelayStatus();
                        }
                        else if (mType == "relay_session_open")
                        {
                            string sid = msg.ContainsKey("sessionId") && msg["sessionId"] != null ? msg["sessionId"].ToString() : "";
                            string stok = msg.ContainsKey("sessionToken") && msg["sessionToken"] != null ? msg["sessionToken"].ToString() : "";
                            string cip = msg.ContainsKey("clientIp") && msg["clientIp"] != null ? msg["clientIp"].ToString() : "relay";
                            if (!string.IsNullOrEmpty(sid) && !string.IsNullOrEmpty(stok))
                            {
                                OpenRelayHostSession(wsBase, sid, stok, cip);
                            }
                        }
                    }
                }
                catch (Exception ex)
                {
                    lastRelayError = "Error conectando Relay 443: " + ex.Message;
                    LogDiagnostic("Relay", lastRelayError);
                }
                finally
                {
                    if (pingTimer != null) { try { pingTimer.Dispose(); } catch { } }
                    bool wasConn = relayConnected;
                    relayConnected = false;
                    if (wasConn) BroadcastRelayStatus();
                    try { if (tcp != null) tcp.Close(); } catch { }
                    if (activeRelayControlTcp == tcp) activeRelayControlTcp = null;
                }

                if (!isStopping && gen == relayGeneration)
                {
                    Thread.Sleep(backoffMs);
                    backoffMs = Math.Min(30000, (int)(backoffMs * 1.6));
                }
            }
        }
    }
}
