using System;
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
        public static bool IsAutostartEnabled()
        {
            try
            {
                using (RegistryKey key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run", false))
                {
                    return key != null && key.GetValue("AnyPC") != null;
                }
            }
            catch { return false; }
        }

        static string EnsureInstalledBinary(out string errorDetail)
        {
            errorDetail = "";
            string currentExe = Assembly.GetExecutingAssembly().Location;
            try
            {
                string installDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "AnyPC");
                Directory.CreateDirectory(installDir);
                string installedExe = Path.Combine(installDir, "AnyPC.exe");
                if (!string.Equals(currentExe, installedExe, StringComparison.OrdinalIgnoreCase))
                {
                    try
                    {
                        File.Copy(currentExe, installedExe, true);
                    }
                    catch (IOException)
                    {
                        // Windows allows renaming a running executable before replacing it
                        string oldExe = installedExe + ".old";
                        try { if (File.Exists(oldExe)) File.Delete(oldExe); } catch { }
                        if (File.Exists(installedExe)) File.Move(installedExe, oldExe);
                        File.Copy(currentExe, installedExe, true);
                    }
                }
                return installedExe;
            }
            catch (Exception ex)
            {
                errorDetail = ex.Message;
                LogDiagnostic("Installer", "EnsureInstalledBinary failed: " + ex.Message);
                return "";
            }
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
                using (RegistryKey key = Registry.CurrentUser.CreateSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run"))
                {
                    if (key == null)
                    {
                        errorDetail = "No se pudo abrir la clave de inicio de Windows en HKCU.";
                        return false;
                    }
                    if (enable)
                    {
                        string copyErr;
                        string targetExe = EnsureInstalledBinary(out copyErr);
                        if (string.IsNullOrEmpty(targetExe))
                            targetExe = !string.IsNullOrEmpty(exePath) ? exePath : Assembly.GetExecutingAssembly().Location;
                        key.SetValue("AnyPC", "\"" + targetExe + "\" --silent");
                    }
                    else
                    {
                        key.DeleteValue("AnyPC", false);
                    }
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
                string copyErr;
                string installedExe = EnsureInstalledBinary(out copyErr);
                if (string.IsNullOrEmpty(installedExe) || !File.Exists(installedExe))
                {
                    errorDetail = "No se pudo copiar AnyPC.exe a Programas locales: " + (string.IsNullOrEmpty(copyErr) ? "acceso denegado o bloqueado por antivirus." : copyErr);
                    return false;
                }

                installedExeOut = installedExe;
                string installDir = Path.GetDirectoryName(installedExe);

                string desktopDir = ResolveDesktopDirectory();
                if (!string.IsNullOrEmpty(desktopDir) && Directory.Exists(desktopDir))
                    CreateShortcut(Path.Combine(desktopDir, "AnyPC Enterprise.lnk"), installedExe, installDir);

                string startMenuDir = Environment.GetFolderPath(Environment.SpecialFolder.Programs);
                if (!string.IsNullOrEmpty(startMenuDir))
                {
                    Directory.CreateDirectory(startMenuDir);
                    CreateShortcut(Path.Combine(startMenuDir, "AnyPC Enterprise.lnk"), installedExe, installDir);
                }

                string regErr;
                if (!TrySetAutostart(true, installedExe, out regErr) || !IsAutostartEnabled())
                {
                    errorDetail = "Se copió AnyPC.exe pero falló el registro en 2do plano: " + (string.IsNullOrEmpty(regErr) ? "clave bloqueada." : regErr);
                    return false;
                }

                LogDiagnostic("Installer", "Instalación completada en " + installedExe);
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

        static void CreateShortcut(string lnkPath, string targetExe, string workDir)
        {
            Thread staThread = new Thread(() =>
            {
                try
                {
                    IShellLinkW link = (IShellLinkW)new ShellLink();
                    link.SetPath(targetExe);
                    link.SetWorkingDirectory(workDir);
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

