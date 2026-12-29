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
            string dummyErr;
            try { SetPhysicalPrivacyMode(false, out dummyErr); } catch { }
            StopRelayClient();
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
            try { ThreadPool.SetMinThreads(64, 64); } catch { }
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
                            DisableHandleInheritance(listener.Server.Handle);
                        }
                        catch
                        {
                            listener = new TcpListener(IPAddress.Any, port);
                            listener.Server.SetSocketOption(SocketOptionLevel.Socket, SocketOptionName.ReuseAddress, true);
                            listener.ExclusiveAddressUse = false;
                            listener.Start();
                            DisableHandleInheritance(listener.Server.Handle);
                        }
                    }
                    else
                    {
                        listener = new TcpListener(IPAddress.Any, port);
                        listener.Server.SetSocketOption(SocketOptionLevel.Socket, SocketOptionName.ReuseAddress, true);
                        listener.ExclusiveAddressUse = false;
                        listener.Start();
                        DisableHandleInheritance(listener.Server.Handle);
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
                    StartOrRestartRelayClient();
                    if (!disableCloudflared) StartCloudflaredTunnel();
                    PublishToCloud(true);
                }
                catch { }
            });

            Thread captureThread = new Thread(CaptureLoop) { IsBackground = true };
            captureThread.Start();

            Thread clipboardThread = new Thread(ClipboardWatchLoop) { IsBackground = true };
            clipboardThread.Start();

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
                        if (!disableCloudflared)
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
                    }
                    catch { }
                    if (tick % 3 == 0)
                    {
                        try { CheckPublicTunnelHealth(); } catch { }
                    }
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

        static bool ReadHttpHeadersAndLeftover(NetworkStream stream, out string headerStr, out byte[] leftover)
        {
            headerStr = "";
            leftover = new byte[0];
            List<byte> buf = new List<byte>();
            byte[] chunk = new byte[4096];
            while (buf.Count <= 16384)
            {
                int read = stream.Read(chunk, 0, chunk.Length);
                if (read <= 0) break;
                int startSearch = Math.Max(0, buf.Count - 3);
                for (int i = 0; i < read; i++) buf.Add(chunk[i]);

                int headerEnd = -1;
                for (int i = startSearch; i <= buf.Count - 4; i++)
                {
                    if (buf[i] == '\r' && buf[i + 1] == '\n' && buf[i + 2] == '\r' && buf[i + 3] == '\n')
                    {
                        headerEnd = i + 4;
                        break;
                    }
                }
                if (headerEnd > 0)
                {
                    headerStr = Encoding.UTF8.GetString(buf.GetRange(0, headerEnd).ToArray());
                    int rem = buf.Count - headerEnd;
                    if (rem > 0) leftover = buf.GetRange(headerEnd, rem).ToArray();
                    return true;
                }
            }
            return false;
        }

        static string ReadHttpBody(NetworkStream stream, byte[] leftover, Dictionary<string, string> headers)
        {
            if (!headers.ContainsKey("Content-Length")) return "";
            int contentLen;
            if (!int.TryParse(headers["Content-Length"], out contentLen) || contentLen <= 0 || contentLen >= 1048576) return "";

            byte[] bodyBuf = new byte[contentLen];
            int readTotal = Math.Min(leftover.Length, contentLen);
            if (readTotal > 0) Buffer.BlockCopy(leftover, 0, bodyBuf, 0, readTotal);
            while (readTotal < contentLen)
            {
                int r = stream.Read(bodyBuf, readTotal, contentLen - readTotal);
                if (r <= 0) break;
                readTotal += r;
            }
            return Encoding.UTF8.GetString(bodyBuf, 0, readTotal);
        }

        static void HandleTcpConnection(TcpClient tcp)
        {
            try
            {
                tcp.NoDelay = true;
                tcp.ReceiveTimeout = 15000;
                tcp.SendTimeout = 15000;
                NetworkStream stream = tcp.GetStream();
                string remoteIp = ((IPEndPoint)tcp.Client.RemoteEndPoint).Address.ToString();
                if (remoteIp.StartsWith("::ffff:", StringComparison.OrdinalIgnoreCase)) remoteIp = remoteIp.Substring(7);

                string headerStr;
                byte[] leftover;
                if (!ReadHttpHeadersAndLeftover(stream, out headerStr, out leftover) || string.IsNullOrEmpty(headerStr))
                {
                    tcp.Close();
                    return;
                }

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
                string originHdr = headers.ContainsKey("Origin") ? headers["Origin"] : "";
                bool originOk = IsAllowedLocalOrigin(originHdr, serverPort);
                bool isLocal = (remoteIp == "127.0.0.1" || remoteIp == "::1") && !viaProxy && originOk;
                if (headers.ContainsKey("cf-connecting-ip")) remoteIp = headers["cf-connecting-ip"];

                if (headers.ContainsKey("Upgrade") && headers["Upgrade"].Equals("websocket", StringComparison.OrdinalIgnoreCase) && headers.ContainsKey("Sec-WebSocket-Key"))
                {
                    string wsKey = headers["Sec-WebSocket-Key"];
                    string acceptKey = Convert.ToBase64String(SHA1.Create().ComputeHash(Encoding.ASCII.GetBytes(wsKey + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")));
                    string hs = "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + acceptKey + "\r\n\r\n";
                    byte[] hsBytes = Encoding.UTF8.GetBytes(hs);
                    stream.Write(hsBytes, 0, hsBytes.Length);
                    stream.Flush();
                    // Dedicate a real background thread to long-lived WebSocket streams so HTTP ThreadPool workers stay free
                    tcp.ReceiveTimeout = 0;
                    tcp.SendTimeout = 15000;
                    Thread wsThread = new Thread(() => HandleWebSocketClient(tcp, stream, remoteIp, isLocal)) { IsBackground = true };
                    wsThread.Start();
                    return;
                }

                string bodyStr = ReadHttpBody(stream, leftover, headers);
                HandleHttpRequest(stream, method, fullUrl, urlPath, headers, bodyStr, isLocal, remoteIp);
                try { tcp.Client.Shutdown(SocketShutdown.Send); } catch { }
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
            string statusText = statusCode == 200 ? "OK" :
                                (statusCode == 400 ? "Bad Request" :
                                (statusCode == 401 ? "Unauthorized" :
                                (statusCode == 403 ? "Forbidden" :
                                (statusCode == 500 ? "Internal Server Error" : "Not Found"))));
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

        static bool TryParseJsonDict(Stream stream, string bodyStr, out Dictionary<string, object> data)
        {
            data = new Dictionary<string, object>();
            if (string.IsNullOrEmpty(bodyStr)) return true;
            try
            {
                var parsed = json.Deserialize<Dictionary<string, object>>(bodyStr);
                if (parsed != null) data = parsed;
                return true;
            }
            catch
            {
                WriteJsonResponse(stream, 400, new Dictionary<string, object> { { "error", "Solicitud JSON inválida." } });
                return false;
            }
        }

        static bool VerifyCurrentCredential(string curKey)
        {
            if (string.IsNullOrEmpty(passwordHash)) return true;
            string cleanKey = (curKey ?? "").Trim();
            bool validMaster = VerifyPasswordHash(cleanKey, passwordSalt, passwordHash);
            bool validPin = !string.IsNullOrEmpty(temporaryPin) && cleanKey == temporaryPin;
            return validMaster || validPin;
        }

        static string ReadDictString(Dictionary<string, object> data, string key)
        {
            return data.ContainsKey(key) && data[key] != null ? data[key].ToString() : "";
        }

        static void HandleHttpRequest(Stream stream, string method, string fullUrl, string urlPath, Dictionary<string, string> headers, string bodyStr, bool isLocal, string remoteIp)
        {
            if (urlPath == "/api/info" && method == "GET")
            {
                Size sc = GetScreenBounds();
                string normRelay = NormalizeRelayWsBase(relayUrl);
                WriteJsonResponse(stream, 200, new Dictionary<string, object>
                {
                    { "version", Program.AppVersion },
                    { "deviceId", deviceId },
                    { "deviceName", deviceName },
                    { "platform", "win32" },
                    { "screen", new Dictionary<string, int> { { "width", sc.Width }, { "height", sc.Height } } },
                    { "isLocalHost", isLocal },
                    { "localToken", isLocal ? localControlToken : null },
                    { "e2eeSupported", true },
                    { "temporaryPin", isLocal ? temporaryPin : null },
                    { "hasMasterPassword", !string.IsNullOrEmpty(passwordHash) },
                    { "autostart", IsAutostartEnabled() },
                    { "serviceInstalled", IsWindowsServiceInstalled() },
                    { "serviceRunning", IsWindowsServiceRunning() },
                    { "relayUrl", isLocal ? (relayUrl ?? "") : normRelay },
                    { "relayHasKey", !string.IsNullOrEmpty(relayKey) },
                    { "relayConnected", relayConnected },
                    { "relayError", string.IsNullOrEmpty(lastRelayError) ? null : lastRelayError },
                    { "disableCloudflared", disableCloudflared },
                    { "publicTunnelUrl", string.IsNullOrEmpty(publicTunnelUrl) ? null : publicTunnelUrl },
                    { "tunnelError", string.IsNullOrEmpty(lastTunnelError) ? null : lastTunnelError },
                    { "logPath", isLocal ? Path.Combine(Program.AppDataRoot, "anypc.log") : null },
                    { "lanIps", GetLocalIps() },
                    { "port", serverPort }
                });
                return;
            }

            if (urlPath.StartsWith("/api/settings/"))
            {
                bool isLocalUpgradeShutdown = urlPath == "/api/settings/shutdown" &&
                    isLocal &&
                    !headers.ContainsKey("Origin") &&
                    headers.ContainsKey("x-anypc-control") &&
                    headers["x-anypc-control"] == "local-upgrade";
                string reqToken = headers.ContainsKey("x-anypc-token") ? headers["x-anypc-token"] : "";
                if (!isLocalUpgradeShutdown && (!isLocal || !VerifyLocalControlToken(reqToken)))
                {
                    WriteJsonResponse(stream, 403, new Dictionary<string, object> { { "error", "Acceso denegado: token de control local o origen inválido." } });
                    return;
                }
            }

            if (urlPath == "/api/settings/network" && method == "POST")
            {
                Dictionary<string, object> data;
                if (!TryParseJsonDict(stream, bodyStr, out data)) return;

                string nextRelay = ReadDictString(data, "relayUrl").Trim();
                if (!string.IsNullOrEmpty(nextRelay) &&
                    !nextRelay.StartsWith("wss://", StringComparison.OrdinalIgnoreCase) &&
                    !nextRelay.StartsWith("ws://", StringComparison.OrdinalIgnoreCase) &&
                    !nextRelay.StartsWith("https://", StringComparison.OrdinalIgnoreCase) &&
                    !nextRelay.StartsWith("http://", StringComparison.OrdinalIgnoreCase))
                {
                    WriteJsonResponse(stream, 400, new Dictionary<string, object> { { "error", "La URL del Relay debe iniciar con https:// o wss://." } });
                    return;
                }

                relayUrl = nextRelay;
                if (data.ContainsKey("relayKey"))
                {
                    string rk = ReadDictString(data, "relayKey").Trim();
                    if (rk != "__UNCHANGED__") relayKey = rk;
                }
                if (data.ContainsKey("disableCloudflared") && data["disableCloudflared"] != null)
                {
                    try { disableCloudflared = Convert.ToBoolean(data["disableCloudflared"]); } catch { }
                }
                SaveConfig();
                LogAudit("NETWORK_SETTINGS_UPDATED", remoteIp, "relay=" + (!string.IsNullOrEmpty(relayUrl)) + ",disableCf=" + disableCloudflared);

                StartOrRestartRelayClient();
                if (disableCloudflared) StopCloudflaredTunnel();
                else StartCloudflaredTunnel();
                PublishToCloud(false);

                WriteJsonResponse(stream, 200, new Dictionary<string, object>
                {
                    { "success", true },
                    { "relayUrl", relayUrl },
                    { "relayHasKey", !string.IsNullOrEmpty(relayKey) },
                    { "relayConnected", relayConnected },
                    { "disableCloudflared", disableCloudflared },
                    { "message", !string.IsNullOrEmpty(relayUrl) ? "Servidor Relay 443 guardado. Conectando por HTTPS/WSS..." : "Relay 443 desactivado." }
                });
                return;
            }

            if (urlPath == "/api/settings/update" && method == "POST")
            {
                string targetVer;
                string errMsg;
                bool fallbackZip;
                bool ok = PerformWindowsSelfUpdate(out targetVer, out errMsg, out fallbackZip);
                WriteJsonResponse(stream, ok ? 200 : 500, new Dictionary<string, object>
                {
                    { "success", ok },
                    { "restarting", ok },
                    { "version", targetVer },
                    { "fallbackToZip", fallbackZip },
                    { "message", ok ? ("Actualización v" + targetVer + " verificada (SHA-256 OK). Reiniciando AnyPC...") : null },
                    { "error", ok ? null : errMsg }
                });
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
                Dictionary<string, object> data;
                if (!TryParseJsonDict(stream, bodyStr, out data)) return;

                string rateErr;
                if (!CheckAuthRateLimit(remoteIp, out rateErr))
                {
                    WriteJsonResponse(stream, 429, new Dictionary<string, object> { { "error", rateErr } });
                    return;
                }

                string curKey = ReadDictString(data, "currentKey").Trim();
                string newPwd = ReadDictString(data, "newPassword").Trim();

                if (!VerifyCurrentCredential(curKey))
                {
                    RecordAuthAttempt(remoteIp, false);
                    LogAudit("PASSWORD_CHANGE_FAILED", remoteIp, "Invalid current credential");
                    WriteJsonResponse(stream, 401, new Dictionary<string, object> { { "error", "La clave actual ingresada es incorrecta." } });
                    return;
                }
                RecordAuthAttempt(remoteIp, true);

                if (string.IsNullOrEmpty(newPwd) || newPwd.Length < 6)
                {
                    WriteJsonResponse(stream, 400, new Dictionary<string, object> { { "error", "La nueva contraseña debe tener al menos 6 caracteres." } });
                    return;
                }

                passwordSalt = Guid.NewGuid().ToString("N");
                passwordHash = HashPassword(newPwd, passwordSalt);
                try
                {
                    SaveConfig();
                }
                catch (Exception ex)
                {
                    WriteJsonResponse(stream, 500, new Dictionary<string, object> { { "error", "No se pudo guardar la configuración: " + ex.Message } });
                    return;
                }

                bool autostartActive = IsAutostartEnabled();
                WriteJsonResponse(stream, 200, new Dictionary<string, object>
                {
                    { "success", true },
                    { "hasMasterPassword", true },
                    { "autostart", autostartActive },
                    { "message", "Contraseña de acceso no presencial activada correctamente." }
                });
                return;
            }

            if (urlPath == "/api/settings/remove-password" && method == "POST")
            {
                Dictionary<string, object> data;
                if (!TryParseJsonDict(stream, bodyStr, out data)) return;

                string curKey = ReadDictString(data, "currentKey").Trim();
                if (!VerifyCurrentCredential(curKey))
                {
                    WriteJsonResponse(stream, 401, new Dictionary<string, object> { { "error", "La clave o PIN actual es incorrecto." } });
                    return;
                }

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
                Dictionary<string, object> data;
                if (!TryParseJsonDict(stream, bodyStr, out data)) return;
                bool en = data.ContainsKey("enabled") && data["enabled"] != null && Convert.ToBoolean(data["enabled"]);
                try { SetAutostart(en, Assembly.GetExecutingAssembly().Location); } catch { }
                WriteJsonResponse(stream, 200, new Dictionary<string, object> { { "success", true }, { "enabled", IsAutostartEnabled() } });
                return;
            }

            if (urlPath == "/api/settings/install" && method == "POST")
            {
                string installedPath;
                string errDetail;
                bool ok = InstallShortcutsAndApp(out installedPath, out errDetail);
                WriteJsonResponse(stream, ok ? 200 : 500, new Dictionary<string, object>
                {
                    { "success", ok },
                    { "installedPath", installedPath },
                    { "autostart", IsAutostartEnabled() },
                    { "message", ok ? "Instalado en Escritorio, Menú Inicio y 2do Plano (versiones anteriores limpiadas)." : errDetail },
                    { "error", ok ? null : errDetail }
                });
                return;
            }

            if (urlPath == "/api/settings/cleanup-old" && method == "POST")
            {
                string summary;
                bool ok = CleanupPreviousVersions(false, false, out summary);
                WriteJsonResponse(stream, ok ? 200 : 500, new Dictionary<string, object>
                {
                    { "success", ok },
                    { "message", summary }
                });
                return;
            }

            if (urlPath == "/api/settings/uninstall" && method == "POST")
            {
                Dictionary<string, object> data;
                if (!TryParseJsonDict(stream, bodyStr, out data)) return;
                bool purgeConfig = data.ContainsKey("purgeConfig") && data["purgeConfig"] != null && Convert.ToBoolean(data["purgeConfig"]);

                string summary;
                bool ok = CleanupPreviousVersions(true, purgeConfig, out summary);
                bool svcTriggered = IsWindowsServiceInstalled() && TryTriggerServiceUninstall(purgeConfig);
                WriteJsonResponse(stream, ok ? 200 : 500, new Dictionary<string, object>
                {
                    { "success", ok },
                    { "serviceUninstallTriggered", svcTriggered },
                    { "autostart", IsAutostartEnabled() },
                    { "message", svcTriggered ? summary + " • Solicitando desinstalación del Servicio Windows..." : summary }
                });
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
                    string rClientUrl = cloudPeer.ContainsKey("relayClientUrl") && cloudPeer["relayClientUrl"] != null ? cloudPeer["relayClientUrl"].ToString() : "";
                    if (!string.IsNullOrEmpty(rClientUrl) && !candidateUrls.Contains(rClientUrl))
                    {
                        candidateUrls.Add(rClientUrl);
                    }
                    else
                    {
                        string rBase = cloudPeer.ContainsKey("relayUrl") && cloudPeer["relayUrl"] != null ? cloudPeer["relayUrl"].ToString() : "";
                        if (!string.IsNullOrEmpty(rBase))
                        {
                            string wsRelay = NormalizeRelayWsBase(rBase) + "/relay?role=client&target=" + Uri.EscapeDataString(clean);
                            if (!candidateUrls.Contains(wsRelay)) candidateUrls.Add(wsRelay);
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

            if (urlPath.Equals("/AnyPC-Windows.zip", StringComparison.OrdinalIgnoreCase))
            {
                string zipPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "public", "AnyPC-Windows.zip");
                if (File.Exists(zipPath))
                {
                    byte[] zBytes = File.ReadAllBytes(zipPath);
                    WriteHttpResponse(stream, 200, "application/zip", zBytes, "Content-Disposition: attachment; filename=\"AnyPC-Windows.zip\"\r\n");
                    return;
                }
                urlPath = "/AnyPC.exe";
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

