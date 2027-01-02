using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using System.Windows.Forms;

namespace AnyPCApp
{
    static partial class NativeServer
    {
        static void BroadcastToHostMonitors(object msgObj)
        {
            string str = json.Serialize(msgObj);
            foreach (var c in clients.Values)
            {
                if (c.IsHostMonitor) c.SendText(str);
            }
        }

        static void HandleWebSocketClient(TcpClient tcp, Stream stream, string clientIp, bool isLocal, bool isOutboundClientMode = false)
        {
            var client = new WsClient
            {
                Tcp = tcp,
                Stream = stream,
                Ip = clientIp,
                IsLocal = isLocal,
                IsOutboundClientMode = isOutboundClientMode,
                TransportMode = isOutboundClientMode ? "relay" : "direct"
            };
            clients[client.Id] = client;

            try
            {
                while (tcp.Connected)
                {
                    int b0 = stream.ReadByte();
                    int b1 = stream.ReadByte();
                    if (b0 == -1 || b1 == -1) break;

                    int opcode = b0 & 0x0F;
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

                    if (opcode == 0x08) // Close frame
                    {
                        client.SendClose();
                        break;
                    }
                    else if (opcode == 0x09) // Ping frame
                    {
                        client.SendPong(payload);
                        continue;
                    }
                    else if (opcode == 0x01) // Text frame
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
                CleanupClientUploads(client.Id);
                CloseClientTerminal(client.Id);
                if (client.IsAuthenticated)
                {
                    if (!clients.Values.Any(c => c.IsAuthenticated && !c.IsHostMonitor))
                    {
                        string privErr;
                        SetPhysicalPrivacyMode(false, out privErr);
                    }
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

            // 0. End-to-End Encryption (E2EE) Handshake (ECDH P-256 + AES-256-CBC + HMAC-SHA256)
            if (type == "e2ee_hello" && ws.E2ee == null && !ws.IsHostMonitor)
            {
                try
                {
                    string clientPub = data.ContainsKey("pubKey") && data["pubKey"] != null ? data["pubKey"].ToString() : "";
                    var session = E2eeSession.CreateFromClientPub(clientPub);
                    ws.SendRawText(json.Serialize(new Dictionary<string, object>
                    {
                        { "type", "e2ee_ready" },
                        { "proto", "ecdh-p256-aes256cbc-hmac256" },
                        { "pubKey", session.HostPubBase64 },
                        { "fingerprint", session.Fingerprint }
                    }));
                    ws.E2ee = session;
                }
                catch
                {
                    ws.SendRawText(json.Serialize(new Dictionary<string, object> { { "type", "e2ee_error" }, { "error", "Error negociando cifrado E2EE." } }));
                    ws.SendClose();
                    try { if (ws.Tcp != null) ws.Tcp.Close(); } catch { }
                }
                return;
            }

            if (type == "e2ee" && ws.E2ee != null)
            {
                try
                {
                    string decryptedJson = ws.E2ee.DecryptTextEnvelope(data);
                    data = json.Deserialize<Dictionary<string, object>>(decryptedJson);
                    if (data == null || !data.ContainsKey("type")) return;
                    type = data["type"].ToString();
                }
                catch
                {
                    LogAudit("E2EE_TAMPER_DETECTED", ws.Ip, "Failed MAC or decryption");
                    ws.SendClose();
                    try { if (ws.Tcp != null) ws.Tcp.Close(); } catch { }
                    return;
                }
            }
            else if (ws.E2ee != null && type != "ping")
            {
                // Reject unencrypted control messages once E2EE is established
                return;
            }

            if (type == "register_host_monitor")
            {
                string reqToken = data.ContainsKey("localToken") && data["localToken"] != null ? data["localToken"].ToString() : "";
                if (!ws.IsLocal || !VerifyLocalControlToken(reqToken))
                {
                    LogAudit("HOST_MONITOR_DENIED", ws.Ip, "Invalid local origin or control token");
                    ws.SendText(json.Serialize(new { type = "host_monitor_denied" }));
                    return;
                }
                ws.IsHostMonitor = true;
                ws.SendText(json.Serialize(new { type = "host_monitor_registered" }));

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
                        { "e2ee", activeClient.E2ee != null },
                        { "e2eeFingerprint", activeClient.E2ee != null ? activeClient.E2ee.Fingerprint : null },
                        { "transportMode", activeClient.TransportMode },
                        { "profile", activeClient.PermissionProfile }
                    }));
                }
                return;
            }

            if (type == "auth")
            {
                string rateErr;
                if (!CheckAuthRateLimit(ws.Ip, out rateErr))
                {
                    ws.SendText(json.Serialize(new Dictionary<string, object> { { "type", "auth_fail" }, { "error", rateErr } }));
                    ws.SendClose();
                    try { if (ws.Tcp != null) ws.Tcp.Close(); } catch { }
                    return;
                }

                string key = data.ContainsKey("key") && data["key"] != null ? data["key"].ToString() : "";
                bool validMaster = !string.IsNullOrEmpty(passwordHash) && VerifyPasswordHash(key, passwordSalt, passwordHash);
                bool validPin = !string.IsNullOrEmpty(temporaryPin) && ConstantTimeEqualsString(key, temporaryPin);
                if (validMaster || validPin)
                {
                    RecordAuthAttempt(ws.Ip, true);
                    if (!string.IsNullOrEmpty(ws.RequestId))
                    {
                        ConsentReq cancelledCr;
                        if (pendingConsents.TryRemove(ws.RequestId, out cancelledCr))
                        {
                            try { cancelledCr.TimeoutTimer.Dispose(); } catch { }
                            BroadcastToHostMonitors(new Dictionary<string, object> { { "type", "incoming_request_cancelled" }, { "requestId", ws.RequestId } });
                        }
                    }

                    ws.IsAuthenticated = true;
                    ws.PermissionProfile = data.ContainsKey("profile") && data["profile"] != null ? data["profile"].ToString() : "full";
                    ws.ClientName = data.ContainsKey("clientName") && data["clientName"] != null ? data["clientName"].ToString() : "Cliente Remoto";
                    ws.ClientDeviceId = data.ContainsKey("clientDeviceId") && data["clientDeviceId"] != null ? data["clientDeviceId"].ToString() : "ANYPC-REMOTE";

                    LogAudit("AUTH_SUCCESS_DIRECT", ws.Ip, (validMaster ? "MASTER" : "PIN") + " e2ee=" + (ws.E2ee != null) + " transport=" + ws.TransportMode);

                    Size scAuth = GetScreenBounds();
                    var monListAuth = GetMonitorList();
                    ws.SendText(json.Serialize(new Dictionary<string, object>
                    {
                        { "type", "auth_ok" },
                        { "deviceId", deviceId },
                        { "deviceName", deviceName },
                        { "screen", new Dictionary<string, int> { { "width", scAuth.Width }, { "height", scAuth.Height } } },
                        { "monitors", monListAuth },
                        { "activeMonitor", activeMonitorIndex },
                        { "profile", ws.PermissionProfile },
                        { "e2ee", ws.E2ee != null },
                        { "e2eeFingerprint", ws.E2ee != null ? ws.E2ee.Fingerprint : null },
                        { "transportMode", ws.TransportMode }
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
                        { "e2ee", ws.E2ee != null },
                        { "e2eeFingerprint", ws.E2ee != null ? ws.E2ee.Fingerprint : null },
                        { "transportMode", ws.TransportMode },
                        { "profile", ws.PermissionProfile }
                    });

                    if (OnSessionStartedNotification != null)
                    {
                        OnSessionStartedNotification(ws.ClientName, ws.ClientDeviceId);
                    }
                }
                else
                {
                    RecordAuthAttempt(ws.Ip, false);
                    LogAudit("AUTH_FAILED", ws.Ip, "Invalid password or PIN");
                    if (!string.IsNullOrEmpty(ws.RequestId) && pendingConsents.ContainsKey(ws.RequestId))
                    {
                        ws.SendText(json.Serialize(new Dictionary<string, object> { { "type", "auth_fail_inline" }, { "error", "Contraseña o PIN incorrecto." } }));
                    }
                    else
                    {
                        ws.SendText(json.Serialize(new Dictionary<string, object> { { "type", "auth_fail" }, { "error", "Contraseña o PIN incorrecto." } }));
                    }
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
                ws.SendText(json.Serialize(new Dictionary<string, object>
                {
                    { "type", "waiting_for_host" },
                    { "requestId", reqId },
                    { "hasMasterPassword", !string.IsNullOrEmpty(passwordHash) },
                    { "deviceId", deviceId },
                    { "deviceName", deviceName }
                }));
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
                    var monListConsent = GetMonitorList();
                    cr.Client.SendText(json.Serialize(new Dictionary<string, object>
                    {
                        { "type", "auth_ok" },
                        { "deviceId", deviceId },
                        { "deviceName", deviceName },
                        { "screen", new Dictionary<string, int> { { "width", scConsent.Width }, { "height", scConsent.Height } } },
                        { "monitors", monListConsent },
                        { "activeMonitor", activeMonitorIndex },
                        { "profile", cr.Client.PermissionProfile },
                        { "e2ee", cr.Client.E2ee != null },
                        { "e2eeFingerprint", cr.Client.E2ee != null ? cr.Client.E2ee.Fingerprint : null },
                        { "transportMode", cr.Client.TransportMode }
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
                        { "e2ee", cr.Client.E2ee != null },
                        { "e2eeFingerprint", cr.Client.E2ee != null ? cr.Client.E2ee.Fingerprint : null },
                        { "transportMode", cr.Client.TransportMode },
                        { "profile", cr.Client.PermissionProfile }
                    });
                }
                else
                {
                    cr.Client.SendText(json.Serialize(new Dictionary<string, object> { { "type", "auth_fail" }, { "error", "El anfitrión rechazó la solicitud." } }));
                }
                return;
            }

            if (type == "terminate_sessions" && ws.IsLocal && ws.IsHostMonitor)
            {
                bool endedAny = false;
                foreach (var c in clients.Values)
                {
                    if (c.Id != ws.Id && c.IsAuthenticated)
                    {
                        endedAny = true;
                        c.IsAuthenticated = false;
                        c.SendText(json.Serialize(new Dictionary<string, object> { { "type", "session_terminated" }, { "error", "El anfitrión ha finalizado la sesión." } }));
                        c.SendClose();
                        try { if (c.Tcp != null) c.Tcp.Close(); } catch { }
                    }
                }
                if (endedAny)
                {
                    BroadcastToHostMonitors(new Dictionary<string, object> { { "type", "active_session_ended" } });
                }
                return;
            }

            if (type == "disconnect")
            {
                if (ws.IsAuthenticated)
                {
                    ws.IsAuthenticated = false;
                    BroadcastToHostMonitors(new Dictionary<string, object> { { "type", "active_session_ended" }, { "clientName", ws.ClientName } });
                }
                ws.SendClose();
                try { if (ws.Tcp != null) ws.Tcp.Close(); } catch { }
                return;
            }

            if (type == "chat_message")
            {
                if (!ws.IsHostMonitor && !ws.IsAuthenticated) return;
                string chatText = data.ContainsKey("text") && data["text"] != null ? data["text"].ToString() : "";
                if (chatText.Length > 4000) chatText = chatText.Substring(0, 4000);
                if (string.IsNullOrEmpty(chatText.Trim())) return;
                string senderName = data.ContainsKey("sender") && data["sender"] != null ? data["sender"].ToString() : "Usuario";
                if (senderName.Length > 64) senderName = senderName.Substring(0, 64);
                string msgStr = json.Serialize(new Dictionary<string, object>
                {
                    { "type", "chat_message" },
                    { "sender", senderName },
                    { "text", chatText },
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
                        if (perms.ContainsKey("terminal"))
                        {
                            c.AllowTerminal = Convert.ToBoolean(perms["terminal"]);
                            if (!c.AllowTerminal) CloseClientTerminal(c.Id);
                        }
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
                                    { "terminal", c.AllowTerminal },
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

            if (type == "privacy_mode" && ((ws.IsLocal && ws.IsHostMonitor) || (ws.IsAuthenticated && ws.PermissionProfile != "view_only" && ws.AllowInput)))
            {
                bool enablePriv = data.ContainsKey("enabled") && data["enabled"] != null && Convert.ToBoolean(data["enabled"]);
                string privErr;
                bool ok = SetPhysicalPrivacyMode(enablePriv, out privErr);
                var resp = new Dictionary<string, object>
                {
                    { "type", "privacy_mode_status" },
                    { "enabled", isPrivacyBlackoutActive },
                    { "ok", ok },
                    { "error", privErr }
                };
                string respStr = json.Serialize(resp);
                ws.SendText(respStr);
                foreach (var c in clients.Values)
                {
                    if (c.Id != ws.Id && (c.IsHostMonitor || c.IsAuthenticated)) c.SendText(respStr);
                }
                return;
            }

            if (!ws.IsAuthenticated) return;

            if (type == "select_monitor")
            {
                int reqIdx = 0;
                if (data.ContainsKey("monitorIndex") && data["monitorIndex"] != null)
                {
                    try { reqIdx = Convert.ToInt32(data["monitorIndex"]); } catch { reqIdx = 0; }
                }
                var monList = GetMonitorList();
                if (reqIdx < -1 || reqIdx >= monList.Count) reqIdx = 0;
                if (reqIdx == -1 && monList.Count <= 1) reqIdx = 0;
                activeMonitorIndex = reqIdx;
                Rectangle newBounds = GetActiveMonitorBounds();
                string monPayload = json.Serialize(new Dictionary<string, object>
                {
                    { "type", "monitor_changed" },
                    { "activeMonitor", activeMonitorIndex },
                    { "monitors", monList },
                    { "screen", new Dictionary<string, int> { { "width", newBounds.Width }, { "height", newBounds.Height } } }
                });
                foreach (var c in clients.Values)
                {
                    if (c.IsAuthenticated && !c.IsHostMonitor) c.SendText(monPayload);
                }
                return;
            }

            if (type == "fs_list" || type == "fs_mkdir" || type == "fs_delete" || type == "fs_download" ||
                type == "fs_upload_start" || type == "fs_upload_chunk" || type == "fs_upload_end")
            {
                HandleFsMessage(ws, type, data);
                return;
            }

            if (type == "term_open" || type == "term_input" || type == "term_close")
            {
                HandleTerminalMessage(ws, type, data);
                return;
            }

            if (type == "text" && data.ContainsKey("text"))
            {
                if (!ws.AllowClipboard) return;
                try { SendUnicodeText(data["text"].ToString()); } catch { }
                return;
            }
            else if (type == "clipboard_set" && data.ContainsKey("text"))
            {
                if (!ws.AllowClipboard) return;
                string clipText = data["text"] != null ? data["text"].ToString() : "";
                bool shouldPaste = false;
                if (data.ContainsKey("paste") && data["paste"] != null)
                {
                    try { shouldPaste = Convert.ToBoolean(data["paste"]); } catch { }
                }
                SetClipboardTextNative(clipText);
                if (shouldPaste && ws.PermissionProfile != "view_only" && ws.AllowInput)
                {
                    Thread.Sleep(35);
                    SendKeyCombo(0x11, 0x56);
                }
                return;
            }
            else if (type == "clipboard_set_image" && data.ContainsKey("dataUrl"))
            {
                if (!ws.AllowClipboard) return;
                string imgUrl = data["dataUrl"] != null ? data["dataUrl"].ToString() : "";
                bool shouldPaste = false;
                if (data.ContainsKey("paste") && data["paste"] != null)
                {
                    try { shouldPaste = Convert.ToBoolean(data["paste"]); } catch { }
                }
                if (SetClipboardImageFromBase64Native(imgUrl) && shouldPaste && ws.PermissionProfile != "view_only" && ws.AllowInput)
                {
                    Thread.Sleep(45);
                    SendKeyCombo(0x11, 0x56);
                }
                return;
            }
            else if (type == "clipboard_get")
            {
                if (!ws.AllowClipboard) return;
                string current = GetClipboardTextNative();
                if (!string.IsNullOrEmpty(current))
                {
                    lock (clipboardLock)
                    {
                        lastClipboardText = current;
                        lastClipboardImageSig = "";
                        lastClipboardSeq = GetClipboardSequenceNumber();
                    }
                    ws.SendText(json.Serialize(new Dictionary<string, object>
                    {
                        { "type", "clipboard_sync" },
                        { "format", "text" },
                        { "text", current }
                    }));
                    return;
                }
                string imgB64 = GetClipboardImagePngBase64Native();
                if (!string.IsNullOrEmpty(imgB64))
                {
                    lock (clipboardLock)
                    {
                        lastClipboardText = "";
                        lastClipboardImageSig = ComputeShortImageSig(imgB64);
                        lastClipboardSeq = GetClipboardSequenceNumber();
                    }
                    ws.SendText(json.Serialize(new Dictionary<string, object>
                    {
                        { "type", "clipboard_sync" },
                        { "format", "image" },
                        { "dataUrl", "data:image/png;base64," + imgB64 }
                    }));
                    return;
                }
                ws.SendText(json.Serialize(new Dictionary<string, object>
                {
                    { "type", "clipboard_sync" },
                    { "format", "nontext" },
                    { "text", "" }
                }));
                return;
            }
            else if (type == "shortcut")
            {
                if (!ws.AllowShortcuts) return;
                string sc = (data.ContainsKey("action") ? data["action"].ToString() : (data.ContainsKey("name") ? data["name"].ToString() : "")).ToLowerInvariant();
                if (sc == "lock") LockWorkStation();
                else if (sc == "taskmgr") SendKeyCombo(0x11, 0x10, 0x1B);
                else if (sc == "desktop") SendKeyCombo(0x5B, 0x44);
                else if (sc == "alttab") SendKeyCombo(0x12, 0x09);
                else if (sc == "esc") SendKeyCombo(0x1B);
                else if (sc == "cad") SendCtrlAltDel();
                else if (sc == "paste" && ws.AllowInput && ws.PermissionProfile != "view_only") SendKeyCombo(0x11, 0x56);
                else if (sc == "copy" && ws.AllowInput && ws.PermissionProfile != "view_only") SendKeyCombo(0x11, 0x43);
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
                MoveCursorOnActiveMonitor(Convert.ToInt32(data["x"]), Convert.ToInt32(data["y"]));
            }
            else if (type == "mouse")
            {
                if (data.ContainsKey("x") && data.ContainsKey("y"))
                    MoveCursorOnActiveMonitor(Convert.ToInt32(data["x"]), Convert.ToInt32(data["y"]));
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
                if (data.ContainsKey("x") && data.ContainsKey("y"))
                    MoveCursorOnActiveMonitor(Convert.ToInt32(data["x"]), Convert.ToInt32(data["y"]));
                double dy = 0;
                if (data.ContainsKey("deltaY") && data["deltaY"] != null)
                    dy = Convert.ToDouble(data["deltaY"]);
                else if (data.ContainsKey("delta") && data["delta"] != null)
                    dy = Convert.ToDouble(data["delta"]);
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
    }
}

