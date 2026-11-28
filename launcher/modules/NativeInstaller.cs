using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using Microsoft.Win32;

namespace AnyPCApp
{
    static partial class NativeServer
    {
        static string StartupShortcutPath
        {
            get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Startup), "AnyPC Enterprise.lnk"); }
        }

        public static bool IsWindowsServiceInstalled()
        {
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo("sc.exe", "query AnyPCService")
                {
                    CreateNoWindow = true,
                    UseShellExecute = false,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true
                };
                using (Process p = Process.Start(psi))
                {
                    string outTxt = p.StandardOutput.ReadToEnd();
                    p.WaitForExit(1500);
                    return p.ExitCode == 0 && outTxt.IndexOf("SERVICE_NAME", StringComparison.OrdinalIgnoreCase) >= 0;
                }
            }
            catch { return false; }
        }

        public static bool IsWindowsServiceRunning()
        {
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo("sc.exe", "query AnyPCService")
                {
                    CreateNoWindow = true,
                    UseShellExecute = false,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true
                };
                using (Process p = Process.Start(psi))
                {
                    string outTxt = p.StandardOutput.ReadToEnd();
                    p.WaitForExit(1500);
                    return p.ExitCode == 0 && outTxt.IndexOf("RUNNING", StringComparison.OrdinalIgnoreCase) >= 0;
                }
            }
            catch { return false; }
        }

        static bool CleanupPreviousVersions(bool removeCurrentShortcuts, bool purgeConfig, out string summary)
        {
            List<string> actions = new List<string>();
            try
            {
                int myPid = Process.GetCurrentProcess().Id;
                foreach (string procName in new[] { "AnyPC", "NovaDeskAgent" })
                {
                    foreach (Process proc in Process.GetProcessesByName(procName))
                    {
                        if (proc.Id == myPid) continue;
                        try
                        {
                            proc.Kill();
                            proc.WaitForExit(1200);
                            actions.Add("Proceso antiguo cerrado (" + procName + " #" + proc.Id + ")");
                        }
                        catch { }
                    }
                }

                string binCf = Path.Combine(Program.BinDir, "cloudflared.exe");
                foreach (Process cf in Process.GetProcessesByName("cloudflared"))
                {
                    try
                    {
                        string pPath = "";
                        try { pPath = cf.MainModule != null ? cf.MainModule.FileName : ""; } catch { }
                        if (string.Equals(pPath, binCf, StringComparison.OrdinalIgnoreCase))
                        {
                            cf.Kill();
                            cf.WaitForExit(1000);
                            actions.Add("Túnel anterior detenido");
                        }
                    }
                    catch { }
                }

                string legacyInstallDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "AnyPC");
                if (Directory.Exists(legacyInstallDir))
                {
                    try
                    {
                        Directory.Delete(legacyInstallDir, true);
                        actions.Add("Carpeta heredada Programs\\AnyPC eliminada");
                    }
                    catch { }
                }

                try
                {
                    using (RegistryKey key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run", true))
                    {
                        if (key != null && key.GetValue("AnyPC") != null)
                        {
                            key.DeleteValue("AnyPC", false);
                            actions.Add("Registro antiguo HKCU\\Run\\AnyPC limpiado");
                        }
                    }
                }
                catch { }

                if (removeCurrentShortcuts)
                {
                    try
                    {
                        if (File.Exists(StartupShortcutPath))
                        {
                            File.Delete(StartupShortcutPath);
                            actions.Add("Inicio en 2do plano desactivado");
                        }
                    }
                    catch { }

                    string desktopDir = ResolveDesktopDirectory();
                    if (!string.IsNullOrEmpty(desktopDir))
                    {
                        string dLnk = Path.Combine(desktopDir, "AnyPC Enterprise.lnk");
                        try { if (File.Exists(dLnk)) { File.Delete(dLnk); actions.Add("Acceso de Escritorio eliminado"); } } catch { }
                    }

                    string startMenuDir = Environment.GetFolderPath(Environment.SpecialFolder.Programs);
                    if (!string.IsNullOrEmpty(startMenuDir))
                    {
                        string sLnk = Path.Combine(startMenuDir, "AnyPC Enterprise.lnk");
                        try { if (File.Exists(sLnk)) { File.Delete(sLnk); actions.Add("Acceso de Menú Inicio eliminado"); } } catch { }
                    }
                }

                if (purgeConfig)
                {
                    try
                    {
                        if (File.Exists(UserConfigPath)) { File.Delete(UserConfigPath); actions.Add("Configuración de usuario eliminada"); }
                    }
                    catch { }
                    try
                    {
                        if (File.Exists(MachineConfigPath)) { File.Delete(MachineConfigPath); actions.Add("Configuración global eliminada"); }
                    }
                    catch { }
                }
                else
                {
                    actions.Add("ID (" + deviceId + ") y clave maestra conservados");
                }

                summary = string.Join(" • ", actions.ToArray());
                LogDiagnostic("Cleanup", summary);
                return true;
            }
            catch (Exception ex)
            {
                summary = "Error al limpiar: " + ex.Message;
                LogDiagnostic("Cleanup", summary);
                return false;
            }
        }

        static bool TryTriggerServiceUninstall(bool purgeConfig)
        {
            string svcExe = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
                "AnyPC", "AnyPCService.exe"
            );
            if (!File.Exists(svcExe)) return false;
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo
                {
                    FileName = svcExe,
                    Arguments = purgeConfig ? "--uninstall --purge-config" : "--uninstall",
                    Verb = "runas",
                    UseShellExecute = true
                };
                Process.Start(psi);
                return true;
            }
            catch { return false; }
        }

        public static bool IsAutostartEnabled()
        {
            try
            {
                if (File.Exists(StartupShortcutPath)) return true;
                using (RegistryKey key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run", false))
                {
                    return key != null && key.GetValue("AnyPC") != null;
                }
            }
            catch { return false; }
        }

        public static void SetAutostart(bool enable, string exePath)
        {
            string err;
            TrySetAutostart(enable, exePath, out err);
        }

        static bool TrySetAutostart(bool enable, string exePath, out string errorDetail)
        {
            errorDetail = "";
            try
            {
                string targetExe = !string.IsNullOrEmpty(exePath) ? exePath : Assembly.GetExecutingAssembly().Location;
                string workDir = Path.GetDirectoryName(targetExe);
                if (enable)
                {
                    string startupDir = Path.GetDirectoryName(StartupShortcutPath);
                    if (!string.IsNullOrEmpty(startupDir)) Directory.CreateDirectory(startupDir);
                    CreateShortcut(StartupShortcutPath, targetExe, workDir, "--silent");
                    if (!File.Exists(StartupShortcutPath))
                    {
                        errorDetail = "No se pudo crear el acceso directo de inicio automático en Startup.";
                        LogDiagnostic("Installer", errorDetail);
                        return false;
                    }
                    return true;
                }
                else
                {
                    if (File.Exists(StartupShortcutPath)) File.Delete(StartupShortcutPath);
                    try
                    {
                        using (RegistryKey key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run", true))
                        {
                            if (key != null) key.DeleteValue("AnyPC", false);
                        }
                    }
                    catch { }
                    return true;
                }
            }
            catch (Exception ex)
            {
                errorDetail = ex.Message;
                LogDiagnostic("Installer", "TrySetAutostart failed: " + ex.Message);
                return false;
            }
        }

        static string ResolveDesktopDirectory()
        {
            string primary = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
            if (!string.IsNullOrEmpty(primary) && Directory.Exists(primary)) return primary;
            string oneDriveDesktop = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "OneDrive", "Desktop");
            if (Directory.Exists(oneDriveDesktop)) return oneDriveDesktop;
            return primary;
        }

        static bool InstallShortcutsAndApp(out string installedExeOut, out string errorDetail)
        {
            installedExeOut = "";
            errorDetail = "";
            try
            {
                string targetExe = Assembly.GetExecutingAssembly().Location;
                if (string.IsNullOrEmpty(targetExe) || !File.Exists(targetExe))
                {
                    errorDetail = "No se encontró el ejecutable actual de AnyPC.";
                    return false;
                }

                string cleanMsg;
                CleanupPreviousVersions(false, false, out cleanMsg);
                installedExeOut = targetExe;
                string workDir = Path.GetDirectoryName(targetExe);

                string desktopDir = ResolveDesktopDirectory();
                if (!string.IsNullOrEmpty(desktopDir) && Directory.Exists(desktopDir))
                    CreateShortcut(Path.Combine(desktopDir, "AnyPC Enterprise.lnk"), targetExe, workDir);

                string startMenuDir = Environment.GetFolderPath(Environment.SpecialFolder.Programs);
                if (!string.IsNullOrEmpty(startMenuDir))
                {
                    Directory.CreateDirectory(startMenuDir);
                    CreateShortcut(Path.Combine(startMenuDir, "AnyPC Enterprise.lnk"), targetExe, workDir);
                }

                string autoErr;
                if (!TrySetAutostart(true, targetExe, out autoErr) || !IsAutostartEnabled())
                {
                    errorDetail = "Se crearon los accesos pero falló el inicio en 2do plano: " + (string.IsNullOrEmpty(autoErr) ? "permiso denegado." : autoErr);
                    return false;
                }

                LogDiagnostic("Installer", "Accesos directos e inicio en 2do plano configurados para " + targetExe);
                return true;
            }
            catch (Exception ex)
            {
                errorDetail = ex.Message;
                LogDiagnostic("Installer", "InstallShortcutsAndApp failed: " + ex.Message);
                return false;
            }
        }

        [ComImport]
        [Guid("00021401-0000-0000-C000-000000000046")]
        class ShellLink { }

        [ComImport]
        [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        [Guid("000214F9-0000-0000-C000-000000000046")]
        interface IShellLinkW
        {
            void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszFile, int cchMaxPath, IntPtr pfd, int fFlags);
            void GetIDList(out IntPtr ppidl);
            void SetIDList(IntPtr pidl);
            void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszName, int cchMaxName);
            void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string pszName);
            void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszDir, int cchMaxPath);
            void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string pszDir);
            void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszArgs, int cchMaxPath);
            void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string pszArgs);
            void GetHotkey(out short pwHotkey);
            void SetHotkey(short wHotkey);
            void GetShowCmd(out int piShowCmd);
            void SetShowCmd(int iShowCmd);
            void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszIconPath, int cchIconPath, out int piIcon);
            void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string pszIconPath, int iIcon);
            void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string pszPathRel, int dwReserved);
            void Resolve(IntPtr hwnd, int fFlags);
            void SetPath([MarshalAs(UnmanagedType.LPWStr)] string pszFile);
        }

        [ComImport]
        [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        [Guid("0000010b-0000-0000-C000-000000000046")]
        interface IPersistFile
        {
            void GetClassID(out Guid pClassID);
            [PreserveSig] int IsDirty();
            void Load([MarshalAs(UnmanagedType.LPWStr)] string pszFileName, uint dwMode);
            void Save([MarshalAs(UnmanagedType.LPWStr)] string pszFileName, [MarshalAs(UnmanagedType.Bool)] bool fRemember);
            void SaveCompleted([MarshalAs(UnmanagedType.LPWStr)] string pszFileName);
            void GetCurFile([MarshalAs(UnmanagedType.LPWStr)] out string ppszFileName);
        }

        static void CreateShortcut(string lnkPath, string targetExe, string workDir, string arguments = "")
        {
            Thread staThread = new Thread(() =>
            {
                try
                {
                    IShellLinkW link = (IShellLinkW)new ShellLink();
                    link.SetPath(targetExe);
                    link.SetWorkingDirectory(workDir);
                    if (!string.IsNullOrEmpty(arguments))
                        link.SetArguments(arguments);
                    link.SetDescription("AnyPC Enterprise Remote Desktop");
                    link.SetIconLocation(targetExe, 0);
                    IPersistFile file = (IPersistFile)link;
                    file.Save(lnkPath, false);
                }
                catch { }
            });
            staThread.SetApartmentState(ApartmentState.STA);
            staThread.Start();
            staThread.Join(3000);
        }
    }
}

