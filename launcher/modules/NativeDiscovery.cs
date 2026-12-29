using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

namespace AnyPCApp
{
    static partial class NativeServer
    {
        static string MachineConfigPath
        {
            get
            {
                return Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData),
                    "AnyPC", "config.json"
                );
            }
        }

        static string UserConfigPath
        {
            get { return Path.Combine(Program.AppDataRoot, "config.json"); }
        }

        static string ConfigFilePath
        {
            get { return UserConfigPath; }
        }

        static void LoadConfigFields(string path)
        {
            var dict = json.Deserialize<Dictionary<string, object>>(File.ReadAllText(path, Encoding.UTF8));
            if (dict == null) return;
            string savedHost = dict.ContainsKey("deviceName") && dict["deviceName"] != null ? dict["deviceName"].ToString() : "";
            if (string.Equals(savedHost, deviceName, StringComparison.OrdinalIgnoreCase))
            {
                deviceId = dict.ContainsKey("deviceId") && dict["deviceId"] != null ? dict["deviceId"].ToString() : null;
                deviceSecret = dict.ContainsKey("deviceSecret") && dict["deviceSecret"] != null ? dict["deviceSecret"].ToString() : null;
                temporaryPin = dict.ContainsKey("temporaryPin") && dict["temporaryPin"] != null ? dict["temporaryPin"].ToString() : null;
                passwordHash = dict.ContainsKey("passwordHash") && dict["passwordHash"] != null ? dict["passwordHash"].ToString() : null;
                passwordSalt = dict.ContainsKey("passwordSalt") && dict["passwordSalt"] != null ? dict["passwordSalt"].ToString() : null;
                relayUrl = dict.ContainsKey("relayUrl") && dict["relayUrl"] != null ? dict["relayUrl"].ToString() : "";
                relayKey = dict.ContainsKey("relayKey") && dict["relayKey"] != null ? dict["relayKey"].ToString() : "";
                if (dict.ContainsKey("disableCloudflared") && dict["disableCloudflared"] != null)
                {
                    try { disableCloudflared = Convert.ToBoolean(dict["disableCloudflared"]); } catch { }
                }
            }
        }

        static void LoadOrCreateConfig()
        {
            Directory.CreateDirectory(Program.AppDataRoot);
            deviceName = Environment.MachineName;
            Random rng = new Random(Guid.NewGuid().GetHashCode());

            if (File.Exists(MachineConfigPath))
            {
                try { LoadConfigFields(MachineConfigPath); } catch { }
            }
            if (string.IsNullOrEmpty(deviceId) && File.Exists(UserConfigPath))
            {
                try { LoadConfigFields(UserConfigPath); } catch { }
            }

            if (string.IsNullOrEmpty(deviceId))
                deviceId = string.Format("ANYPC-{0}-{1}", rng.Next(100, 999), rng.Next(100, 999));
            if (string.IsNullOrEmpty(deviceSecret))
                deviceSecret = GenerateRandomHex(32);
            if (string.IsNullOrEmpty(temporaryPin))
                temporaryPin = rng.Next(100000, 999999).ToString();
            if (string.IsNullOrEmpty(relayUrl))
                relayUrl = Environment.GetEnvironmentVariable("ANYPC_RELAY_URL") ?? "";
            if (string.IsNullOrEmpty(relayKey))
                relayKey = Environment.GetEnvironmentVariable("ANYPC_RELAY_KEY") ?? "";

            SaveConfig();
        }

        static void SaveConfig()
        {
            var dict = new Dictionary<string, object>
            {
                { "deviceId", deviceId },
                { "deviceName", deviceName },
                { "deviceSecret", deviceSecret },
                { "temporaryPin", temporaryPin },
                { "passwordHash", passwordHash },
                { "passwordSalt", passwordSalt },
                { "relayUrl", relayUrl ?? "" },
                { "relayKey", relayKey ?? "" },
                { "disableCloudflared", disableCloudflared },
                { "updatedAt", DateTime.UtcNow.ToString("o") }
            };
            string payload = json.Serialize(dict);

            if (!UserConfigPath.ToLowerInvariant().Contains("systemprofile"))
            {
                try
                {
                    Directory.CreateDirectory(Path.GetDirectoryName(UserConfigPath));
                    File.WriteAllText(UserConfigPath, payload, Encoding.UTF8);
                }
                catch { }
            }

            try
            {
                Directory.CreateDirectory(Path.GetDirectoryName(MachineConfigPath));
                File.WriteAllText(MachineConfigPath, payload, Encoding.UTF8);
            }
            catch { }
        }

        [DllImport("kernel32.dll", SetLastError = true)]
        static extern bool SetHandleInformation(IntPtr hObject, uint dwMask, uint dwFlags);

        public static void DisableHandleInheritance(IntPtr handle)
        {
            try
            {
                if (handle != IntPtr.Zero) SetHandleInformation(handle, 1, 0);
            }
            catch { }
        }

        static readonly object logFileLock = new object();

        public static void LogDiagnostic(string tag, string message)
        {
            try
            {
                lock (logFileLock)
                {
                    Directory.CreateDirectory(Program.AppDataRoot);
                    string logPath = Path.Combine(Program.AppDataRoot, "anypc.log");
                    if (File.Exists(logPath) && new FileInfo(logPath).Length > 131072)
                    {
                        string backup = logPath + ".1";
                        if (File.Exists(backup)) File.Delete(backup);
                        File.Move(logPath, backup);
                    }
                    string line = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " [" + tag + "] " + message + Environment.NewLine;
                    File.AppendAllText(logPath, line, Encoding.UTF8);
                }
            }
            catch { }
        }

        static string LegacyHashPasswordHmac5000(string password, string saltHex)
        {
            using (var hmac = new HMACSHA512(Encoding.UTF8.GetBytes(saltHex)))
            {
                byte[] data = Encoding.UTF8.GetBytes(password);
                for (int i = 0; i < 5000; i++) data = hmac.ComputeHash(data);
                return BitConverter.ToString(data).Replace("-", "").ToLowerInvariant();
            }
        }

        static string HashPassword(string password, string saltHex)
        {
            return Pbkdf2Sha512(password, saltHex, 100000, 64);
        }

        static string Pbkdf2Sha512(string password, string salt, int iterations, int dkLen)
        {
            byte[] pwdBytes = Encoding.UTF8.GetBytes(password ?? "");
            byte[] saltBytes = Encoding.UTF8.GetBytes(salt ?? "");
            byte[] result = new byte[dkLen];
            int blockCount = (dkLen + 63) / 64;
            int offset = 0;

            using (var hmac = new HMACSHA512(pwdBytes))
            {
                for (int block = 1; block <= blockCount; block++)
                {
                    byte[] blockInput = new byte[saltBytes.Length + 4];
                    Buffer.BlockCopy(saltBytes, 0, blockInput, 0, saltBytes.Length);
                    blockInput[saltBytes.Length] = (byte)(block >> 24);
                    blockInput[saltBytes.Length + 1] = (byte)(block >> 16);
                    blockInput[saltBytes.Length + 2] = (byte)(block >> 8);
                    blockInput[saltBytes.Length + 3] = (byte)block;

                    byte[] u = hmac.ComputeHash(blockInput);
                    byte[] t = (byte[])u.Clone();
                    for (int iter = 1; iter < iterations; iter++)
                    {
                        u = hmac.ComputeHash(u);
                        for (int j = 0; j < t.Length; j++) t[j] ^= u[j];
                    }

                    int copyLen = Math.Min(64, dkLen - offset);
                    Buffer.BlockCopy(t, 0, result, offset, copyLen);
                    offset += copyLen;
                }
            }
            return BitConverter.ToString(result).Replace("-", "").ToLowerInvariant();
        }

        static bool VerifyPasswordHash(string password, string saltHex, string expectedHash)
        {
            if (string.IsNullOrEmpty(password) || string.IsNullOrEmpty(saltHex) || string.IsNullOrEmpty(expectedHash))
                return false;
            string expected = expectedHash.Trim().ToLowerInvariant();
            if (ConstantTimeEqualsString(Pbkdf2Sha512(password, saltHex, 100000, 64), expected))
                return true;
            return ConstantTimeEqualsString(LegacyHashPasswordHmac5000(password, saltHex), expected);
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

        static bool httpDefaultsConfigured = false;
        static readonly object ntfySyncLock = new object();
        static string lastNtfySignature = "";
        static long lastNtfyPublishUtcMs = 0;
        static bool hasNtfyPublishedOnce = false;

        static void ConfigureHttpDefaults()
        {
            if (httpDefaultsConfigured) return;
            httpDefaultsConfigured = true;
            try
            {
                if (ServicePointManager.DefaultConnectionLimit < 32)
                    ServicePointManager.DefaultConnectionLimit = 32;
                ServicePointManager.Expect100Continue = false;
                try
                {
                    // TLS 1.3 (12288) | TLS 1.2 (3072) only — TLS 1.0 disabled
                    ServicePointManager.SecurityProtocol = (SecurityProtocolType)12288 | (SecurityProtocolType)3072;
                }
                catch
                {
                    ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072;
                }
            }
            catch { }
        }

        static void PublishToCloud(bool includeNtfy = true)
        {
            ThreadPool.QueueUserWorkItem(_ =>
            {
                try
                {
                    ConfigureHttpDefaults();
                    string clean = NormalizeId(deviceId);
                    if (string.IsNullOrEmpty(clean)) return;

                    var ips = GetLocalIps().Select(x => x["address"].ToString()).ToList();
                    string curTunnel = publicTunnelUrl ?? "";
                    string curRelayWs = NormalizeRelayWsBase(relayUrl);
                    string curRelayHttp = RelayUrlToHttpBase(relayUrl);
                    long nowMs = UnixTimeMs();
                    var payload = new Dictionary<string, object>
                    {
                        { "id", deviceId },
                        { "name", deviceName },
                        { "ownerKey", DeriveOwnerKey(deviceSecret) },
                        { "relayUrl", curRelayWs },
                        { "tunnelUrl", curTunnel },
                        { "localUrl", ips.Count > 0 ? "http://" + ips[0] + ":" + serverPort : "" },
                        { "lanIps", ips },
                        { "port", serverPort },
                        { "ts", nowMs }
                    };

                    byte[] bytes = Encoding.UTF8.GetBytes(json.Serialize(payload));
                    bool vercelPersistedNtfy = false;

                    if (!string.IsNullOrEmpty(curRelayHttp))
                    {
                        try
                        {
                            HttpWebRequest rReq = (HttpWebRequest)WebRequest.Create(curRelayHttp + "/api/peer");
                            rReq.Method = "POST";
                            rReq.ContentType = "application/json";
                            if (!string.IsNullOrEmpty(relayKey)) rReq.Headers["X-AnyPC-Relay-Key"] = relayKey;
                            rReq.Timeout = 6000;
                            using (Stream s = rReq.GetRequestStream()) s.Write(bytes, 0, bytes.Length);
                            using (WebResponse resp = rReq.GetResponse()) { }
                        }
                        catch { }
                    }

                    try
                    {
                        HttpWebRequest vReq = (HttpWebRequest)WebRequest.Create("https://myanypc.vercel.app/api/peer");
                        vReq.Method = "POST";
                        vReq.ContentType = "application/json";
                        vReq.Timeout = 7000;
                        using (Stream s = vReq.GetRequestStream()) s.Write(bytes, 0, bytes.Length);
                        using (WebResponse resp = vReq.GetResponse())
                        using (StreamReader sr = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                        {
                            try
                            {
                                var vResp = json.Deserialize<Dictionary<string, object>>(sr.ReadToEnd());
                                if (vResp != null && vResp.ContainsKey("persistedNtfy") && Convert.ToBoolean(vResp["persistedNtfy"]))
                                    vercelPersistedNtfy = true;
                            }
                            catch { }
                        }
                    }
                    catch { }

                    // Skip public ntfy.sh when private Relay 443 is active
                    if (!string.IsNullOrEmpty(curRelayHttp)) return;

                    var safeNtfyPayload = new Dictionary<string, object>
                    {
                        { "id", deviceId },
                        { "name", deviceName },
                        { "tunnelUrl", curTunnel },
                        { "localUrl", ips.Count > 0 ? "http://" + ips[0] + ":" + serverPort : "" },
                        { "lanIps", ips },
                        { "port", serverPort },
                        { "ts", nowMs }
                    };
                    byte[] safeNtfyBytes = Encoding.UTF8.GetBytes(json.Serialize(safeNtfyPayload));

                    string sig = curTunnel + "|" + string.Join(",", ips.ToArray());
                    bool shouldPostNtfy = false;
                    lock (ntfySyncLock)
                    {
                        bool sigChanged = sig != lastNtfySignature;
                        bool intervalElapsed = (nowMs - lastNtfyPublishUtcMs) >= 1200000; // 20 min
                        if (!hasNtfyPublishedOnce || sigChanged || (includeNtfy && intervalElapsed) || !vercelPersistedNtfy)
                        {
                            if (!hasNtfyPublishedOnce || sigChanged || (nowMs - lastNtfyPublishUtcMs) >= 180000)
                            {
                                shouldPostNtfy = true;
                                lastNtfySignature = sig;
                                lastNtfyPublishUtcMs = nowMs;
                            }
                        }
                    }

                    if (shouldPostNtfy)
                    {
                        try
                        {
                            HttpWebRequest req = (HttpWebRequest)WebRequest.Create("https://ntfy.sh/anypc_peer_v2_" + clean);
                            req.Method = "POST";
                            req.ContentType = "text/plain; charset=utf-8";
                            req.Headers["Title"] = "AnyPC Peer " + deviceId;
                            req.Timeout = 8000;
                            using (Stream s = req.GetRequestStream()) s.Write(safeNtfyBytes, 0, safeNtfyBytes.Length);
                            using (WebResponse resp = req.GetResponse())
                            {
                                hasNtfyPublishedOnce = true;
                            }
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
                ConfigureHttpDefaults();
                string clean = NormalizeId(queryId);
                if (string.IsNullOrEmpty(clean)) return null;

                // 1. Query configured corporate Relay 443 directory first
                string curRelayHttp = RelayUrlToHttpBase(relayUrl);
                if (!string.IsNullOrEmpty(curRelayHttp))
                {
                    try
                    {
                        HttpWebRequest rReq = (HttpWebRequest)WebRequest.Create(curRelayHttp + "/api/peer?id=" + clean);
                        rReq.Method = "GET";
                        rReq.Timeout = 5000;
                        using (WebResponse rResp = rReq.GetResponse())
                        using (StreamReader rSr = new StreamReader(rResp.GetResponseStream(), Encoding.UTF8))
                        {
                            var rDict = json.Deserialize<Dictionary<string, object>>(rSr.ReadToEnd());
                            if (rDict != null && rDict.ContainsKey("found") && Convert.ToBoolean(rDict["found"]) && rDict.ContainsKey("peer"))
                            {
                                var pObj = rDict["peer"] as Dictionary<string, object>;
                                if (pObj != null) return pObj;
                            }
                        }
                    }
                    catch { }
                }

                Dictionary<string, object> vercelPeer = null;
                try
                {
                    HttpWebRequest vReq = (HttpWebRequest)WebRequest.Create("https://myanypc.vercel.app/api/peer?id=" + clean);
                    vReq.Method = "GET";
                    vReq.Timeout = 7000;
                    using (WebResponse vResp = vReq.GetResponse())
                    using (StreamReader vSr = new StreamReader(vResp.GetResponseStream(), Encoding.UTF8))
                    {
                        var vDict = json.Deserialize<Dictionary<string, object>>(vSr.ReadToEnd());
                        if (vDict != null && vDict.ContainsKey("found") && Convert.ToBoolean(vDict["found"]) && vDict.ContainsKey("peer"))
                        {
                            var pObj = vDict["peer"] as Dictionary<string, object>;
                            if (pObj != null)
                            {
                                vercelPeer = pObj;
                                bool hasRelay = pObj.ContainsKey("relayUrl") && pObj["relayUrl"] != null && !string.IsNullOrEmpty(pObj["relayUrl"].ToString());
                                bool hasTunnel = pObj.ContainsKey("tunnelUrl") && pObj["tunnelUrl"] != null && !string.IsNullOrEmpty(pObj["tunnelUrl"].ToString());
                                if (hasRelay || hasTunnel) return pObj;
                            }
                        }
                    }
                }
                catch { }

                HttpWebRequest req = (HttpWebRequest)WebRequest.Create("https://ntfy.sh/anypc_peer_v2_" + clean + "/json?poll=1&since=2h");
                req.Method = "GET";
                req.Timeout = 9000;
                using (WebResponse resp = req.GetResponse())
                using (StreamReader sr = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                {
                    string body = sr.ReadToEnd();
                    string[] lines = body.Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries);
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
                                    newest = msgObj;
                                    if (msgObj.ContainsKey("tunnelUrl") && msgObj["tunnelUrl"] != null && !string.IsNullOrEmpty(msgObj["tunnelUrl"].ToString()))
                                        newestWithTunnel = msgObj;
                                }
                            }
                        }
                        catch { }
                    }

                    var chosen = newestWithTunnel ?? newest ?? vercelPeer;
                    if (chosen != null)
                    {
                        var fallbackSource = newest ?? vercelPeer;
                        if (fallbackSource != null && (!chosen.ContainsKey("lanIps") || chosen["lanIps"] == null) && fallbackSource.ContainsKey("lanIps"))
                            chosen["lanIps"] = fallbackSource["lanIps"];
                    }
                    return chosen;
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
                    DisableHandleInheritance(udp.Client.Handle);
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
            ConfigureHttpDefaults();
            string tmp = destPath + ".tmp";
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(url);
                req.Method = "GET";
                req.UserAgent = "AnyPC-Enterprise";
                req.Timeout = 120000;
                req.ReadWriteTimeout = 120000;
                req.AllowAutoRedirect = true;
                using (WebResponse resp = req.GetResponse())
                using (Stream rs = resp.GetResponseStream())
                using (FileStream fs = new FileStream(tmp, FileMode.Create, FileAccess.Write))
                {
                    rs.CopyTo(fs);
                }
                if (new FileInfo(tmp).Length < 1000000)
                    throw new Exception("Downloaded binary too small");
                if (File.Exists(destPath)) File.Delete(destPath);
                File.Move(tmp, destPath);
            }
            catch
            {
                try { if (File.Exists(tmp)) File.Delete(tmp); } catch { }
                throw;
            }
        }

        static volatile bool forceTunnelHttp2 = false;
        static DateTime tunnelStartUtc = DateTime.MinValue;
        static int consecutiveTunnelFailures = 0;

        static void CheckPublicTunnelHealth()
        {
            if (isStopping || string.IsNullOrEmpty(publicTunnelUrl)) return;
            Process p = activeCloudflared;
            try
            {
                if (p == null || p.HasExited) return;
                ConfigureHttpDefaults();
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(publicTunnelUrl.TrimEnd('/') + "/api/info");
                req.Method = "GET";
                req.Timeout = 6000;
                req.ReadWriteTimeout = 6000;
                using (WebResponse resp = req.GetResponse())
                using (StreamReader sr = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                {
                    string body = sr.ReadToEnd();
                    if (body.Contains("\"deviceId\""))
                    {
                        consecutiveTunnelFailures = 0;
                        return;
                    }
                }
            }
            catch { }

            consecutiveTunnelFailures++;
            if (consecutiveTunnelFailures >= 2)
            {
                LogDiagnostic("Tunnel", "Túnel público no responde (" + publicTunnelUrl + "); reiniciando cloudflared...");
                consecutiveTunnelFailures = 0;
                publicTunnelUrl = "";
                try { if (p != null && !p.HasExited) p.Kill(); } catch { }
                if (activeCloudflared == p) activeCloudflared = null;
                StartCloudflaredTunnel();
            }
        }

        static void FallbackTunnelToHttp2(Process targetProc, string reason)
        {
            if (isStopping || forceTunnelHttp2 || !string.IsNullOrEmpty(publicTunnelUrl)) return;
            forceTunnelHttp2 = true;
            LogDiagnostic("Tunnel", reason + " Cambiando a HTTP/2 (TCP 7844) para firewall/FortiGate...");
            try
            {
                if (targetProc != null && !targetProc.HasExited) targetProc.Kill();
            }
            catch { }
            if (activeCloudflared == targetProc) activeCloudflared = null;
            StartCloudflaredTunnel();
        }

        static void StopCloudflaredTunnel()
        {
            publicTunnelUrl = "";
            try
            {
                if (activeCloudflared != null && !activeCloudflared.HasExited)
                    activeCloudflared.Kill();
            }
            catch { }
            activeCloudflared = null;
        }

        static void StartCloudflaredTunnel()
        {
            if (disableCloudflared) return;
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
                    ConfigureHttpDefaults();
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
                        string cfUrl = Environment.Is64BitOperatingSystem
                            ? "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe"
                            : "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-386.exe";
                        try
                        {
                            DownloadBinaryToFile(cfUrl, cfPath);
                        }
                        catch (Exception dlEx1)
                        {
                            Thread.Sleep(2000);
                            if (!isStopping && !File.Exists(cfPath))
                            {
                                try
                                {
                                    DownloadBinaryToFile(cfUrl, cfPath);
                                }
                                catch (Exception dlEx2)
                                {
                                    lastTunnelError = "No se pudo descargar cloudflared: " + dlEx2.Message;
                                    LogDiagnostic("Tunnel", lastTunnelError + " (intento1: " + dlEx1.Message + ")");
                                }
                            }
                        }
                    }

                    if (isStopping || !File.Exists(cfPath)) return;

                    string protoArg = forceTunnelHttp2 ? " --protocol http2" : "";
                    tunnelStartUtc = DateTime.UtcNow;

                    ProcessStartInfo psi = new ProcessStartInfo
                    {
                        FileName = cfPath,
                        Arguments = "tunnel --url http://127.0.0.1:" + serverPort + protoArg + " --no-autoupdate",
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
                            lastTunnelError = "";
                            LogDiagnostic("Tunnel", "Túnel activo" + (forceTunnelHttp2 ? " (HTTP/2)" : "") + ": " + publicTunnelUrl);
                            PublishToCloud(true);
                            BroadcastToHostMonitors(new Dictionary<string, object>
                            {
                                { "type", "tunnel_ready" },
                                { "publicTunnelUrl", publicTunnelUrl }
                            });
                            return;
                        }

                        if (!forceTunnelHttp2 && string.IsNullOrEmpty(publicTunnelUrl))
                        {
                            string lower = e.Data.ToLowerInvariant();
                            if (lower.Contains("failed to dial to edge with quic") ||
                                lower.Contains("timeout: no recent network activity") ||
                                lower.Contains("quic: no recent network activity"))
                            {
                                ThreadPool.QueueUserWorkItem(__ => FallbackTunnelToHttp2(p, "QUIC (UDP 7844) bloqueado o sin respuesta."));
                            }
                        }
                    };
                    p.OutputDataReceived += handler;
                    p.ErrorDataReceived += handler;
                    p.BeginOutputReadLine();
                    p.BeginErrorReadLine();

                    if (!forceTunnelHttp2)
                    {
                        ThreadPool.QueueUserWorkItem(__ =>
                        {
                            Thread.Sleep(16000);
                            try
                            {
                                if (!isStopping && activeCloudflared == p && !p.HasExited && string.IsNullOrEmpty(publicTunnelUrl) && !forceTunnelHttp2)
                                {
                                    FallbackTunnelToHttp2(p, "Tiempo agotado esperando QUIC (UDP 7844).");
                                }
                            }
                            catch { }
                        });
                    }
                }
                catch (Exception ex)
                {
                    lastTunnelError = "Error iniciando túnel Internet: " + ex.Message;
                    LogDiagnostic("Tunnel", lastTunnelError);
                }
                finally
                {
                    Interlocked.Exchange(ref isStartingTunnel, 0);
                }
            });
        }
    }
}

