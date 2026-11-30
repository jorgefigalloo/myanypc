using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Threading;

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

        static readonly object clipboardLock = new object();
        static uint lastClipboardSeq = 0;
        static string lastClipboardText = "";

        // Hook implemented only in ServiceDesktopInput.cs (never in portable launcher, keeping Kaspersky happy).
        static partial void PrepareDesktopForClipboard();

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
                        string current = GetClipboardTextNative();
                        bool shouldBroadcast = false;
                        lock (clipboardLock)
                        {
                            lastClipboardSeq = GetClipboardSequenceNumber();
                            if (!string.IsNullOrEmpty(current) && !string.Equals(current, lastClipboardText, StringComparison.Ordinal))
                            {
                                lastClipboardText = current;
                                shouldBroadcast = true;
                            }
                        }

                        if (shouldBroadcast)
                        {
                            string payload = json.Serialize(new Dictionary<string, object>
                            {
                                { "type", "clipboard_sync" },
                                { "text", current }
                            });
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
