using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;

namespace AnyPCApp
{
    static partial class NativeServer
    {
        const int FsChunkSize = 128 * 1024;
        const long MaxFsUploadBytes = 512L * 1024L * 1024L;

        class ActiveFileUpload
        {
            public FileStream Stream;
            public string PartPath;
            public string FinalPath;
            public long Received;
            public long TotalSize;
        }

        static readonly ConcurrentDictionary<string, ActiveFileUpload> activeUploads =
            new ConcurrentDictionary<string, ActiveFileUpload>();

        static List<Dictionary<string, object>> GetFsQuickShortcuts()
        {
            var list = new List<Dictionary<string, object>>();
            try
            {
                string home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
                if (!string.IsNullOrEmpty(home) && Directory.Exists(home))
                    list.Add(new Dictionary<string, object> { { "name", "Inicio (Usuario)" }, { "path", home }, { "isDir", true }, { "isSpecial", true } });

                string desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
                if (!string.IsNullOrEmpty(desktop) && Directory.Exists(desktop))
                    list.Add(new Dictionary<string, object> { { "name", "Escritorio" }, { "path", desktop }, { "isDir", true }, { "isSpecial", true } });

                string docs = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);
                if (!string.IsNullOrEmpty(docs) && Directory.Exists(docs))
                    list.Add(new Dictionary<string, object> { { "name", "Documentos" }, { "path", docs }, { "isDir", true }, { "isSpecial", true } });

                string downloads = Path.Combine(home ?? "", "Downloads");
                if (Directory.Exists(downloads))
                    list.Add(new Dictionary<string, object> { { "name", "Descargas" }, { "path", downloads }, { "isDir", true }, { "isSpecial", true } });

                foreach (var drv in DriveInfo.GetDrives())
                {
                    try
                    {
                        if (!drv.IsReady) continue;
                        string lbl = string.IsNullOrEmpty(drv.VolumeLabel)
                            ? ("Disco " + drv.Name.TrimEnd('\\'))
                            : (drv.VolumeLabel + " (" + drv.Name.TrimEnd('\\') + ")");
                        list.Add(new Dictionary<string, object> { { "name", lbl }, { "path", drv.RootDirectory.FullName }, { "isDir", true }, { "isDrive", true } });
                    }
                    catch { }
                }
            }
            catch { }
            return list;
        }

        static void HandleFsMessage(WsClient ws, string type, Dictionary<string, object> data)
        {
            if (!ws.IsAuthenticated || !ws.AllowFiles)
            {
                ws.SendText(json.Serialize(new Dictionary<string, object>
                {
                    { "type", "fs_error" },
                    { "error", "El anfitrión ha desactivado el acceso a archivos." }
                }));
                return;
            }

            string transferId = data.ContainsKey("transferId") && data["transferId"] != null ? data["transferId"].ToString() : "";

            try
            {
                if (type == "fs_list")
                {
                    string rawPath = data.ContainsKey("path") && data["path"] != null ? data["path"].ToString().Trim() : "";
                    var shortcuts = GetFsQuickShortcuts();
                    if (string.IsNullOrEmpty(rawPath))
                    {
                        ws.SendText(json.Serialize(new Dictionary<string, object>
                        {
                            { "type", "fs_list_result" },
                            { "path", "" },
                            { "parent", "" },
                            { "shortcuts", shortcuts },
                            { "entries", shortcuts }
                        }));
                        return;
                    }

                    string full = Path.GetFullPath(rawPath);
                    var dirInfo = new DirectoryInfo(full);
                    if (!dirInfo.Exists)
                    {
                        ws.SendText(json.Serialize(new Dictionary<string, object> { { "type", "fs_error" }, { "error", "La carpeta no existe: " + full } }));
                        return;
                    }

                    var entries = new List<Dictionary<string, object>>();
                    try
                    {
                        foreach (var sub in dirInfo.GetDirectories().OrderBy(d => d.Name, StringComparer.OrdinalIgnoreCase).Take(400))
                        {
                            try
                            {
                                entries.Add(new Dictionary<string, object>
                                {
                                    { "name", sub.Name },
                                    { "path", sub.FullName },
                                    { "isDir", true },
                                    { "size", 0L },
                                    { "mtime", (long)(sub.LastWriteTimeUtc - new DateTime(1970, 1, 1)).TotalMilliseconds }
                                });
                            }
                            catch { }
                        }
                        foreach (var f in dirInfo.GetFiles().OrderBy(x => x.Name, StringComparer.OrdinalIgnoreCase).Take(400))
                        {
                            try
                            {
                                entries.Add(new Dictionary<string, object>
                                {
                                    { "name", f.Name },
                                    { "path", f.FullName },
                                    { "isDir", false },
                                    { "size", f.Length },
                                    { "mtime", (long)(f.LastWriteTimeUtc - new DateTime(1970, 1, 1)).TotalMilliseconds }
                                });
                            }
                            catch { }
                        }
                    }
                    catch (Exception ex)
                    {
                        ws.SendText(json.Serialize(new Dictionary<string, object> { { "type", "fs_error" }, { "error", "Acceso denegado: " + ex.Message } }));
                        return;
                    }

                    string parent = dirInfo.Parent != null ? dirInfo.Parent.FullName : "";
                    ws.SendText(json.Serialize(new Dictionary<string, object>
                    {
                        { "type", "fs_list_result" },
                        { "path", dirInfo.FullName },
                        { "parent", parent },
                        { "shortcuts", shortcuts },
                        { "entries", entries }
                    }));
                    return;
                }

                if (type == "fs_mkdir")
                {
                    if (ws.PermissionProfile == "view_only") { ws.SendText(json.Serialize(new Dictionary<string, object> { { "type", "fs_error" }, { "error", "Modo Solo Ver no permite crear carpetas." } })); return; }
                    string parentPath = data.ContainsKey("path") && data["path"] != null ? data["path"].ToString() : "";
                    string name = data.ContainsKey("name") && data["name"] != null ? data["name"].ToString().Trim() : "";
                    foreach (char c in Path.GetInvalidFileNameChars()) name = name.Replace(c.ToString(), "");
                    if (string.IsNullOrEmpty(name) || name == "." || name == "..")
                        throw new Exception("Nombre de carpeta inválido.");
                    string dest = Path.Combine(Path.GetFullPath(parentPath), name);
                    Directory.CreateDirectory(dest);
                    ws.SendText(json.Serialize(new Dictionary<string, object> { { "type", "fs_op_ok" }, { "op", "mkdir" }, { "path", dest } }));
                    return;
                }

                if (type == "fs_delete")
                {
                    if (ws.PermissionProfile == "view_only") { ws.SendText(json.Serialize(new Dictionary<string, object> { { "type", "fs_error" }, { "error", "Modo Solo Ver no permite eliminar archivos." } })); return; }
                    string target = data.ContainsKey("path") && data["path"] != null ? Path.GetFullPath(data["path"].ToString()) : "";
                    if (string.IsNullOrEmpty(target) || target.Length <= 3)
                        throw new Exception("No se puede eliminar una unidad raíz.");
                    if (Directory.Exists(target)) Directory.Delete(target, false);
                    else if (File.Exists(target)) File.Delete(target);
                    ws.SendText(json.Serialize(new Dictionary<string, object> { { "type", "fs_op_ok" }, { "op", "delete" }, { "path", target } }));
                    return;
                }

                if (type == "fs_download")
                {
                    string target = data.ContainsKey("path") && data["path"] != null ? Path.GetFullPath(data["path"].ToString()) : "";
                    if (!File.Exists(target)) throw new Exception("Archivo no encontrado.");
                    string tid = string.IsNullOrEmpty(transferId) ? Guid.NewGuid().ToString("N") : transferId;

                    ThreadPool.QueueUserWorkItem(_ =>
                    {
                        try
                        {
                            var fi = new FileInfo(target);
                            long totalSize = fi.Length;
                            int totalChunks = (int)Math.Max(1, (totalSize + FsChunkSize - 1) / FsChunkSize);
                            ws.SendText(json.Serialize(new Dictionary<string, object>
                            {
                                { "type", "fs_download_meta" },
                                { "transferId", tid },
                                { "fileName", fi.Name },
                                { "totalSize", totalSize },
                                { "totalChunks", totalChunks }
                            }));

                            byte[] buffer = new byte[FsChunkSize];
                            using (FileStream fs = new FileStream(target, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
                            {
                                int seq = 0;
                                int read;
                                while ((read = fs.Read(buffer, 0, buffer.Length)) > 0)
                                {
                                    if (ws.Tcp == null || !ws.Tcp.Connected) return;
                                    ws.SendText(json.Serialize(new Dictionary<string, object>
                                    {
                                        { "type", "fs_download_chunk" },
                                        { "transferId", tid },
                                        { "seq", seq },
                                        { "totalChunks", totalChunks },
                                        { "data", Convert.ToBase64String(buffer, 0, read) }
                                    }));
                                    seq++;
                                    Thread.Sleep(6);
                                }
                            }

                            ws.SendText(json.Serialize(new Dictionary<string, object>
                            {
                                { "type", "fs_download_end" },
                                { "transferId", tid },
                                { "fileName", fi.Name },
                                { "totalSize", totalSize }
                            }));
                        }
                        catch (Exception dlEx)
                        {
                            ws.SendText(json.Serialize(new Dictionary<string, object>
                            {
                                { "type", "fs_error" },
                                { "transferId", tid },
                                { "error", "Error descargando archivo: " + dlEx.Message }
                            }));
                        }
                    });
                    return;
                }

                if (type == "fs_upload_start")
                {
                    if (ws.PermissionProfile == "view_only") { ws.SendText(json.Serialize(new Dictionary<string, object> { { "type", "fs_error" }, { "transferId", transferId }, { "error", "Modo Solo Ver no permite subir archivos." } })); return; }
                    string destDir = data.ContainsKey("destDir") && data["destDir"] != null ? Path.GetFullPath(data["destDir"].ToString()) : "";
                    string fileName = data.ContainsKey("fileName") && data["fileName"] != null ? Path.GetFileName(data["fileName"].ToString()) : "archivo";
                    long totalSize = data.ContainsKey("totalSize") && data["totalSize"] != null ? Convert.ToInt64(data["totalSize"]) : 0L;
                    if (totalSize > MaxFsUploadBytes) throw new Exception("El archivo excede el límite de 512 MB.");
                    if (!Directory.Exists(destDir)) throw new Exception("La carpeta destino no existe.");

                    foreach (char c in Path.GetInvalidFileNameChars()) fileName = fileName.Replace(c, '_');
                    string finalPath = Path.Combine(destDir, fileName);
                    string partPath = finalPath + ".anypc.part";
                    string key = ws.Id + ":" + transferId;

                    var up = new ActiveFileUpload
                    {
                        Stream = new FileStream(partPath, FileMode.Create, FileAccess.Write, FileShare.None),
                        PartPath = partPath,
                        FinalPath = finalPath,
                        Received = 0,
                        TotalSize = totalSize
                    };
                    activeUploads[key] = up;
                    ws.SendText(json.Serialize(new Dictionary<string, object> { { "type", "fs_upload_ready" }, { "transferId", transferId } }));
                    return;
                }

                if (type == "fs_upload_chunk")
                {
                    string key = ws.Id + ":" + transferId;
                    ActiveFileUpload up;
                    if (!activeUploads.TryGetValue(key, out up)) throw new Exception("Sesión de carga no encontrada.");
                    byte[] chunk = Convert.FromBase64String(data["data"].ToString());
                    up.Received += chunk.Length;
                    if (up.Received > MaxFsUploadBytes)
                    {
                        CleanupSingleUpload(key);
                        throw new Exception("Límite de carga excedido.");
                    }
                    up.Stream.Write(chunk, 0, chunk.Length);
                    ws.SendText(json.Serialize(new Dictionary<string, object> { { "type", "fs_upload_ack" }, { "transferId", transferId }, { "received", up.Received } }));
                    return;
                }

                if (type == "fs_upload_end")
                {
                    string key = ws.Id + ":" + transferId;
                    ActiveFileUpload up;
                    if (!activeUploads.TryRemove(key, out up)) throw new Exception("Sesión de carga no encontrada.");
                    up.Stream.Flush();
                    up.Stream.Dispose();
                    if (File.Exists(up.FinalPath)) File.Delete(up.FinalPath);
                    File.Move(up.PartPath, up.FinalPath);
                    ws.SendText(json.Serialize(new Dictionary<string, object>
                    {
                        { "type", "fs_upload_done" },
                        { "transferId", transferId },
                        { "path", up.FinalPath },
                        { "size", up.Received }
                    }));
                    return;
                }
            }
            catch (Exception ex)
            {
                ws.SendText(json.Serialize(new Dictionary<string, object>
                {
                    { "type", "fs_error" },
                    { "transferId", transferId },
                    { "error", ex.Message }
                }));
            }
        }

        static void CleanupSingleUpload(string key)
        {
            ActiveFileUpload up;
            if (activeUploads.TryRemove(key, out up))
            {
                try { up.Stream.Dispose(); } catch { }
                try { if (File.Exists(up.PartPath)) File.Delete(up.PartPath); } catch { }
            }
        }

        static void CleanupClientUploads(string clientId)
        {
            string prefix = clientId + ":";
            foreach (var k in activeUploads.Keys.Where(x => x.StartsWith(prefix, StringComparison.Ordinal)).ToList())
            {
                CleanupSingleUpload(k);
            }
        }
    }
}
