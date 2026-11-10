using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

namespace AnyPCApp
{
    static partial class NativeServer
    {
        static string ConfigFilePath
        {
            get { return Path.Combine(Program.AppDataRoot, "config.json"); }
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
    }
}

