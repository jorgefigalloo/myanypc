using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.ServiceProcess;
using System.Text;
using System.Threading;
using Microsoft.Win32;

[assembly: AssemblyTitle("AnyPC Enterprise Windows Service")]
[assembly: AssemblyDescription("AnyPC Enterprise Pre-Login & Lock-Screen Service")]
[assembly: AssemblyCompany("AnyPC Enterprise")]
[assembly: AssemblyProduct("AnyPC Enterprise")]
[assembly: AssemblyCopyright("Copyright © 2026 AnyPC Enterprise")]
[assembly: AssemblyVersion("3.6.0.0")]
[assembly: AssemblyFileVersion("3.6.0.0")]
[assembly: AssemblyInformationalVersion("3.6.0 Enterprise")]

namespace AnyPCServiceApp
{
    public class AnyPCService : ServiceBase
    {
        public const string ServiceNameConst = "AnyPCService";
        public const string AppVersion = "3.6.0";
        static readonly string InstallDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "AnyPC");
        static readonly string ProgramDataDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "AnyPC");
        static readonly string StopEventName = @"Global\AnyPCServiceStopEvent";

        volatile bool stopping = false;
        Thread supervisorThread;
        Process workerProcess;
        uint currentSessionId = uint.MaxValue;
        EventWaitHandle stopEvent;

        [DllImport("kernel32.dll")] static extern uint WTSGetActiveConsoleSessionId();
        [DllImport("advapi32.dll", SetLastError = true)] static extern bool OpenProcessToken(IntPtr ProcessHandle, uint DesiredAccess, out IntPtr TokenHandle);
        [DllImport("advapi32.dll", SetLastError = true)] static extern bool DuplicateTokenEx(IntPtr hExistingToken, uint dwDesiredAccess, IntPtr lpTokenAttributes, int ImpersonationLevel, int TokenType, out IntPtr phNewToken);
        [DllImport("advapi32.dll", SetLastError = true)] static extern bool SetTokenInformation(IntPtr TokenHandle, int TokenInformationClass, ref uint TokenInformation, int TokenInformationLength);
        [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        static extern bool CreateProcessAsUser(
            IntPtr hToken, string lpApplicationName, string lpCommandLine,
            IntPtr lpProcessAttributes, IntPtr lpThreadAttributes, bool bInheritHandles,
            uint dwCreationFlags, IntPtr lpEnvironment, string lpCurrentDirectory,
            ref STARTUPINFO lpStartupInfo, out PROCESS_INFORMATION lpProcessInformation);
        [DllImport("kernel32.dll", SetLastError = true)] static extern bool CloseHandle(IntPtr hObject);

        const uint TOKEN_ALL_ACCESS = 0xF01FF;
        const int TokenSessionIdClass = 12;
        const int SecurityIdentification = 1;
        const int TokenPrimary = 1;
        const uint CREATE_NO_WINDOW = 0x08000000;
        const uint CREATE_UNICODE_ENVIRONMENT = 0x00000400;

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        struct STARTUPINFO
        {
            public int cb;
            public string lpReserved;
            public string lpDesktop;
            public string lpTitle;
            public int dwX, dwY, dwXSize, dwYSize;
            public int dwXCountChars, dwYCountChars;
            public int dwFillAttribute;
            public int dwFlags;
            public short wShowWindow;
            public short cbReserved2;
            public IntPtr lpReserved2;
            public IntPtr hStdInput, hStdOutput, hStdError;
        }

        [StructLayout(LayoutKind.Sequential)]
        struct PROCESS_INFORMATION
        {
            public IntPtr hProcess;
            public IntPtr hThread;
            public int dwProcessId;
            public int dwThreadId;
        }

        public AnyPCService()
        {
            ServiceName = ServiceNameConst;
            CanStop = true;
            CanShutdown = true;
            CanHandleSessionChangeEvent = true;
        }

        static int Main(string[] args)
        {
            if (args != null && args.Length > 0)
            {
                string cmd = args[0].ToLowerInvariant();
                if (cmd == "--status")
                {
                    PrintStatusJson();
                    return 0;
                }
                if (cmd == "--install")
                {
                    return RunInstall(args);
                }
                if (cmd == "--uninstall")
                {
                    bool purge = args.Any(a => string.Equals(a, "--purge-config", StringComparison.OrdinalIgnoreCase));
                    return RunUninstall(purge, args);
                }
            }

            ServiceBase.Run(new AnyPCService());
            return 0;
        }

        static void PrintStatusJson()
        {
            bool installed = QueryScExists(false);
            bool running = QueryScExists(true);
            bool exeExists = File.Exists(Path.Combine(InstallDir, "AnyPCService.exe"));
            bool cfgExists = File.Exists(Path.Combine(ProgramDataDir, "config.json"));
            Console.WriteLine(string.Format(
                "{{\"version\":\"{0}\",\"installed\":{1},\"running\":{2},\"serviceExeExists\":{3},\"programDataConfigExists\":{4}}}",
                AppVersion,
                installed ? "true" : "false",
                running ? "true" : "false",
                exeExists ? "true" : "false",
                cfgExists ? "true" : "false"
            ));
        }

        protected override void OnStart(string[] args)
        {
            stopping = false;
            try { Directory.CreateDirectory(ProgramDataDir); } catch { }
            try
            {
                bool created;
                stopEvent = new EventWaitHandle(false, EventResetMode.ManualReset, StopEventName, out created);
                stopEvent.Reset();
            }
            catch { }

            supervisorThread = new Thread(SupervisorLoop) { IsBackground = true };
            supervisorThread.Start();
        }

        protected override void OnStop()
        {
            stopping = true;
            StopWorkerAndTunnel();
        }

        protected override void OnShutdown()
        {
            stopping = true;
            StopWorkerAndTunnel();
        }

        protected override void OnSessionChange(SessionChangeDescription changeDescription)
        {
            base.OnSessionChange(changeDescription);
            if (changeDescription.Reason == SessionChangeReason.ConsoleConnect ||
                changeDescription.Reason == SessionChangeReason.SessionLogon ||
                changeDescription.Reason == SessionChangeReason.SessionUnlock ||
                changeDescription.Reason == SessionChangeReason.SessionLock)
            {
                currentSessionId = uint.MaxValue; // Force check/re-sync on console session change
            }
        }

        void SupervisorLoop()
        {
            while (!stopping)
            {
                try
                {
                    uint activeSess = WTSGetActiveConsoleSessionId();
                    bool workerExited = workerProcess == null || workerProcess.HasExited;
                    if (activeSess != 0xFFFFFFFF && (workerExited || activeSess != currentSessionId))
                    {
                        StopWorkerAndTunnel();
                        if (stopEvent != null) stopEvent.Reset();
                        if (!stopping)
                        {
                            workerProcess = LaunchWorkerInSession(activeSess);
                            if (workerProcess != null) currentSessionId = activeSess;
                        }
                    }
                }
                catch (Exception ex)
                {
                    LogSvc("SupervisorLoop error: " + ex.Message);
                }
                Thread.Sleep(1500);
            }
        }

        void StopWorkerAndTunnel()
        {
            try { if (stopEvent != null) stopEvent.Set(); } catch { }
            if (workerProcess != null)
            {
                try
                {
                    if (!workerProcess.HasExited)
                    {
                        workerProcess.WaitForExit(2000);
                        if (!workerProcess.HasExited) workerProcess.Kill();
                    }
                }
                catch { }
                try { workerProcess.Dispose(); } catch { }
                workerProcess = null;
            }
            KillNamedProcesses(new[] { "AnyPCDesktopWorker" });
            KillBinCloudflared();
        }

        Process LaunchWorkerInSession(uint sessionId)
        {
            string workerExe = Path.Combine(InstallDir, "AnyPCDesktopWorker.exe");
            if (!File.Exists(workerExe))
            {
                workerExe = Path.Combine(Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location), "AnyPCDesktopWorker.exe");
            }
            if (!File.Exists(workerExe))
            {
                LogSvc("No se encontró AnyPCDesktopWorker.exe en " + workerExe);
                return null;
            }

            IntPtr hProcToken = IntPtr.Zero;
            IntPtr hDupToken = IntPtr.Zero;
            PROCESS_INFORMATION pi = new PROCESS_INFORMATION();

            try
            {
                if (!OpenProcessToken(Process.GetCurrentProcess().Handle, TOKEN_ALL_ACCESS, out hProcToken))
                {
                    LogSvc("OpenProcessToken failed: " + Marshal.GetLastWin32Error());
                    return null;
                }

                if (!DuplicateTokenEx(hProcToken, TOKEN_ALL_ACCESS, IntPtr.Zero, SecurityIdentification, TokenPrimary, out hDupToken))
                {
                    LogSvc("DuplicateTokenEx failed: " + Marshal.GetLastWin32Error());
                    return null;
                }

                uint sid = sessionId;
                if (!SetTokenInformation(hDupToken, TokenSessionIdClass, ref sid, sizeof(uint)))
                {
                    LogSvc("SetTokenInformation(TokenSessionId) failed: " + Marshal.GetLastWin32Error());
                    return null;
                }

                STARTUPINFO si = new STARTUPINFO();
                si.cb = Marshal.SizeOf(typeof(STARTUPINFO));
                si.lpDesktop = @"winsta0\default";

                string cmdLine = "\"" + workerExe + "\" --service-worker";
                bool ok = CreateProcessAsUser(
                    hDupToken,
                    workerExe,
                    cmdLine,
                    IntPtr.Zero,
                    IntPtr.Zero,
                    false,
                    CREATE_NO_WINDOW | CREATE_UNICODE_ENVIRONMENT,
                    IntPtr.Zero,
                    Path.GetDirectoryName(workerExe),
                    ref si,
                    out pi
                );

                if (!ok)
                {
                    LogSvc("CreateProcessAsUser failed (" + Marshal.GetLastWin32Error() + ") session=" + sessionId);
                    return null;
                }

                LogSvc("Worker iniciado en sesión=" + sessionId + " PID=" + pi.dwProcessId);
                return Process.GetProcessById(pi.dwProcessId);
            }
            catch (Exception ex)
            {
                LogSvc("LaunchWorkerInSession error: " + ex.Message);
                return null;
            }
            finally
            {
                if (pi.hThread != IntPtr.Zero) CloseHandle(pi.hThread);
                if (pi.hProcess != IntPtr.Zero) CloseHandle(pi.hProcess);
                if (hDupToken != IntPtr.Zero) CloseHandle(hDupToken);
                if (hProcToken != IntPtr.Zero) CloseHandle(hProcToken);
            }
        }

        static bool IsAdministrator()
        {
            try
            {
                WindowsIdentity id = WindowsIdentity.GetCurrent();
                WindowsPrincipal p = new WindowsPrincipal(id);
                return p.IsInRole(WindowsBuiltInRole.Administrator);
            }
            catch { return false; }
        }

        static bool EnsureElevated(string[] args)
        {
            if (IsAdministrator()) return true;
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo
                {
                    FileName = Assembly.GetExecutingAssembly().Location,
                    Arguments = args != null ? string.Join(" ", args) : "",
                    Verb = "runas",
                    UseShellExecute = true
                };
                Process p = Process.Start(psi);
                if (p != null) p.WaitForExit();
                return false;
            }
            catch
            {
                Console.WriteLine("[ERROR] Se requieren permisos de Administrador.");
                return false;
            }
        }

        static int RunInstall(string[] args)
        {
            if (!EnsureElevated(args)) return IsAdministrator() ? 0 : 5;

            Console.WriteLine("========================================================");
            Console.WriteLine("  Instalando AnyPC Enterprise Service v" + AppVersion);
            Console.WriteLine("========================================================");

            // 1. Detener y eliminar cualquier servicio/proceso anterior
            RunSc("stop " + ServiceNameConst);
            Thread.Sleep(800);
            RunSc("delete " + ServiceNameConst);
            KillNamedProcesses(new[] { "AnyPCDesktopWorker", "AnyPC", "NovaDeskAgent" });
            KillBinCloudflared();

            // 2. Limpiar instalaciones legadas en perfil de usuario actual
            try
            {
                string legacyPrograms = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "AnyPC");
                if (Directory.Exists(legacyPrograms)) Directory.Delete(legacyPrograms, true);
                using (RegistryKey rk = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run", true))
                {
                    if (rk != null) rk.DeleteValue("AnyPC", false);
                }
            }
            catch { }

            // 3. Preparar C:\ProgramData\AnyPC con ACL para Users y migrar config.json preservando ID y clave
            Directory.CreateDirectory(ProgramDataDir);
            GrantUsersModifyAcl(ProgramDataDir);
            string machineCfg = Path.Combine(ProgramDataDir, "config.json");
            string userCfg = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "AnyPC", "config.json");
            if (!File.Exists(machineCfg) && File.Exists(userCfg))
            {
                try
                {
                    File.Copy(userCfg, machineCfg, true);
                    Console.WriteLine("[AnyPC] Configuración migrada a ProgramData conservando ID y clave.");
                }
                catch { }
            }

            // 4. Copiar binarios a C:\Program Files\AnyPC
            Directory.CreateDirectory(InstallDir);
            string srcDir = Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location);
            foreach (string file in new[] { "AnyPCService.exe", "AnyPCDesktopWorker.exe", "AnyPC.exe" })
            {
                string src = Path.Combine(srcDir, file);
                if (File.Exists(src))
                {
                    File.Copy(src, Path.Combine(InstallDir, file), true);
                }
            }

            // 5. Permitir generación de Ctrl+Alt+Supr (SAS) desde servicio SYSTEM
            try
            {
                using (RegistryKey sysKey = Registry.LocalMachine.CreateSubKey(@"SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System"))
                {
                    if (sysKey != null) sysKey.SetValue("SoftwareSASGeneration", 1, RegistryValueKind.DWord);
                }
            }
            catch { }

            // 6. Registrar e iniciar el Servicio Windows
            string svcTarget = Path.Combine(InstallDir, "AnyPCService.exe");
            int createRc = RunSc(string.Format("create {0} binPath= \"\\\"{1}\\\"\" start= auto DisplayName= \"AnyPC Enterprise Remote Desktop Service\"", ServiceNameConst, svcTarget));
            if (createRc != 0)
            {
                Console.WriteLine("[ERROR] sc create falló con código " + createRc);
                return createRc;
            }
            RunSc("description " + ServiceNameConst + " \"Servicio de escritorio remoto AnyPC Enterprise (Pre-Login y Pantalla de Bloqueo)\"");
            RunSc("failure " + ServiceNameConst + " reset= 60 actions= restart/3000/restart/3000/restart/5000");

            int startRc = RunSc("start " + ServiceNameConst);
            if (startRc != 0)
            {
                Console.WriteLine("[AVISO] El servicio se registró pero devolvió código al iniciar: " + startRc);
            }

            // 7. Entrada oficial en Programas y Características (Desinstalación) + Accesos directos públicos
            string installedUiExe = Path.Combine(InstallDir, "AnyPC.exe");
            if (File.Exists(installedUiExe))
            {
                try
                {
                    string pubDesk = Environment.GetFolderPath(Environment.SpecialFolder.CommonDesktopDirectory);
                    if (!string.IsNullOrEmpty(pubDesk) && Directory.Exists(pubDesk))
                        CreatePublicShortcut(Path.Combine(pubDesk, "AnyPC Enterprise.lnk"), installedUiExe, InstallDir);
                    string pubProg = Environment.GetFolderPath(Environment.SpecialFolder.CommonPrograms);
                    if (!string.IsNullOrEmpty(pubProg))
                    {
                        Directory.CreateDirectory(pubProg);
                        CreatePublicShortcut(Path.Combine(pubProg, "AnyPC Enterprise.lnk"), installedUiExe, InstallDir);
                    }
                }
                catch { }
            }
            try
            {
                using (RegistryKey uninst = Registry.LocalMachine.CreateSubKey(@"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\AnyPCEnterprise"))
                {
                    if (uninst != null)
                    {
                        uninst.SetValue("DisplayName", "AnyPC Enterprise Remote Desktop");
                        uninst.SetValue("DisplayVersion", AppVersion);
                        uninst.SetValue("Publisher", "AnyPC Enterprise");
                        uninst.SetValue("InstallLocation", InstallDir);
                        uninst.SetValue("UninstallString", "\"" + svcTarget + "\" --uninstall");
                        uninst.SetValue("NoModify", 1, RegistryValueKind.DWord);
                        uninst.SetValue("NoRepair", 1, RegistryValueKind.DWord);
                    }
                }
            }
            catch { }

            Console.WriteLine("[EXITO] Servicio AnyPC Enterprise instalado e iniciado en segundo plano.");
            return 0;
        }

        [ComImport, Guid("00021401-0000-0000-C000-000000000046")]
        class ShellLinkCom { }

        [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("000214F9-0000-0000-C000-000000000046")]
        interface IShellLinkWCom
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

        [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("0000010b-0000-0000-C000-000000000046")]
        interface IPersistFileCom
        {
            void GetClassID(out Guid pClassID);
            [PreserveSig] int IsDirty();
            void Load([MarshalAs(UnmanagedType.LPWStr)] string pszFileName, uint dwMode);
            void Save([MarshalAs(UnmanagedType.LPWStr)] string pszFileName, [MarshalAs(UnmanagedType.Bool)] bool fRemember);
            void SaveCompleted([MarshalAs(UnmanagedType.LPWStr)] string pszFileName);
            void GetCurFile([MarshalAs(UnmanagedType.LPWStr)] out string ppszFileName);
        }

        static void CreatePublicShortcut(string lnkPath, string targetExe, string workDir)
        {
            Thread t = new Thread(() =>
            {
                try
                {
                    IShellLinkWCom link = (IShellLinkWCom)new ShellLinkCom();
                    link.SetPath(targetExe);
                    link.SetWorkingDirectory(workDir);
                    link.SetDescription("AnyPC Enterprise Remote Desktop");
                    link.SetIconLocation(targetExe, 0);
                    ((IPersistFileCom)link).Save(lnkPath, false);
                }
                catch { }
            });
            t.SetApartmentState(ApartmentState.STA);
            t.Start();
            t.Join(3000);
        }

        static int RunUninstall(bool purgeConfig, string[] args)
        {
            if (!EnsureElevated(args)) return IsAdministrator() ? 0 : 5;

            Console.WriteLine("[AnyPC] Deteniendo servicio y limpiando todas las versiones...");
            try
            {
                using (EventWaitHandle ewh = EventWaitHandle.OpenExisting(StopEventName)) { ewh.Set(); }
            }
            catch { }

            RunSc("stop " + ServiceNameConst);
            Thread.Sleep(1000);
            RunSc("delete " + ServiceNameConst);
            KillNamedProcesses(new[] { "AnyPCDesktopWorker", "AnyPC", "NovaDeskAgent" });
            KillBinCloudflared();

            try { if (Directory.Exists(InstallDir)) Directory.Delete(InstallDir, true); } catch { }
            try
            {
                string legacyPrograms = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "AnyPC");
                if (Directory.Exists(legacyPrograms)) Directory.Delete(legacyPrograms, true);
            }
            catch { }

            try
            {
                using (RegistryKey rk = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run", true))
                {
                    if (rk != null) rk.DeleteValue("AnyPC", false);
                }
                Registry.LocalMachine.DeleteSubKeyTree(@"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\AnyPCEnterprise", false);
            }
            catch { }

            try
            {
                string startupLnk = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Startup), "AnyPC Enterprise.lnk");
                if (File.Exists(startupLnk)) File.Delete(startupLnk);
                string deskLnk = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "AnyPC Enterprise.lnk");
                if (File.Exists(deskLnk)) File.Delete(deskLnk);
                string progLnk = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "AnyPC Enterprise.lnk");
                if (File.Exists(progLnk)) File.Delete(progLnk);
                string pubDeskLnk = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonDesktopDirectory), "AnyPC Enterprise.lnk");
                if (File.Exists(pubDeskLnk)) File.Delete(pubDeskLnk);
                string pubProgLnk = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonPrograms), "AnyPC Enterprise.lnk");
                if (File.Exists(pubProgLnk)) File.Delete(pubProgLnk);
            }
            catch { }

            if (purgeConfig)
            {
                try
                {
                    string mCfg = Path.Combine(ProgramDataDir, "config.json");
                    if (File.Exists(mCfg)) File.Delete(mCfg);
                    string uCfg = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "AnyPC", "config.json");
                    if (File.Exists(uCfg)) File.Delete(uCfg);
                }
                catch { }
                Console.WriteLine("[AnyPC] Desinstalación completa realizada (incluyendo ID y contraseña).");
            }
            else
            {
                Console.WriteLine("[AnyPC] Desinstalado limpiamente conservando tu ID y contraseña en config.json.");
            }
            return 0;
        }

        static void GrantUsersModifyAcl(string folder)
        {
            try
            {
                DirectoryInfo di = new DirectoryInfo(folder);
                DirectorySecurity ds = di.GetAccessControl();
                SecurityIdentifier usersSid = new SecurityIdentifier(WellKnownSidType.BuiltinUsersSid, null);
                ds.AddAccessRule(new FileSystemAccessRule(
                    usersSid,
                    FileSystemRights.Modify,
                    InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit,
                    PropagationFlags.None,
                    AccessControlType.Allow
                ));
                di.SetAccessControl(ds);
            }
            catch { }
        }

        static int RunSc(string arguments)
        {
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo("sc.exe", arguments)
                {
                    CreateNoWindow = true,
                    UseShellExecute = false,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true
                };
                using (Process p = Process.Start(psi))
                {
                    p.WaitForExit(10000);
                    return p.ExitCode;
                }
            }
            catch { return -1; }
        }

        static bool QueryScExists(bool mustBeRunning)
        {
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo("sc.exe", "query " + ServiceNameConst)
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
                    if (p.ExitCode != 0) return false;
                    return !mustBeRunning || outTxt.IndexOf("RUNNING", StringComparison.OrdinalIgnoreCase) >= 0;
                }
            }
            catch { return false; }
        }

        static void KillNamedProcesses(string[] names)
        {
            int myPid = Process.GetCurrentProcess().Id;
            foreach (string n in names)
            {
                foreach (Process p in Process.GetProcessesByName(n))
                {
                    if (p.Id == myPid) continue;
                    try { p.Kill(); p.WaitForExit(1500); } catch { }
                }
            }
        }

        static void KillBinCloudflared()
        {
            string cf1 = Path.Combine(ProgramDataDir, "bin", "cloudflared.exe");
            string cf2 = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "AnyPC", "bin", "cloudflared.exe");
            foreach (Process p in Process.GetProcessesByName("cloudflared"))
            {
                try
                {
                    string mPath = p.MainModule != null ? p.MainModule.FileName : "";
                    if (string.Equals(mPath, cf1, StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(mPath, cf2, StringComparison.OrdinalIgnoreCase))
                    {
                        p.Kill();
                        p.WaitForExit(1000);
                    }
                }
                catch { }
            }
        }

        static void LogSvc(string msg)
        {
            try
            {
                Directory.CreateDirectory(ProgramDataDir);
                File.AppendAllText(
                    Path.Combine(ProgramDataDir, "service.log"),
                    DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " " + msg + Environment.NewLine,
                    Encoding.UTF8
                );
            }
            catch { }
        }
    }
}
