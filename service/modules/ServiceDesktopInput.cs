using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

namespace AnyPCApp
{
    static partial class NativeServer
    {
        [DllImport("user32.dll", SetLastError = true)] static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);
        [DllImport("user32.dll", SetLastError = true)] static extern bool SetThreadDesktop(IntPtr hDesktop);
        [DllImport("user32.dll", SetLastError = true)] static extern bool CloseDesktop(IntPtr hDesktop);
        [DllImport("user32.dll")] static extern IntPtr GetThreadDesktop(uint dwThreadId);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool GetUserObjectInformation(IntPtr hObj, int nIndex, byte[] pvInfo, int nLength, out int lpnLengthNeeded);
        [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
        [DllImport("user32.dll")] static extern int GetSystemMetrics(int nIndex);
        [DllImport("user32.dll")] static extern bool SetCursorPosRaw(int X, int Y);
        [DllImport("user32.dll", EntryPoint = "SetCursorPos")] static extern bool NativeSetCursorPos(int X, int Y);
        [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);
        [DllImport("user32.dll")] static extern bool LockWorkStation();
        [DllImport("sas.dll")] static extern void SendSAS(bool asUser);

        const uint DESKTOP_ALL_ACCESS = 0x01FF;
        const int UOI_NAME = 2;
        const int SM_CXSCREEN = 0;
        const int SM_CYSCREEN = 1;

        const uint INPUT_MOUSE = 0;
        const uint INPUT_KEYBOARD = 1;
        const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
        const uint MOUSEEVENTF_LEFTUP = 0x0004;
        const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
        const uint MOUSEEVENTF_RIGHTUP = 0x0010;
        const uint MOUSEEVENTF_MIDDLEDOWN = 0x0020;
        const uint MOUSEEVENTF_MIDDLEUP = 0x0040;
        const uint MOUSEEVENTF_WHEEL = 0x0800;
        const uint KEYEVENTF_EXTENDEDKEY = 0x0001;
        const uint KEYEVENTF_KEYUP = 0x0002;
        const uint KEYEVENTF_UNICODE = 0x0004;

        [StructLayout(LayoutKind.Sequential)]
        struct MOUSEINPUT
        {
            public int dx;
            public int dy;
            public uint mouseData;
            public uint dwFlags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        struct KEYBDINPUT
        {
            public ushort wVk;
            public ushort wScan;
            public uint dwFlags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        struct HARDWAREINPUT
        {
            public uint uMsg;
            public ushort wParamL;
            public ushort wParamH;
        }

        [StructLayout(LayoutKind.Explicit)]
        struct INPUT_UNION
        {
            [FieldOffset(0)] public MOUSEINPUT mi;
            [FieldOffset(0)] public KEYBDINPUT ki;
            [FieldOffset(0)] public HARDWAREINPUT hi;
        }

        [StructLayout(LayoutKind.Sequential)]
        struct INPUT
        {
            public uint type;
            public INPUT_UNION U;
        }

        static string ReadDesktopName(IntPtr hDesk)
        {
            if (hDesk == IntPtr.Zero) return "";
            byte[] buf = new byte[256];
            int needed;
            if (GetUserObjectInformation(hDesk, UOI_NAME, buf, buf.Length, out needed) && needed >= 2)
                return Encoding.Unicode.GetString(buf, 0, Math.Min(buf.Length, needed)).TrimEnd('\0');
            return "";
        }

        static void EnsureInputDesktop()
        {
            IntPtr hInput = IntPtr.Zero;
            try
            {
                hInput = OpenInputDesktop(0, false, DESKTOP_ALL_ACCESS);
                if (hInput == IntPtr.Zero) return;

                string targetName = ReadDesktopName(hInput);
                IntPtr currentDesk = GetThreadDesktop(GetCurrentThreadId());
                string currentName = ReadDesktopName(currentDesk);
                if (!string.Equals(targetName, currentName, StringComparison.OrdinalIgnoreCase))
                {
                    SetThreadDesktop(hInput);
                }
            }
            catch { }
            finally
            {
                if (hInput != IntPtr.Zero) CloseDesktop(hInput);
            }
        }

        static partial void PrepareDesktopForClipboard()
        {
            EnsureInputDesktop();
        }

        static bool SetCursorPos(int X, int Y)
        {
            EnsureInputDesktop();
            return NativeSetCursorPos(X, Y);
        }

        static void SendMouseFlags(uint flags, int wheelDelta = 0)
        {
            EnsureInputDesktop();
            INPUT[] inp = new INPUT[1];
            inp[0].type = INPUT_MOUSE;
            inp[0].U.mi.dwFlags = flags;
            inp[0].U.mi.mouseData = unchecked((uint)wheelDelta);
            SendInput(1, inp, Marshal.SizeOf(typeof(INPUT)));
        }

        static void SendKey(ushort vk, bool keyUp)
        {
            EnsureInputDesktop();
            bool isExt = (vk >= 0x21 && vk <= 0x2E) || vk == 0x5B || vk == 0x5C || vk == 0x5D || vk == 0x6F || vk == 0xA3 || vk == 0xA5;
            uint flags = (keyUp ? KEYEVENTF_KEYUP : 0u) | (isExt ? KEYEVENTF_EXTENDEDKEY : 0u);
            INPUT[] inp = new INPUT[1];
            inp[0].type = INPUT_KEYBOARD;
            inp[0].U.ki.wVk = vk;
            inp[0].U.ki.dwFlags = flags;
            SendInput(1, inp, Marshal.SizeOf(typeof(INPUT)));
        }

        static void SendKeyCombo(params ushort[] vks)
        {
            EnsureInputDesktop();
            foreach (ushort vk in vks) SendKey(vk, false);
            Thread.Sleep(25);
            for (int i = vks.Length - 1; i >= 0; i--) SendKey(vks[i], true);
        }

        static void SendUnicodeText(string text)
        {
            if (string.IsNullOrEmpty(text)) return;
            EnsureInputDesktop();
            for (int i = 0; i < text.Length; i++)
            {
                char ch = text[i];
                if (ch == '\r')
                {
                    if (i + 1 < text.Length && text[i + 1] == '\n') i++;
                    SendKey(0x0D, false);
                    SendKey(0x0D, true);
                    continue;
                }
                if (ch == '\n')
                {
                    SendKey(0x0D, false);
                    SendKey(0x0D, true);
                    continue;
                }
                if (ch == '\t')
                {
                    SendKey(0x09, false);
                    SendKey(0x09, true);
                    continue;
                }
                INPUT[] inp = new INPUT[2];
                inp[0].type = INPUT_KEYBOARD;
                inp[0].U.ki.wVk = 0;
                inp[0].U.ki.wScan = (ushort)ch;
                inp[0].U.ki.dwFlags = KEYEVENTF_UNICODE;

                inp[1].type = INPUT_KEYBOARD;
                inp[1].U.ki.wVk = 0;
                inp[1].U.ki.wScan = (ushort)ch;
                inp[1].U.ki.dwFlags = KEYEVENTF_UNICODE | KEYEVENTF_KEYUP;

                SendInput(2, inp, Marshal.SizeOf(typeof(INPUT)));
            }
        }

        static void SendCtrlAltDel()
        {
            try
            {
                SendSAS(false);
            }
            catch
            {
                SendKeyCombo(0x11, 0x10, 0x1B);
            }
        }

        static volatile int activeMonitorIndex = 0;

        static Screen[] GetOrderedScreens()
        {
            try
            {
                Screen[] all = Screen.AllScreens;
                if (all == null || all.Length == 0) return new Screen[0];
                return all.OrderByDescending(s => s.Primary).ThenBy(s => s.Bounds.X).ThenBy(s => s.Bounds.Y).ToArray();
            }
            catch
            {
                return new Screen[0];
            }
        }

        static Rectangle GetActiveMonitorBounds()
        {
            EnsureInputDesktop();
            try
            {
                Screen[] screens = GetOrderedScreens();
                if (activeMonitorIndex == -1 && screens.Length > 1)
                {
                    Rectangle virt = SystemInformation.VirtualScreen;
                    if (virt.Width > 0 && virt.Height > 0) return virt;
                }
                if (screens.Length > 0)
                {
                    int idx = activeMonitorIndex;
                    if (idx < 0 || idx >= screens.Length) idx = 0;
                    return screens[idx].Bounds;
                }
            }
            catch { }
            int w = GetSystemMetrics(SM_CXSCREEN);
            int h = GetSystemMetrics(SM_CYSCREEN);
            if (w <= 0 || h <= 0) return new Rectangle(0, 0, 1366, 768);
            return new Rectangle(0, 0, w, h);
        }

        static List<Dictionary<string, object>> GetMonitorList()
        {
            EnsureInputDesktop();
            var list = new List<Dictionary<string, object>>();
            Screen[] screens = GetOrderedScreens();
            for (int i = 0; i < screens.Length; i++)
            {
                Rectangle b = screens[i].Bounds;
                list.Add(new Dictionary<string, object>
                {
                    { "index", i },
                    { "label", "Pantalla " + (i + 1) },
                    { "width", b.Width },
                    { "height", b.Height },
                    { "x", b.X },
                    { "y", b.Y },
                    { "primary", screens[i].Primary }
                });
            }
            if (list.Count == 0)
            {
                Rectangle fb = GetActiveMonitorBounds();
                list.Add(new Dictionary<string, object>
                {
                    { "index", 0 },
                    { "label", "Pantalla 1" },
                    { "width", fb.Width },
                    { "height", fb.Height },
                    { "x", fb.X },
                    { "y", fb.Y },
                    { "primary", true }
                });
            }
            return list;
        }

        static void MoveCursorOnActiveMonitor(int relX, int relY)
        {
            Rectangle b = GetActiveMonitorBounds();
            SetCursorPos(b.X + relX, b.Y + relY);
        }

        static Size GetScreenBounds()
        {
            Rectangle b = GetActiveMonitorBounds();
            return new Size(b.Width, b.Height);
        }

        static Bitmap reusableScreenBmp = null;
        static Graphics reusableScreenGfx = null;
        static Bitmap reusableScaledBmp = null;
        static Graphics reusableScaledGfx = null;
        static int cachedW = 0, cachedH = 0, cachedOutW = 0, cachedOutH = 0;
        static readonly MemoryStream reusableMs = new MemoryStream(131072);
        static readonly EncoderParameters reusableEp = new EncoderParameters(1);

        static void CaptureLoop()
        {
            while (!isStopping)
            {
                int delay = Math.Max(15, 1000 / Math.Max(5, Math.Min(60, targetFps)));
                try
                {
                    var authed = clients.Values.Where(c => c.IsAuthenticated && c.AllowDisplay && c.IsSendingFrame == 0).ToList();
                    if (authed.Count > 0)
                    {
                        byte[] jpeg = CaptureScreenJpeg(currentQuality);
                        if (jpeg != null && jpeg.Length > 0)
                        {
                            byte[] frame = new byte[9 + jpeg.Length];
                            frame[0] = 0x01;
                            byte[] tsBytes = BitConverter.GetBytes(UnixTimeMs());
                            Buffer.BlockCopy(tsBytes, 0, frame, 1, 8);
                            Buffer.BlockCopy(jpeg, 0, frame, 9, jpeg.Length);

                            foreach (var c in authed) c.SendBinary(frame);
                        }
                    }
                }
                catch { }
                Thread.Sleep(delay);
            }
        }

        static byte[] CaptureScreenJpeg(int quality)
        {
            EnsureInputDesktop();
            Rectangle bounds = GetActiveMonitorBounds();
            int w = bounds.Width;
            int h = bounds.Height;
            if (w <= 0 || h <= 0) return null;

            int baseCapW = (activeMonitorIndex == -1) ? 1920 : 1280;
            int maxW = quality >= 80 ? w : baseCapW;
            int outW = w > maxW ? maxW : w;
            int outH = w > maxW ? (int)Math.Round((double)h * maxW / w) : h;

            try
            {
                if (reusableScreenBmp == null || cachedW != w || cachedH != h)
                {
                    if (reusableScreenGfx != null) reusableScreenGfx.Dispose();
                    if (reusableScreenBmp != null) reusableScreenBmp.Dispose();
                    reusableScreenBmp = new Bitmap(w, h, PixelFormat.Format24bppRgb);
                    reusableScreenGfx = Graphics.FromImage(reusableScreenBmp);
                    cachedW = w;
                    cachedH = h;
                }

                reusableScreenGfx.CopyFromScreen(bounds.X, bounds.Y, 0, 0, new Size(w, h), CopyPixelOperation.SourceCopy);

                Bitmap targetBmp = reusableScreenBmp;
                if (outW != w || outH != h)
                {
                    if (reusableScaledBmp == null || cachedOutW != outW || cachedOutH != outH)
                    {
                        if (reusableScaledGfx != null) reusableScaledGfx.Dispose();
                        if (reusableScaledBmp != null) reusableScaledBmp.Dispose();
                        reusableScaledBmp = new Bitmap(outW, outH, PixelFormat.Format24bppRgb);
                        reusableScaledGfx = Graphics.FromImage(reusableScaledBmp);
                        reusableScaledGfx.CompositingMode = CompositingMode.SourceCopy;
                        reusableScaledGfx.CompositingQuality = CompositingQuality.HighSpeed;
                        reusableScaledGfx.InterpolationMode = InterpolationMode.Bilinear;
                        reusableScaledGfx.SmoothingMode = SmoothingMode.None;
                        reusableScaledGfx.PixelOffsetMode = PixelOffsetMode.HighSpeed;
                        cachedOutW = outW;
                        cachedOutH = outH;
                    }
                    reusableScaledGfx.DrawImage(reusableScreenBmp, 0, 0, outW, outH);
                    targetBmp = reusableScaledBmp;
                }

                reusableMs.Position = 0;
                reusableMs.SetLength(0);
                reusableEp.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, (long)quality);
                targetBmp.Save(reusableMs, jpegEncoder, reusableEp);
                return reusableMs.ToArray();
            }
            catch
            {
                return null;
            }
        }
    }
}
