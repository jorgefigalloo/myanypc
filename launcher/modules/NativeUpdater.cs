using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Threading;

namespace AnyPCApp
{
    static partial class NativeServer
    {
        const string UpdateManifestUrl = "https://myanypc.vercel.app/version.json";
        static int isUpdatingSelf = 0;

        static string ComputeFileSha256Hex(string filePath)
        {
            using (var sha = SHA256.Create())
            using (var fs = new FileStream(filePath, FileMode.Open, FileAccess.Read, FileShare.Read))
            {
                byte[] hash = sha.ComputeHash(fs);
                return BitConverter.ToString(hash).Replace("-", "").ToLowerInvariant();
            }
        }

        static bool IsValidWindowsPeFile(string filePath)
        {
            try
            {
                var fi = new FileInfo(filePath);
                if (!fi.Exists || fi.Length < 150000) return false;
                byte[] hdr = new byte[2];
                using (var fs = new FileStream(filePath, FileMode.Open, FileAccess.Read, FileShare.Read))
                {
                    if (fs.Read(hdr, 0, 2) != 2) return false;
                }
                return hdr[0] == 0x4D && hdr[1] == 0x5A; // "MZ"
            }
            catch
            {
                return false;
            }
        }

        static bool IsTrustedUpdateUrl(string url)
        {
            if (string.IsNullOrEmpty(url)) return false;
            try
            {
                Uri u = new Uri(url.Trim());
                return u.Scheme.Equals("https", StringComparison.OrdinalIgnoreCase) &&
                       u.Host.Equals("myanypc.vercel.app", StringComparison.OrdinalIgnoreCase);
            }
            catch
            {
                return false;
            }
        }

        static bool IsNewerSemVer(string remoteVer, string localVer)
        {
            try
            {
                string[] rp = (remoteVer ?? "0.0.0").TrimStart('v', 'V').Split('.');
                string[] lp = (localVer ?? "0.0.0").TrimStart('v', 'V').Split('.');
                int max = Math.Max(rp.Length, lp.Length);
                for (int i = 0; i < max; i++)
                {
                    int rv = 0, lv = 0;
                    if (i < rp.Length) int.TryParse(rp[i], out rv);
                    if (i < lp.Length) int.TryParse(lp[i], out lv);
                    if (rv > lv) return true;
                    if (rv < lv) return false;
                }
            }
            catch { }
            return false;
        }

        static bool PerformWindowsSelfUpdate(out string targetVersion, out string errorMsg, out bool fallbackToZip)
        {
            targetVersion = Program.AppVersion;
            errorMsg = null;
            fallbackToZip = false;

            if (Interlocked.CompareExchange(ref isUpdatingSelf, 1, 0) != 0)
            {
                errorMsg = "Ya hay una actualización en curso.";
                return false;
            }

            string curExe = "";
            string newExe = "";
            string oldExe = "";
            bool swappedOld = false;

            try
            {
                ConfigureHttpDefaults();
                string manifestRaw;
                HttpWebRequest mReq = (HttpWebRequest)WebRequest.Create(UpdateManifestUrl + "?t=" + UnixTimeMs());
                mReq.Method = "GET";
                mReq.UserAgent = "AnyPC-Enterprise/" + Program.AppVersion;
                mReq.Timeout = 12000;
                mReq.ReadWriteTimeout = 12000;
                using (WebResponse mResp = mReq.GetResponse())
                using (StreamReader sr = new StreamReader(mResp.GetResponseStream(), Encoding.UTF8))
                {
                    manifestRaw = sr.ReadToEnd();
                }

                var manifest = json.Deserialize<Dictionary<string, object>>(manifestRaw);
                if (manifest == null || !manifest.ContainsKey("version"))
                {
                    errorMsg = "No se pudo leer el manifiesto de actualización.";
                    fallbackToZip = true;
                    return false;
                }

                string remoteVersion = manifest["version"] != null ? manifest["version"].ToString().Trim() : "";
                targetVersion = remoteVersion;
                if (!IsNewerSemVer(remoteVersion, Program.AppVersion))
                {
                    errorMsg = "Ya tienes instalada la última versión (v" + Program.AppVersion + ").";
                    return false;
                }

                curExe = Assembly.GetExecutingAssembly().Location;
                string exeName = Path.GetFileName(curExe);
                bool isServiceWorker = exeName.Equals("AnyPCDesktopWorker.exe", StringComparison.OrdinalIgnoreCase);

                var downloads = manifest.ContainsKey("downloads") ? manifest["downloads"] as Dictionary<string, object> : null;
                var shaMap = manifest.ContainsKey("sha256") ? manifest["sha256"] as Dictionary<string, object> : null;

                string dlKey = isServiceWorker ? "windowsWorkerExe" : "windowsExe";
                string dlUrl = (downloads != null && downloads.ContainsKey(dlKey) && downloads[dlKey] != null)
                    ? downloads[dlKey].ToString().Trim()
                    : "";
                string expectedSha = (shaMap != null && shaMap.ContainsKey(dlKey) && shaMap[dlKey] != null)
                    ? shaMap[dlKey].ToString().Trim().ToLowerInvariant()
                    : "";

                if (!IsTrustedUpdateUrl(dlUrl))
                {
                    errorMsg = "URL de actualización no disponible para este binario.";
                    fallbackToZip = true;
                    return false;
                }

                newExe = curExe + ".new";
                oldExe = curExe + ".old";

                try { if (File.Exists(newExe)) File.Delete(newExe); } catch { }

                HttpWebRequest dlReq = (HttpWebRequest)WebRequest.Create(dlUrl);
                dlReq.Method = "GET";
                dlReq.UserAgent = "AnyPC-Enterprise/" + Program.AppVersion;
                dlReq.Timeout = 45000;
                dlReq.ReadWriteTimeout = 45000;
                using (WebResponse dlResp = dlReq.GetResponse())
                using (Stream rs = dlResp.GetResponseStream())
                using (FileStream fs = new FileStream(newExe, FileMode.Create, FileAccess.Write, FileShare.None))
                {
                    rs.CopyTo(fs);
                }

                if (!IsValidWindowsPeFile(newExe))
                {
                    try { File.Delete(newExe); } catch { }
                    errorMsg = "El archivo descargado no es un ejecutable Windows válido.";
                    fallbackToZip = true;
                    return false;
                }

                if (!string.IsNullOrEmpty(expectedSha))
                {
                    string actualSha = ComputeFileSha256Hex(newExe);
                    if (!ConstantTimeEqualsString(actualSha, expectedSha))
                    {
                        try { File.Delete(newExe); } catch { }
                        LogAudit("SELF_UPDATE_SHA256_MISMATCH", "127.0.0.1", "expected=" + expectedSha + " actual=" + actualSha);
                        errorMsg = "Error de integridad SHA-256 al verificar la actualización.";
                        fallbackToZip = true;
                        return false;
                    }
                }

                try { if (File.Exists(oldExe)) File.Delete(oldExe); } catch { }

                // Atomic hot-swap: Windows permits renaming a running .exe, then placing the new binary
                File.Move(curExe, oldExe);
                swappedOld = true;
                File.Move(newExe, curExe);

                LogAudit("SELF_UPDATE_APPLIED", "127.0.0.1", "v" + Program.AppVersion + " -> v" + remoteVersion);
                LogDiagnostic("Updater", "Actualización aplicada correctamente: v" + Program.AppVersion + " -> v" + remoteVersion);

                // Schedule clean restart after HTTP 200 flushes to the browser
                string exeToLaunch = curExe;
                bool workerMode = isServiceWorker;
                Thread restartThread = new Thread(() =>
                {
                    Thread.Sleep(450);
                    try { Stop(); } catch { }
                    Thread.Sleep(250);
                    if (!workerMode)
                    {
                        try
                        {
                            ProcessStartInfo psi = new ProcessStartInfo
                            {
                                FileName = exeToLaunch,
                                Arguments = "--silent",
                                WorkingDirectory = Path.GetDirectoryName(exeToLaunch),
                                UseShellExecute = false
                            };
                            Process.Start(psi);
                        }
                        catch (Exception ex)
                        {
                            LogDiagnostic("Updater", "Error relanzando nueva versión: " + ex.Message);
                        }
                    }
                    // If running as AnyPCDesktopWorker.exe, exiting lets AnyPCService.exe immediately respawn the updated worker
                    if (OnShutdownRequested != null) OnShutdownRequested();
                    else Environment.Exit(0);
                }) { IsBackground = true };
                restartThread.Start();

                return true;
            }
            catch (Exception ex)
            {
                // Rollback if curExe was moved to oldExe before failure
                if (swappedOld && !string.IsNullOrEmpty(oldExe) && !string.IsNullOrEmpty(curExe))
                {
                    try
                    {
                        if (!File.Exists(curExe) && File.Exists(oldExe))
                            File.Move(oldExe, curExe);
                    }
                    catch { }
                }
                try { if (!string.IsNullOrEmpty(newExe) && File.Exists(newExe)) File.Delete(newExe); } catch { }
                LogDiagnostic("Updater", "Auto-actualización bloqueada o fallida: " + ex.Message);
                errorMsg = "No se pudo aplicar la actualización automática (" + ex.Message + "). Descargando paquete .ZIP de respaldo...";
                fallbackToZip = true;
                Interlocked.Exchange(ref isUpdatingSelf, 0);
                return false;
            }
        }
    }
}
