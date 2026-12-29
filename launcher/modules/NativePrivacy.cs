using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

namespace AnyPCApp
{
    static partial class NativeServer
    {
        // Official Windows 10 2004+ / Windows 11 API: blacks out physical screen while remaining
        // 100% invisible to GDI BitBlt remote capture (RustDesk-style Privacy Mode).
        const uint WDA_EXCLUDEFROMCAPTURE = 0x00000011;

        [DllImport("user32.dll", SetLastError = true)]
        static extern bool SetWindowDisplayAffinity(IntPtr hWnd, uint dwAffinity);

        static readonly object privacyLock = new object();
        static Form privacyOverlayForm = null;
        static volatile bool isPrivacyBlackoutActive = false;

        class PrivacyBlackoutForm : Form
        {
            public bool AffinityApplied = false;
            public ManualResetEventSlim ReadyEvent = new ManualResetEventSlim(false);

            public PrivacyBlackoutForm()
            {
                FormBorderStyle = FormBorderStyle.None;
                ShowInTaskbar = false;
                TopMost = true;
                BackColor = Color.Black;
                StartPosition = FormStartPosition.Manual;
                Bounds = SystemInformation.VirtualScreen;

                var lbl = new Label
                {
                    Text = "🛡️ Modo Privacidad AnyPC Activo\nSesión remota protegida • Presiona Ctrl+Alt+Supr para salir de emergencia",
                    ForeColor = Color.FromArgb(42, 52, 68),
                    Font = new Font("Segoe UI", 12, FontStyle.Regular),
                    AutoSize = false,
                    Dock = DockStyle.Fill,
                    TextAlign = ContentAlignment.MiddleCenter
                };
                Controls.Add(lbl);
            }

            protected override CreateParams CreateParams
            {
                get
                {
                    CreateParams cp = base.CreateParams;
                    // WS_EX_TOOLWINDOW (0x80) | WS_EX_LAYERED (0x80000) | WS_EX_TRANSPARENT (0x20, click-through!)
                    cp.ExStyle |= 0x00000080 | 0x00080000 | 0x00000020;
                    return cp;
                }
            }

            protected override void OnShown(EventArgs e)
            {
                base.OnShown(e);
                try
                {
                    AffinityApplied = SetWindowDisplayAffinity(this.Handle, WDA_EXCLUDEFROMCAPTURE);
                }
                catch
                {
                    AffinityApplied = false;
                }
                ReadyEvent.Set();
                if (!AffinityApplied)
                {
                    // Older Windows (< 10 2004): do NOT leave opaque overlay that would block remote GDI capture
                    BeginInvoke(new Action(() => Close()));
                }
            }
        }

        public static bool SetPhysicalPrivacyMode(bool enable, out string errorMsg)
        {
            errorMsg = null;
            lock (privacyLock)
            {
                if (!enable)
                {
                    isPrivacyBlackoutActive = false;
                    if (privacyOverlayForm != null)
                    {
                        var f = privacyOverlayForm;
                        privacyOverlayForm = null;
                        try
                        {
                            if (!f.IsDisposed && f.IsHandleCreated)
                                f.BeginInvoke(new Action(() => { try { f.Close(); } catch { } }));
                        }
                        catch { }
                    }
                    return true;
                }

                if (isPrivacyBlackoutActive && privacyOverlayForm != null && !privacyOverlayForm.IsDisposed)
                {
                    return true;
                }

                PrivacyBlackoutForm created = null;
                var initReady = new ManualResetEventSlim(false);
                Thread sta = new Thread(() =>
                {
                    try
                    {
                        created = new PrivacyBlackoutForm();
                        initReady.Set();
                        Application.Run(created);
                    }
                    catch
                    {
                        initReady.Set();
                    }
                    finally
                    {
                        lock (privacyLock)
                        {
                            if (privacyOverlayForm == created)
                            {
                                privacyOverlayForm = null;
                                isPrivacyBlackoutActive = false;
                            }
                        }
                    }
                });
                sta.SetApartmentState(ApartmentState.STA);
                sta.IsBackground = true;
                sta.Start();

                initReady.Wait(2000);
                if (created == null)
                {
                    errorMsg = "No se pudo iniciar el Modo Privacidad.";
                    return false;
                }

                created.ReadyEvent.Wait(2500);
                if (!created.AffinityApplied)
                {
                    errorMsg = "Modo Privacidad requiere Windows 10 (2004+) o Windows 11.";
                    return false;
                }

                privacyOverlayForm = created;
                isPrivacyBlackoutActive = true;
                return true;
            }
        }
    }
}
