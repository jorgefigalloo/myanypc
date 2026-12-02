using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

namespace AnyPCApp
{
    static partial class NativeServer
    {
        [DllImport("user32.dll", SetLastError = true)]
        static extern bool OpenClipboard(IntPtr hWndNewOwner);

        [DllImport("user32.dll", SetLastError = true)]
        static extern bool CloseClipboard();

        [DllImport("user32.dll", SetLastError = true)]
        static extern bool EmptyClipboard();

        [DllImport("user32.dll")]
        static extern bool IsClipboardFormatAvailable(uint format);

        [DllImport("user32.dll", SetLastError = true)]
        static extern IntPtr GetClipboardData(uint uFormat);

        [DllImport("user32.dll", SetLastError = true)]
        static extern IntPtr SetClipboardData(uint uFormat, IntPtr hMem);

        [DllImport("user32.dll")]
        static extern uint GetClipboardSequenceNumber();

        [DllImport("kernel32.dll", SetLastError = true)]
        static extern IntPtr GlobalAlloc(uint uFlags, UIntPtr dwBytes);

        [DllImport("kernel32.dll", SetLastError = true)]
        static extern IntPtr GlobalLock(IntPtr hMem);

        [DllImport("kernel32.dll", SetLastError = true)]
        static extern bool GlobalUnlock(IntPtr hMem);

        [DllImport("kernel32.dll", SetLastError = true)]
        static extern IntPtr GlobalFree(IntPtr hMem);

        const uint CF_UNICODETEXT = 13;
        const uint GMEM_MOVEABLE = 0x0002;
        const int MAX_CLIPBOARD_CHARS = 262144;
        const int MAX_CLIPBOARD_IMAGE_BYTES = 3 * 1024 * 1024;

        static readonly object clipboardLock = new object();
        static uint lastClipboardSeq = 0;
        static string lastClipboardText = "";
        static string lastClipboardImageSig = "";

        // Hook implemented only in ServiceDesktopInput.cs (never in portable launcher, keeping Kaspersky happy).
        static partial void PrepareDesktopForClipboard();

        static T RunOnStaThread<T>(Func<T> action, T fallback)
        {
            if (Thread.CurrentThread.GetApartmentState() == ApartmentState.STA)
            {
                try
                {
                    PrepareDesktopForClipboard();
                    return action();
                }
                catch
                {
                    return fallback;
                }
            }

            T result = fallback;
            Thread sta = new Thread(() =>
            {
                try
                {
                    PrepareDesktopForClipboard();
                    result = action();
                }
                catch { }
            });
            sta.IsBackground = true;
            sta.SetApartmentState(ApartmentState.STA);
            sta.Start();
            sta.Join(1800);
            return result;
        }

        static string ComputeShortImageSig(string b64)
        {
            if (string.IsNullOrEmpty(b64)) return "";
            int n = b64.Length;
            string head = n > 24 ? b64.Substring(0, 24) : b64;
            string tail = n > 24 ? b64.Substring(n - 24, 24) : b64;
            return n + ":" + head + ":" + tail;
        }

        static bool TryOpenClipboardWithRetry()
        {
            for (int attempt = 0; attempt < 6; attempt++)
            {
                if (OpenClipboard(IntPtr.Zero)) return true;
                Thread.Sleep(15);
            }
            return false;
        }

        static string GetClipboardTextNative()
        {
            lock (clipboardLock)
            {
                PrepareDesktopForClipboard();
                bool opened = false;
                try
                {
                    if (!IsClipboardFormatAvailable(CF_UNICODETEXT)) return "";
                    opened = TryOpenClipboardWithRetry();
                    if (!opened) return "";

                    IntPtr hData = GetClipboardData(CF_UNICODETEXT);
                    if (hData == IntPtr.Zero) return "";

                    IntPtr pData = GlobalLock(hData);
                    if (pData == IntPtr.Zero) return "";
                    try
                    {
                        string text = Marshal.PtrToStringUni(pData) ?? "";
                        if (text.Length > MAX_CLIPBOARD_CHARS)
                            text = text.Substring(0, MAX_CLIPBOARD_CHARS);
                        return text;
                    }
                    finally
                    {
                        GlobalUnlock(hData);
                    }
                }
                catch
                {
                    return "";
                }
                finally
                {
                    if (opened) CloseClipboard();
                }
            }
        }

        static bool SetClipboardTextNative(string text)
        {
            lock (clipboardLock)
            {
                PrepareDesktopForClipboard();
                string normalized = text ?? "";
                if (normalized.Length > MAX_CLIPBOARD_CHARS)
                    normalized = normalized.Substring(0, MAX_CLIPBOARD_CHARS);

                bool opened = false;
                IntPtr hGlobal = IntPtr.Zero;
                bool ownershipTransferred = false;
                try
                {
                    opened = TryOpenClipboardWithRetry();
                    if (!opened) return false;

                    EmptyClipboard();

                    int byteCount = (normalized.Length + 1) * 2;
                    hGlobal = GlobalAlloc(GMEM_MOVEABLE, (UIntPtr)byteCount);
                    if (hGlobal == IntPtr.Zero) return false;

                    IntPtr pMem = GlobalLock(hGlobal);
                    if (pMem == IntPtr.Zero) return false;
                    try
                    {
                        if (normalized.Length > 0)
                        {
                            char[] chars = normalized.ToCharArray();
                            Marshal.Copy(chars, 0, pMem, chars.Length);
                        }
                        Marshal.WriteInt16(pMem, normalized.Length * 2, 0);
                    }
                    finally
                    {
                        GlobalUnlock(hGlobal);
                    }

                    IntPtr res = SetClipboardData(CF_UNICODETEXT, hGlobal);
                    if (res == IntPtr.Zero) return false;

                    ownershipTransferred = true;
                    lastClipboardText = normalized;
                    lastClipboardImageSig = "";
                    return true;
                }
                catch
                {
                    return false;
                }
                finally
                {
                    if (opened) CloseClipboard();
                    if (!ownershipTransferred && hGlobal != IntPtr.Zero)
                    {
                        try { GlobalFree(hGlobal); } catch { }
                    }
                    if (ownershipTransferred)
                    {
                        lastClipboardSeq = GetClipboardSequenceNumber();
                    }
                }
            }
        }

        static string GetClipboardImagePngBase64Native()
        {
            lock (clipboardLock)
            {
                return RunOnStaThread(() =>
                {
                    if (!Clipboard.ContainsImage()) return "";
                    using (Image img = Clipboard.GetImage())
                    {
                        if (img == null) return "";
                        using (MemoryStream ms = new MemoryStream())
                        {
                            img.Save(ms, ImageFormat.Png);
                            if (ms.Length <= 0 || ms.Length > MAX_CLIPBOARD_IMAGE_BYTES) return "";
                            return Convert.ToBase64String(ms.ToArray());
                        }
                    }
                }, "");
            }
        }

        static bool SetClipboardImageFromBase64Native(string base64OrDataUrl)
        {
            if (string.IsNullOrEmpty(base64OrDataUrl)) return false;
            string rawB64 = base64OrDataUrl;
            int commaIdx = rawB64.IndexOf("base64,", StringComparison.OrdinalIgnoreCase);
            if (commaIdx >= 0) rawB64 = rawB64.Substring(commaIdx + 7);
            rawB64 = rawB64.Trim();
            if (string.IsNullOrEmpty(rawB64) || rawB64.Length > 5 * 1024 * 1024) return false;

            byte[] bytes;
            try { bytes = Convert.FromBase64String(rawB64); }
            catch { return false; }
            if (bytes == null || bytes.Length == 0 || bytes.Length > 4 * 1024 * 1024) return false;

            lock (clipboardLock)
            {
                bool ok = RunOnStaThread(() =>
                {
                    using (MemoryStream ms = new MemoryStream(bytes))
                    using (Image img = Image.FromStream(ms))
                    using (Bitmap bmp = new Bitmap(img))
                    {
                        Clipboard.SetImage(bmp);
                        return true;
                    }
                }, false);

                if (ok)
                {
                    lastClipboardText = "";
                    lastClipboardImageSig = ComputeShortImageSig(GetClipboardImageUnsafeNoLockSigHint(bytes));
                    lastClipboardSeq = GetClipboardSequenceNumber();
                }
                return ok;
            }
        }

        static string GetClipboardImageUnsafeNoLockSigHint(byte[] rawBytes)
        {
            return rawBytes != null ? Convert.ToBase64String(rawBytes, 0, Math.Min(rawBytes.Length, 48)) + ":" + rawBytes.Length : "";
        }

        static void ClipboardWatchLoop()
        {
            try { lastClipboardSeq = GetClipboardSequenceNumber(); } catch { }

            while (!isStopping)
            {
                try
                {
                    bool hasClipboardClient = false;
                    foreach (var c in clients.Values)
                    {
                        if (c.IsAuthenticated && !c.IsHostMonitor && c.AllowClipboard)
                        {
                            hasClipboardClient = true;
                            break;
                        }
                    }

                    if (!hasClipboardClient)
                    {
                        try { lastClipboardSeq = GetClipboardSequenceNumber(); } catch { }
                        Thread.Sleep(700);
                        continue;
                    }

                    uint seq = GetClipboardSequenceNumber();
                    if (seq != lastClipboardSeq)
                    {
                        string currentText = GetClipboardTextNative();
                        string payload = null;

                        if (!string.IsNullOrEmpty(currentText))
                        {
                            lock (clipboardLock)
                            {
                                lastClipboardSeq = GetClipboardSequenceNumber();
                                if (!string.Equals(currentText, lastClipboardText, StringComparison.Ordinal))
                                {
                                    lastClipboardText = currentText;
                                    lastClipboardImageSig = "";
                                    payload = json.Serialize(new Dictionary<string, object>
                                    {
                                        { "type", "clipboard_sync" },
                                        { "format", "text" },
                                        { "text", currentText }
                                    });
                                }
                            }
                        }
                        else
                        {
                            string b64Img = GetClipboardImagePngBase64Native();
                            if (!string.IsNullOrEmpty(b64Img))
                            {
                                string sig = ComputeShortImageSig(b64Img);
                                lock (clipboardLock)
                                {
                                    lastClipboardSeq = GetClipboardSequenceNumber();
                                    if (!string.Equals(sig, lastClipboardImageSig, StringComparison.Ordinal))
                                    {
                                        lastClipboardImageSig = sig;
                                        lastClipboardText = "";
                                        payload = json.Serialize(new Dictionary<string, object>
                                        {
                                            { "type", "clipboard_sync" },
                                            { "format", "image" },
                                            { "dataUrl", "data:image/png;base64," + b64Img }
                                        });
                                    }
                                }
                            }
                            else
                            {
                                lock (clipboardLock)
                                {
                                    lastClipboardSeq = GetClipboardSequenceNumber();
                                    lastClipboardText = "";
                                    lastClipboardImageSig = "";
                                }
                                payload = json.Serialize(new Dictionary<string, object>
                                {
                                    { "type", "clipboard_sync" },
                                    { "format", "nontext" },
                                    { "text", "" }
                                });
                            }
                        }

                        if (!string.IsNullOrEmpty(payload))
                        {
                            foreach (var c in clients.Values)
                            {
                                if (c.IsAuthenticated && !c.IsHostMonitor && c.AllowClipboard)
                                {
                                    c.SendText(payload);
                                }
                            }
                        }
                    }
                }
                catch { }

                Thread.Sleep(450);
            }
        }
    }
}
