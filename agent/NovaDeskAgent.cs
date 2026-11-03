using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

namespace AnyPCAgent {
    class Program {
        [DllImport("user32.dll")] static extern IntPtr OpenDesktop(string lpszDesktop, uint dwFlags, bool fInherit, uint dwDesiredAccess);
        [DllImport("user32.dll")] static extern bool SetThreadDesktop(IntPtr hDesktop);
        [DllImport("user32.dll")] static extern int GetSystemMetrics(int nIndex);
        [DllImport("user32.dll")] static extern bool SetCursorPos(int X, int Y);
        [DllImport("user32.dll")] static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, int dwExtraInfo);
        [DllImport("user32.dll")] static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, int dwExtraInfo);
        [DllImport("user32.dll")] static extern bool LockWorkStation();

        // Input simulation structs for Unicode text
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
        static readonly object writeLock = new object();
        static IntPtr sharedDesktopHandle = IntPtr.Zero;

        // Reusable bitmaps for zero-allocation screen capture
        static Bitmap reusableScreenBmp = null;
        static Graphics reusableScreenGfx = null;
        static Bitmap reusableScaledBmp = null;
        static Graphics reusableScaledGfx = null;
        static int cachedW = 0, cachedH = 0, cachedOutW = 0, cachedOutH = 0;
        static readonly MemoryStream reusableMs = new MemoryStream(131072);
        static readonly EncoderParameters reusableEp = new EncoderParameters(1);

        // Background Capture Thread Synchronization (Decouples 0ms Input from Capture!)
        static readonly AutoResetEvent captureSignal = new AutoResetEvent(false);
        static volatile int requestedQuality = 52;
        static volatile bool isRunning = true;
        static BinaryWriter stdoutWriter = null;

        static void InitJpeg() {
            foreach (ImageCodecInfo codec in ImageCodecInfo.GetImageEncoders()) {
                if (codec.MimeType == "image/jpeg") {
                    jpegEncoder = codec;
                    break;
                }
            }
        }

        static void AttachThreadDesktopOnce() {
            try {
                if (sharedDesktopHandle == IntPtr.Zero) {
                    sharedDesktopHandle = OpenDesktop("Default", 0, false, 0x10000000);
                }
                if (sharedDesktopHandle != IntPtr.Zero) {
                    SetThreadDesktop(sharedDesktopHandle);
                }
            } catch { }
        }

        static byte[] CaptureJpegFast(long quality) {
            int w = GetSystemMetrics(0);
            int h = GetSystemMetrics(1);
            if (w <= 0 || h <= 0) return null;

            // Scale down high-res displays to 1280px width unless user sets Ultra quality (>=80)
            int maxW = quality >= 80 ? w : 1280;
            int outW = w > maxW ? maxW : w;
            int outH = w > maxW ? (int)Math.Round((double)h * maxW / w) : h;

            try {
                if (reusableScreenBmp == null || cachedW != w || cachedH != h) {
                    if (reusableScreenGfx != null) reusableScreenGfx.Dispose();
                    if (reusableScreenBmp != null) reusableScreenBmp.Dispose();
                    reusableScreenBmp = new Bitmap(w, h, PixelFormat.Format24bppRgb);
                    reusableScreenGfx = Graphics.FromImage(reusableScreenBmp);
                    cachedW = w;
                    cachedH = h;
                }

                reusableScreenGfx.CopyFromScreen(0, 0, 0, 0, new Size(w, h), CopyPixelOperation.SourceCopy);

                Bitmap targetBmp = reusableScreenBmp;
                if (outW != w || outH != h) {
                    if (reusableScaledBmp == null || cachedOutW != outW || cachedOutH != outH) {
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
                reusableEp.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, quality);
                targetBmp.Save(reusableMs, jpegEncoder, reusableEp);
                return reusableMs.ToArray();
            } catch {
                AttachThreadDesktopOnce();
                return null;
            }
        }

        static void CaptureWorkerLoop() {
            AttachThreadDesktopOnce();
            byte[] magic = Encoding.ASCII.GetBytes("NOVA");

            while (isRunning) {
                captureSignal.WaitOne();
                if (!isRunning) break;

                try {
                    long q = requestedQuality;
                    byte[] data = CaptureJpegFast(q);
                    if (data != null && data.Length > 0 && stdoutWriter != null) {
                        int len = data.Length;
                        long ts = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                        lock (writeLock) {
                            stdoutWriter.Write(magic);
                            stdoutWriter.Write(len);
                            stdoutWriter.Write(ts);
                            stdoutWriter.Write(data);
                            stdoutWriter.Flush();
                        }
                    }
                } catch { }
            }
        }

        static void SendUnicodeString(string text) {
            foreach (char c in text) {
                INPUT down = new INPUT {
                    type = INPUT_KEYBOARD,
                    u = new InputUnion {
                        ki = new KEYBDINPUT { wVk = 0, wScan = (ushort)c, dwFlags = KEYEVENTF_UNICODE, time = 0, dwExtraInfo = IntPtr.Zero }
                    }
                };
                INPUT up = new INPUT {
                    type = INPUT_KEYBOARD,
                    u = new InputUnion {
                        ki = new KEYBDINPUT { wVk = 0, wScan = (ushort)c, dwFlags = KEYEVENTF_UNICODE | KEYEVENTF_KEYUP, time = 0, dwExtraInfo = IntPtr.Zero }
                    }
                };
                SendInput(2, new INPUT[] { down, up }, Marshal.SizeOf(typeof(INPUT)));
            }
        }

        static void Main(string[] args) {
            try { Process.GetCurrentProcess().PriorityClass = ProcessPriorityClass.AboveNormal; } catch { }
            InitJpeg();
            AttachThreadDesktopOnce();

            Console.OutputEncoding = Encoding.UTF8;
            Stream stdout = Console.OpenStandardOutput();
            stdoutWriter = new BinaryWriter(stdout);

            Thread capThread = new Thread(CaptureWorkerLoop) {
                IsBackground = true,
                Priority = ThreadPriority.AboveNormal
            };
            capThread.Start();

            int screenW = GetSystemMetrics(0);
            int screenH = GetSystemMetrics(1);
            Console.Error.WriteLine("ANYPC_READY:" + screenW + "x" + screenH);

            string line;
            while ((line = Console.ReadLine()) != null) {
                if (line.Length == 0) continue;
                try {
                    string[] parts = line.Trim().Split(' ');
                    string cmd = parts[0].ToUpperInvariant();

                    // 1. Hot-path: Mouse Move (executed in <0.02ms on dedicated input thread)
                    if (cmd == "MOVE" || cmd == "MOUSE_MOVE") {
                        if (parts.Length >= 3) {
                            SetCursorPos(int.Parse(parts[1]), int.Parse(parts[2]));
                        }
                    }
                    // 2. Screen Capture Request (Non-blocking signal to CaptureWorkerLoop!)
                    else if (cmd == "CAP" || cmd == "CAPTURE") {
                        int q = 52;
                        if (parts.Length > 1) int.TryParse(parts[1], out q);
                        if (q < 15) q = 15;
                        if (q > 95) q = 95;
                        requestedQuality = q;
                        captureSignal.Set();
                    }
                    // 3. Mouse Down / Up (Browser e.button: 0=Left, 1=Middle, 2=Right)
                    else if (cmd == "MDOWN" || cmd == "MOUSE_DOWN") {
                        uint btn = parts.Length > 1 ? uint.Parse(parts[1]) : 0;
                        if (btn == 0) mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, 0);
                        else if (btn == 2) mouse_event(MOUSEEVENTF_RIGHTDOWN, 0, 0, 0, 0);
                        else if (btn == 1) mouse_event(MOUSEEVENTF_MIDDLEDOWN, 0, 0, 0, 0);
                    } else if (cmd == "MUP" || cmd == "MOUSE_UP") {
                        uint btn = parts.Length > 1 ? uint.Parse(parts[1]) : 0;
                        if (btn == 0) mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, 0);
                        else if (btn == 2) mouse_event(MOUSEEVENTF_RIGHTUP, 0, 0, 0, 0);
                        else if (btn == 1) mouse_event(MOUSEEVENTF_MIDDLEUP, 0, 0, 0, 0);
                    } else if (cmd == "CLICK") {
                        uint btn = parts.Length > 1 ? uint.Parse(parts[1]) : 0;
                        if (parts.Length >= 4) {
                            SetCursorPos(int.Parse(parts[2]), int.Parse(parts[3]));
                        }
                        if (btn == 0) {
                            mouse_event(MOUSEEVENTF_LEFTDOWN | MOUSEEVENTF_LEFTUP, 0, 0, 0, 0);
                        } else if (btn == 2 || btn == 1) {
                            mouse_event(MOUSEEVENTF_RIGHTDOWN | MOUSEEVENTF_RIGHTUP, 0, 0, 0, 0);
                        }
                    } else if (cmd == "DBLCLICK") {
                        if (parts.Length >= 3) {
                            SetCursorPos(int.Parse(parts[1]), int.Parse(parts[2]));
                        }
                        mouse_event(MOUSEEVENTF_LEFTDOWN | MOUSEEVENTF_LEFTUP, 0, 0, 0, 0);
                        mouse_event(MOUSEEVENTF_LEFTDOWN | MOUSEEVENTF_LEFTUP, 0, 0, 0, 0);
                    } else if (cmd == "WHEEL" || cmd == "MOUSE_WHEEL") {
                        int delta = parts.Length > 1 ? int.Parse(parts[1]) : 0;
                        mouse_event(MOUSEEVENTF_WHEEL, 0, 0, (uint)delta, 0);
                    } else if (cmd == "KDOWN" || cmd == "KEY_DOWN") {
                        byte vk = byte.Parse(parts[1]);
                        keybd_event(vk, 0, 0, 0);
                    } else if (cmd == "KUP" || cmd == "KEY_UP") {
                        byte vk = byte.Parse(parts[1]);
                        keybd_event(vk, 0, 2, 0);
                    } else if (cmd == "TEXT") {
                        if (parts.Length > 1) {
                            string text = Encoding.UTF8.GetString(Convert.FromBase64String(parts[1]));
                            SendUnicodeString(text);
                        }
                    } else if (cmd == "SIZE") {
                        Console.Error.WriteLine("SIZE:" + GetSystemMetrics(0) + "x" + GetSystemMetrics(1));
                    } else if (cmd == "SHORTCUT") {
                        if (parts.Length > 1 && parts[1].ToUpperInvariant() == "LOCK") LockWorkStation();
                        else if (parts.Length > 1 && parts[1].ToUpperInvariant() == "TASKMGR") Process.Start("taskmgr.exe");
                    } else if (cmd == "LOCK") {
                        LockWorkStation();
                    } else if (cmd == "TASKMGR") {
                        Process.Start("taskmgr.exe");
                    } else if (cmd == "QUIT") {
                        isRunning = false;
                        captureSignal.Set();
                        break;
                    }
                } catch (Exception ex) {
                    Console.Error.WriteLine("ERR:" + ex.Message);
                }
            }
        }
    }
}
