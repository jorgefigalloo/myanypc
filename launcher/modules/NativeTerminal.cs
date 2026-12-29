using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Text;
using System.Threading;

namespace AnyPCApp
{
    static partial class NativeServer
    {
        static readonly ConcurrentDictionary<string, Process> activeTerminals =
            new ConcurrentDictionary<string, Process>();

        static void HandleTerminalMessage(WsClient ws, string type, Dictionary<string, object> data)
        {
            if (!ws.IsAuthenticated || !ws.AllowTerminal || ws.PermissionProfile == "view_only")
            {
                ws.SendText(json.Serialize(new Dictionary<string, object>
                {
                    { "type", "term_error" },
                    { "error", "El anfitrión ha desactivado la Terminal Remota o estás en modo Solo Ver." }
                }));
                return;
            }

            if (type == "term_open")
            {
                CloseClientTerminal(ws.Id);
                string pref = data.ContainsKey("shell") && data["shell"] != null ? data["shell"].ToString().ToLowerInvariant() : "cmd";
                bool usePs = pref == "powershell";
                string exe = usePs ? "powershell.exe" : "cmd.exe";
                string args = usePs
                    ? "-NoLogo -NoExit -Command \"[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; [Console]::InputEncoding=[System.Text.Encoding]::UTF8\""
                    : "/Q /K chcp 65001 >nul";

                try
                {
                    var psi = new ProcessStartInfo
                    {
                        FileName = exe,
                        Arguments = args,
                        WorkingDirectory = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
                        UseShellExecute = false,
                        CreateNoWindow = true,
                        WindowStyle = ProcessWindowStyle.Hidden,
                        RedirectStandardInput = true,
                        RedirectStandardOutput = true,
                        RedirectStandardError = true,
                        StandardOutputEncoding = Encoding.UTF8,
                        StandardErrorEncoding = Encoding.UTF8
                    };

                    Process p = new Process { StartInfo = psi, EnableRaisingEvents = true };
                    p.Start();
                    activeTerminals[ws.Id] = p;

                    ws.SendText(json.Serialize(new Dictionary<string, object>
                    {
                        { "type", "term_ready" },
                        { "shell", exe },
                        { "cwd", psi.WorkingDirectory },
                        { "platform", "win32" }
                    }));

                    StartTerminalReader(ws, p, p.StandardOutput, "stdout");
                    StartTerminalReader(ws, p, p.StandardError, "stderr");

                    p.Exited += (s, e) =>
                    {
                        Process removed;
                        activeTerminals.TryRemove(ws.Id, out removed);
                        ws.SendText(json.Serialize(new Dictionary<string, object>
                        {
                            { "type", "term_exit" },
                            { "code", 0 }
                        }));
                    };
                }
                catch (Exception ex)
                {
                    ws.SendText(json.Serialize(new Dictionary<string, object>
                    {
                        { "type", "term_error" },
                        { "error", "No se pudo abrir la terminal: " + ex.Message }
                    }));
                }
                return;
            }

            if (type == "term_input")
            {
                Process p;
                if (!activeTerminals.TryGetValue(ws.Id, out p) || p.HasExited) return;
                string input = data.ContainsKey("data") && data["data"] != null ? data["data"].ToString() : "";
                try
                {
                    p.StandardInput.Write(input);
                    p.StandardInput.Flush();
                }
                catch { }
                return;
            }

            if (type == "term_close")
            {
                CloseClientTerminal(ws.Id);
            }
        }

        static void StartTerminalReader(WsClient ws, Process proc, System.IO.StreamReader reader, string streamName)
        {
            Thread t = new Thread(() =>
            {
                char[] buf = new char[2048];
                try
                {
                    while (!proc.HasExited)
                    {
                        int n = reader.Read(buf, 0, buf.Length);
                        if (n <= 0) break;
                        string chunk = new string(buf, 0, n);
                        ws.SendText(json.Serialize(new Dictionary<string, object>
                        {
                            { "type", "term_output" },
                            { "stream", streamName },
                            { "data", chunk }
                        }));
                    }
                }
                catch { }
            }) { IsBackground = true };
            t.Start();
        }

        static void CloseClientTerminal(string clientId)
        {
            Process p;
            if (activeTerminals.TryRemove(clientId, out p))
            {
                try { if (!p.HasExited) p.Kill(); } catch { }
                try { p.Dispose(); } catch { }
            }
        }
    }
}
