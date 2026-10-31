using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

namespace AnyPCAgent {
    class Program {
        [DllImport("user32.dll")] static extern IntPtr OpenDesktop(string lpszDesktop, uint dwFlags, bool fInherit, uint dwDesiredAccess);
        [DllImport("user32.dll")] static extern bool SetThreadDesktop(IntPtr hDesktop);
        [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr hDesktop);

        [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr hwnd);
        [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr hwnd, IntPtr hdc);
        [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleDC(IntPtr hdc);
        [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleBitmap(IntPtr hdc, int nWidth, int nHeight);
        [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr hdc, IntPtr hgdiobj);
        [DllImport("gdi32.dll")] static extern bool BitBlt(IntPtr hdcDest, int nXDest, int nYDest, int nWidth, int nHeight, IntPtr hdcSrc, int nXSrc, int nYSrc, int dwRop);
        [DllImport("gdi32.dll")] static extern bool DeleteDC(IntPtr hdc);
        [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr hObject);
        [DllImport("user32.dll")] static extern int GetSystemMetrics(int nIndex);
        [DllImport("user32.dll")] static extern bool SetCursorPos(int X, int Y);
        [DllImport("user32.dll")] static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, int dwExtraInfo);
        [DllImport("user32.dll")] static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, int dwExtraInfo);
        [DllImport("user32.dll")] static extern bool LockWorkStation();

        // Cursor Drawing APIs
        [StructLayout(LayoutKind.Sequential)]
        struct POINT { public int x; public int y; }

        [StructLayout(LayoutKind.Sequential)]
        struct CURSORINFO {
            public int cbSize;
            public int flags;
            public IntPtr hCursor;
            public POINT ptScreenPos;
        }

        [DllImport("user32.dll")] static extern bool GetCursorInfo(out CURSORINFO pci);
        [DllImport("user32.dll")] static extern bool DrawIcon(IntPtr hDC, int X, int Y, IntPtr hIcon);

        const int CURSOR_SHOWING = 0x00000001;

        // Input simulation structs
        [StructLayout(LayoutKind.Sequential)]
        struct INPUT { public uint type; public InputUnion u; }

        [StructLayout(LayoutKind.Explicit)]
        struct InputUnion {
            [FieldOffset(0)] public MOUSEINPUT mi;
            [FieldOffset(0)] public KEYBDINPUT ki;
        }

        [StructLayout(LayoutKind.Sequential)]
        struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }

        [StructLayout(LayoutKind.Sequential)]
        struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }

        [DllImport("user32.dll", SetLastError = true)]
        static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

        const uint INPUT_KEYBOARD = 1;
        const uint KEYEVENTF_KEYUP = 0x0002;
        const uint KEYEVENTF_UNICODE = 0x0004;

        const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
        const uint MOUSEEVENTF_LEFTUP = 0x0004;
        const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
        const uint MOUSEEVENTF_RIGHTUP = 0x0010;
        const uint MOUSEEVENTF_MIDDLEDOWN = 0x0020;
        const uint MOUSEEVENTF_MIDDLEUP = 0x0040;
        const uint MOUSEEVENTF_WHEEL = 0x0800;

        static ImageCodecInfo jpegEncoder = null;
        static readonly object syncLock = new object();
        static IntPtr sharedDesktopHandle = IntPtr.Zero;

        static void InitJpeg() {
            foreach (ImageCodecInfo codec in ImageCodecInfo.GetImageEncoders()) {
                if (codec.MimeType == "image/jpeg") {
                    jpegEncoder = codec;
                    break;
                }
            }
        }

        static void EnsureDesktopAttached() {
            try {
                if (sharedDesktopHandle == IntPtr.Zero) {
                    sharedDesktopHandle = OpenDesktop("Default", 0, false, 0x10000000);
                }
                if (sharedDesktopHandle != IntPtr.Zero) {
                    SetThreadDesktop(sharedDesktopHandle);
                }
            } catch (Exception) { }
        }

        static byte[] CaptureJpeg(long quality) {
            EnsureDesktopAttached();
            int w = GetSystemMetrics(0);
            int h = GetSystemMetrics(1);

            IntPtr hdcScreen = IntPtr.Zero;
            IntPtr hdcMem = IntPtr.Zero;
            IntPtr hBitmap = IntPtr.Zero;
            IntPtr hOld = IntPtr.Zero;

            try {
                hdcScreen = GetDC(IntPtr.Zero);
                hdcMem = CreateCompatibleDC(hdcScreen);
                hBitmap = CreateCompatibleBitmap(hdcScreen, w, h);
                hOld = SelectObject(hdcMem, hBitmap);
                
                BitBlt(hdcMem, 0, 0, w, h, hdcScreen, 0, 0, 0x00CC0020);

                // Draw cursor safely
                try {
                    CURSORINFO ci = new CURSORINFO();
                    ci.cbSize = Marshal.SizeOf(typeof(CURSORINFO));
                    if (GetCursorInfo(out ci) && ci.flags == CURSOR_SHOWING) {
                        DrawIcon(hdcMem, ci.ptScreenPos.x, ci.ptScreenPos.y, ci.hCursor);
                    }
                } catch { }

                using (Bitmap bmp = Image.FromHbitmap(hBitmap)) {
                    EncoderParameters ep = new EncoderParameters(1);
                    ep.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, quality);
                    using (MemoryStream ms = new MemoryStream()) {
                        bmp.Save(ms, jpegEncoder, ep);
                        return ms.ToArray();
                    }
                }
            } finally {
                if (hBitmap != IntPtr.Zero) {
                    if (hdcMem != IntPtr.Zero && hOld != IntPtr.Zero) SelectObject(hdcMem, hOld);
                    DeleteObject(hBitmap);
                }
                if (hdcMem != IntPtr.Zero) DeleteDC(hdcMem);
                if (hdcScreen != IntPtr.Zero) ReleaseDC(IntPtr.Zero, hdcScreen);
            }
        }

        static void SendUnicodeString(string text) {
            EnsureDesktopAttached();
            foreach (char c in text) {
                INPUT down = new INPUT {
                    type = INPUT_KEYBOARD,
                    u = new InputUnion {
                        ki = new KEYBDINPUT {
                            wVk = 0,
                            wScan = (ushort)c,
                            dwFlags = KEYEVENTF_UNICODE,
                            time = 0,
                            dwExtraInfo = IntPtr.Zero
                        }
                    }
                };
                INPUT up = new INPUT {
                    type = INPUT_KEYBOARD,
                    u = new InputUnion {
                        ki = new KEYBDINPUT {
                            wVk = 0,
                            wScan = (ushort)c,
                            dwFlags = KEYEVENTF_UNICODE | KEYEVENTF_KEYUP,
                            time = 0,
                            dwExtraInfo = IntPtr.Zero
                        }
                    }
                };
                SendInput(2, new INPUT[] { down, up }, Marshal.SizeOf(typeof(INPUT)));
                Thread.Sleep(1);
            }
        }

        static void Main(string[] args) {
            InitJpeg();
            EnsureDesktopAttached();

            Console.OutputEncoding = Encoding.UTF8;
            Stream stdout = Console.OpenStandardOutput();
            BinaryWriter writer = new BinaryWriter(stdout);

            int screenW = GetSystemMetrics(0);
            int screenH = GetSystemMetrics(1);
            Console.Error.WriteLine("ANYPC_READY:" + screenW + "x" + screenH);

            string line;
            while ((line = Console.ReadLine()) != null) {
                line = line.Trim();
                if (line.Length == 0) continue;
                try {
                    string[] parts = line.Split(' ');
                    string cmd = parts[0].ToUpper();

                    if (cmd == "SIZE") {
                        int w = GetSystemMetrics(0);
                        int h = GetSystemMetrics(1);
                        Console.Error.WriteLine("SIZE:" + w + "x" + h);
                    } else if (cmd == "CAP" || cmd == "CAPTURE") {
                        long q = 55;
                        if (parts.Length > 1) long.TryParse(parts[1], out q);
                        if (q < 10) q = 10;
                        if (q > 95) q = 95;

                        byte[] data = CaptureJpeg(q);
                        byte[] magic = Encoding.ASCII.GetBytes("NOVA");
                        int len = data.Length;
                        long ts = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

                        lock (syncLock) {
                            writer.Write(magic);
                            writer.Write(len);
                            writer.Write(ts);
                            writer.Write(data);
                            writer.Flush();
                        }
                    } else if (cmd == "MOVE" || cmd == "MOUSE_MOVE") {
                        if (parts.Length >= 3) {
                            EnsureDesktopAttached();
                            int x = int.Parse(parts[1]);
                            int y = int.Parse(parts[2]);
                            SetCursorPos(x, y);
                        }
                    } else if (cmd == "MDOWN" || cmd == "MOUSE_DOWN") {
                        EnsureDesktopAttached();
                        uint btn = parts.Length > 1 ? uint.Parse(parts[1]) : 0;
                        if (btn == 0) mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, 0);
                        else if (btn == 1) mouse_event(MOUSEEVENTF_RIGHTDOWN, 0, 0, 0, 0);
                        else if (btn == 2) mouse_event(MOUSEEVENTF_MIDDLEDOWN, 0, 0, 0, 0);
                    } else if (cmd == "MUP" || cmd == "MOUSE_UP") {
                        EnsureDesktopAttached();
                        uint btn = parts.Length > 1 ? uint.Parse(parts[1]) : 0;
                        if (btn == 0) mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, 0);
                        else if (btn == 1) mouse_event(MOUSEEVENTF_RIGHTUP, 0, 0, 0, 0);
                        else if (btn == 2) mouse_event(MOUSEEVENTF_MIDDLEUP, 0, 0, 0, 0);
                    } else if (cmd == "CLICK") {
                        EnsureDesktopAttached();
                        uint btn = parts.Length > 1 ? uint.Parse(parts[1]) : 0;
                        if (parts.Length >= 4) {
                            int x = int.Parse(parts[2]);
                            int y = int.Parse(parts[3]);
                            SetCursorPos(x, y);
                        }
                        if (btn == 0) {
                            mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, 0);
                            Thread.Sleep(10);
                            mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, 0);
                        } else if (btn == 1) {
                            mouse_event(MOUSEEVENTF_RIGHTDOWN, 0, 0, 0, 0);
                            Thread.Sleep(10);
                            mouse_event(MOUSEEVENTF_RIGHTUP, 0, 0, 0, 0);
                        }
                    } else if (cmd == "DBLCLICK") {
                        EnsureDesktopAttached();
                        if (parts.Length >= 3) {
                            int x = int.Parse(parts[1]);
                            int y = int.Parse(parts[2]);
                            SetCursorPos(x, y);
                        }
                        mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, 0);
                        mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, 0);
                        Thread.Sleep(30);
                        mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, 0);
                        mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, 0);
                    } else if (cmd == "WHEEL" || cmd == "MOUSE_WHEEL") {
                        EnsureDesktopAttached();
                        int delta = parts.Length > 1 ? int.Parse(parts[1]) : 0;
                        mouse_event(MOUSEEVENTF_WHEEL, 0, 0, (uint)delta, 0);
                    } else if (cmd == "KDOWN" || cmd == "KEY_DOWN") {
                        EnsureDesktopAttached();
                        byte vk = byte.Parse(parts[1]);
                        keybd_event(vk, 0, 0, 0);
                    } else if (cmd == "KUP" || cmd == "KEY_UP") {
                        EnsureDesktopAttached();
                        byte vk = byte.Parse(parts[1]);
                        keybd_event(vk, 0, 2, 0);
                    } else if (cmd == "TEXT") {
                        if (parts.Length > 1) {
                            string b64 = parts[1];
                            string text = Encoding.UTF8.GetString(Convert.FromBase64String(b64));
                            SendUnicodeString(text);
                        }
                    } else if (cmd == "SHORTCUT") {
                        if (parts.Length > 1 && parts[1].ToUpper() == "LOCK") LockWorkStation();
                        else if (parts.Length > 1 && parts[1].ToUpper() == "TASKMGR") Process.Start("taskmgr.exe");
                    } else if (cmd == "LOCK") {
                        LockWorkStation();
                    } else if (cmd == "TASKMGR") {
                        Process.Start("taskmgr.exe");
                    } else if (cmd == "QUIT") {
                        break;
                    }
                } catch (Exception ex) {
                    Console.Error.WriteLine("ERR:" + ex.Message);
                }
            }
        }
    }
}
