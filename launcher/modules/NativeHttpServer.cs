using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

namespace AnyPCApp
{
    static partial class NativeServer
    {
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
            try { LoadOrCreateConfig(); } catch { }
            foreach (var c in ImageCodecInfo.GetImageEncoders())
            {
                if (c.MimeType == "image/jpeg") { jpegEncoder = c; break; }
            }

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

            ThreadPool.QueueUserWorkItem(_ =>
            {
                try
                {
                    if (string.IsNullOrEmpty(deviceId)) LoadOrCreateConfig();
                    StartLanUdpDiscovery();
                    StartCloudflaredTunnel();
                    PublishToCloud(true);
                }
                catch { }
            });

            Thread captureThread = new Thread(CaptureLoop) { IsBackground = true };
            captureThread.Start();

            Thread cloudHeartbeat = new Thread(() =>
            {
                Thread.Sleep(5000);
                if (!isStopping) PublishToCloud(false);
                int tick = 0;
                while (!isStopping)
                {
                    Thread.Sleep(30000);
                    if (isStopping) break;
                    tick++;
                    try
                    {
                        if (activeCloudflared == null || activeCloudflared.HasExited)
                        {
                            publicTunnelUrl = "";
                            StartCloudflaredTunnel();
                        }
                        else if (string.IsNullOrEmpty(publicTunnelUrl))
                        {
                            StartCloudflaredTunnel();
                        }
                    }
                    catch { }
                    PublishToCloud(tick % 40 == 0);
                }
            }) { IsBackground = true };
            cloudHeartbeat.Start();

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

        static void HandleTcpConnection(TcpClient tcp)
        {
            try
            {
                tcp.NoDelay = true;
                NetworkStream stream = tcp.GetStream();
                string remoteIp = ((IPEndPoint)tcp.Client.RemoteEndPoint).Address.ToString();
                if (remoteIp.StartsWith("::ffff:", StringComparison.OrdinalIgnoreCase)) remoteIp = remoteIp.Substring(7);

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

            string relName = urlPath == "/" ? "index.html" : urlPath.TrimStart('/');
            if (relName.Contains(".."))
            {
                WriteHttpResponse(stream, 403, "text/plain", Encoding.UTF8.GetBytes("Forbidden"), null);
                return;
            }

            byte[] content = null;
            string localPublic = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "public", relName.Replace('/', Path.DirectorySeparatorChar));
            if (File.Exists(localPublic))
            {
                try { content = File.ReadAllBytes(localPublic); } catch { }
            }

            if (content == null)
            {
                Assembly asm = Assembly.GetExecutingAssembly();
                string baseFile = Path.GetFileName(relName);
                string[] resCandidates = new[] { relName, baseFile, "public/" + relName, "public\\" + relName, "public." + relName };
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
                          ext == ".json" ? "application/json; charset=utf-8" :
                          ext == ".ico" ? "image/x-icon" :
                          ext == ".png" ? "image/png" : "application/octet-stream";
            WriteHttpResponse(stream, 200, mime, content, null);
        }
    }
}

