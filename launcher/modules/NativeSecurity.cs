using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Security.Cryptography;
using System.Text;

namespace AnyPCApp
{
    static partial class NativeServer
    {
        // Per-process 256-bit local control token (prevents CSWSH & CSRF against 127.0.0.1:5050)
        static readonly string localControlToken = GenerateRandomHex(32);

        class RateLimitRecord
        {
            public int Count;
            public long LastAttemptMs;
            public long BlockedUntilMs;
        }

        static readonly ConcurrentDictionary<string, RateLimitRecord> authRateLimits =
            new ConcurrentDictionary<string, RateLimitRecord>(StringComparer.OrdinalIgnoreCase);

        static readonly object auditFileLock = new object();

        public static string GenerateRandomHex(int numBytes)
        {
            byte[] buf = new byte[numBytes];
            using (var rng = new RNGCryptoServiceProvider())
            {
                rng.GetBytes(buf);
            }
            return BitConverter.ToString(buf).Replace("-", "").ToLowerInvariant();
        }

        public static string Sha256Hex(string input)
        {
            using (var sha = SHA256.Create())
            {
                byte[] hash = sha.ComputeHash(Encoding.UTF8.GetBytes(input ?? ""));
                return BitConverter.ToString(hash).Replace("-", "").ToLowerInvariant();
            }
        }

        public static string DeriveOwnerKey(string secret)
        {
            if (string.IsNullOrEmpty(secret)) return "";
            return Sha256Hex("anypc-owner-v1:" + secret);
        }

        public static bool ConstantTimeEquals(byte[] a, byte[] b)
        {
            if (a == null || b == null || a.Length != b.Length) return false;
            int diff = 0;
            for (int i = 0; i < a.Length; i++) diff |= a[i] ^ b[i];
            return diff == 0;
        }

        public static bool ConstantTimeEqualsString(string a, string b)
        {
            if (string.IsNullOrEmpty(a) || string.IsNullOrEmpty(b)) return false;
            return ConstantTimeEquals(Encoding.UTF8.GetBytes(a), Encoding.UTF8.GetBytes(b));
        }

        public static bool IsAllowedLocalOrigin(string originHeader, int port)
        {
            if (string.IsNullOrEmpty(originHeader)) return true;
            try
            {
                Uri uri;
                if (!Uri.TryCreate(originHeader.Trim(), UriKind.Absolute, out uri)) return false;
                if (!uri.Scheme.Equals("http", StringComparison.OrdinalIgnoreCase) &&
                    !uri.Scheme.Equals("https", StringComparison.OrdinalIgnoreCase)) return false;
                string host = uri.Host.ToLowerInvariant();
                if (host != "127.0.0.1" && host != "localhost" && host != "::1") return false;
                if (!uri.IsDefaultPort && port > 0 && uri.Port != port) return false;
                return true;
            }
            catch
            {
                return false;
            }
        }

        public static bool VerifyLocalControlToken(string provided)
        {
            if (string.IsNullOrEmpty(provided)) return false;
            return ConstantTimeEqualsString(provided.Trim(), localControlToken);
        }

        public static bool CheckAuthRateLimit(string ip, out string errorMsg)
        {
            errorMsg = null;
            string key = string.IsNullOrEmpty(ip) ? "unknown" : ip;
            long now = UnixTimeMs();
            RateLimitRecord rec;
            if (!authRateLimits.TryGetValue(key, out rec)) return true;

            if (rec.BlockedUntilMs > now)
            {
                int remSec = (int)Math.Ceiling((rec.BlockedUntilMs - now) / 1000.0);
                errorMsg = "Demasiados intentos fallidos. Por seguridad, espera " + remSec + " segundos.";
                return false;
            }

            if (now - rec.LastAttemptMs > 300000)
            {
                RateLimitRecord removed;
                authRateLimits.TryRemove(key, out removed);
            }
            return true;
        }

        public static void RecordAuthAttempt(string ip, bool success)
        {
            string key = string.IsNullOrEmpty(ip) ? "unknown" : ip;
            long now = UnixTimeMs();
            if (success)
            {
                RateLimitRecord removed;
                authRateLimits.TryRemove(key, out removed);
                return;
            }

            var rec = authRateLimits.GetOrAdd(key, _ => new RateLimitRecord());
            lock (rec)
            {
                if (now - rec.LastAttemptMs > 300000)
                    rec.Count = 1;
                else
                    rec.Count++;
                rec.LastAttemptMs = now;
                if (rec.Count >= 5)
                {
                    rec.BlockedUntilMs = now + 60000;
                    LogAudit("IP_BLOCKED", key, "Brute force threshold reached (60s lockout)");
                }
            }
        }

        public static void LogAudit(string action, string ip, string details)
        {
            try
            {
                lock (auditFileLock)
                {
                    Directory.CreateDirectory(Program.AppDataRoot);
                    string auditPath = Path.Combine(Program.AppDataRoot, "audit.log");
                    var entry = new Dictionary<string, object>
                    {
                        { "timestamp", DateTime.UtcNow.ToString("o") },
                        { "action", action },
                        { "ip", string.IsNullOrEmpty(ip) ? "unknown" : ip },
                        { "details", details ?? "" }
                    };
                    File.AppendAllText(auditPath, json.Serialize(entry) + Environment.NewLine, Encoding.UTF8);
                }
            }
            catch { }
        }

        // =========================================================================
        // End-to-End Encryption (E2EE): ECDH P-256 + AES-256-CBC + HMAC-SHA256
        // Interoperable byte-for-byte with Browser WebCrypto & Node.js core/e2ee.js
        // =========================================================================
        internal class E2eeSession
        {
            static readonly byte[] Magic = Encoding.ASCII.GetBytes("E2EE");
            readonly byte[] encKey;
            readonly byte[] macKey;
            public readonly string HostPubBase64;
            public readonly string Fingerprint;

            private E2eeSession(byte[] encKey, byte[] macKey, string hostPubBase64, string fingerprint)
            {
                this.encKey = encKey;
                this.macKey = macKey;
                this.HostPubBase64 = hostPubBase64;
                this.Fingerprint = fingerprint;
            }

            public static E2eeSession CreateFromClientPub(string clientPubBase64)
            {
                if (string.IsNullOrEmpty(clientPubBase64))
                    throw new ArgumentException("Missing client public key");

                byte[] clientRaw = Convert.FromBase64String(clientPubBase64);
                if (clientRaw.Length != 65 || clientRaw[0] != 0x04)
                    throw new ArgumentException("Invalid uncompressed P-256 public key");

                // Convert raw X9.62 (0x04 || X || Y) -> CNG EccPublicBlob ("ECK1" + len 32 + X + Y)
                byte[] remoteBlob = new byte[72];
                remoteBlob[0] = 0x45; // 'E'
                remoteBlob[1] = 0x43; // 'C'
                remoteBlob[2] = 0x4B; // 'K'
                remoteBlob[3] = 0x31; // '1' (BCRYPT_ECDH_PUBLIC_P256_MAGIC)
                remoteBlob[4] = 0x20; // cbKey = 32
                Buffer.BlockCopy(clientRaw, 1, remoteBlob, 8, 64);

                using (var ecdh = new ECDiffieHellmanCng(256))
                {
                    ecdh.KeyDerivationFunction = ECDiffieHellmanKeyDerivationFunction.Hash;
                    ecdh.HashAlgorithm = CngAlgorithm.Sha256;
                    ecdh.SecretPrepend = null;
                    ecdh.SecretAppend = null;

                    byte[] hostBlob = ecdh.PublicKey.ToByteArray();
                    if (hostBlob.Length < 72)
                        throw new CryptographicException("Unexpected CNG public key blob length");

                    byte[] hostRaw = new byte[65];
                    hostRaw[0] = 0x04;
                    Buffer.BlockCopy(hostBlob, 8, hostRaw, 1, 64);

                    byte[] masterKey;
                    using (CngKey remoteKey = CngKey.Import(remoteBlob, CngKeyBlobFormat.EccPublicBlob))
                    {
                        // CNG Hash KDF with SHA-256 produces SHA256(raw ECDH X coordinate)
                        masterKey = ecdh.DeriveKeyMaterial(remoteKey);
                    }

                    byte[] encKey;
                    byte[] macKey;
                    using (var hmac = new HMACSHA256(masterKey))
                    {
                        encKey = hmac.ComputeHash(Encoding.UTF8.GetBytes("anypc-e2ee-v1-enc"));
                        macKey = hmac.ComputeHash(Encoding.UTF8.GetBytes("anypc-e2ee-v1-mac"));
                    }

                    string fp;
                    using (var sha = SHA256.Create())
                    {
                        byte[] h = sha.ComputeHash(encKey);
                        fp = BitConverter.ToString(h, 0, 4).Replace("-", "").ToUpperInvariant();
                    }

                    return new E2eeSession(encKey, macKey, Convert.ToBase64String(hostRaw), fp);
                }
            }

            private void EncryptBytes(byte[] plain, out byte[] iv, out byte[] ct, out byte[] mac)
            {
                iv = new byte[16];
                using (var rng = new RNGCryptoServiceProvider()) rng.GetBytes(iv);

                using (var aes = new AesCryptoServiceProvider())
                {
                    aes.KeySize = 256;
                    aes.Mode = CipherMode.CBC;
                    aes.Padding = PaddingMode.PKCS7;
                    aes.Key = encKey;
                    aes.IV = iv;
                    using (var enc = aes.CreateEncryptor())
                    {
                        ct = enc.TransformFinalBlock(plain, 0, plain.Length);
                    }
                }

                byte[] ivAndCt = new byte[iv.Length + ct.Length];
                Buffer.BlockCopy(iv, 0, ivAndCt, 0, iv.Length);
                Buffer.BlockCopy(ct, 0, ivAndCt, iv.Length, ct.Length);
                using (var hmac = new HMACSHA256(macKey))
                {
                    mac = hmac.ComputeHash(ivAndCt);
                }
            }

            private byte[] DecryptBytes(byte[] iv, byte[] ct, byte[] mac)
            {
                if (iv == null || ct == null || mac == null || iv.Length != 16 || mac.Length != 32)
                    throw new CryptographicException("Malformed E2EE payload");

                byte[] ivAndCt = new byte[iv.Length + ct.Length];
                Buffer.BlockCopy(iv, 0, ivAndCt, 0, iv.Length);
                Buffer.BlockCopy(ct, 0, ivAndCt, iv.Length, ct.Length);

                byte[] expectedMac;
                using (var hmac = new HMACSHA256(macKey))
                {
                    expectedMac = hmac.ComputeHash(ivAndCt);
                }

                if (!ConstantTimeEquals(expectedMac, mac))
                    throw new CryptographicException("E2EE MAC verification failed");

                using (var aes = new AesCryptoServiceProvider())
                {
                    aes.KeySize = 256;
                    aes.Mode = CipherMode.CBC;
                    aes.Padding = PaddingMode.PKCS7;
                    aes.Key = encKey;
                    aes.IV = iv;
                    using (var dec = aes.CreateDecryptor())
                    {
                        return dec.TransformFinalBlock(ct, 0, ct.Length);
                    }
                }
            }

            public string EncryptTextEnvelope(string plainJson)
            {
                byte[] iv, ct, mac;
                EncryptBytes(Encoding.UTF8.GetBytes(plainJson), out iv, out ct, out mac);
                return json.Serialize(new Dictionary<string, object>
                {
                    { "type", "e2ee" },
                    { "iv", Convert.ToBase64String(iv) },
                    { "ct", Convert.ToBase64String(ct) },
                    { "mac", Convert.ToBase64String(mac) }
                });
            }

            public string DecryptTextEnvelope(Dictionary<string, object> data)
            {
                byte[] iv = Convert.FromBase64String(data["iv"].ToString());
                byte[] ct = Convert.FromBase64String(data["ct"].ToString());
                byte[] mac = Convert.FromBase64String(data["mac"].ToString());
                byte[] plain = DecryptBytes(iv, ct, mac);
                return Encoding.UTF8.GetString(plain);
            }

            public byte[] EncryptBinaryFrame(byte[] plainFrame)
            {
                byte[] iv, ct, mac;
                EncryptBytes(plainFrame, out iv, out ct, out mac);
                byte[] output = new byte[4 + 16 + 32 + ct.Length];
                Buffer.BlockCopy(Magic, 0, output, 0, 4);
                Buffer.BlockCopy(iv, 0, output, 4, 16);
                Buffer.BlockCopy(mac, 0, output, 20, 32);
                Buffer.BlockCopy(ct, 0, output, 52, ct.Length);
                return output;
            }
        }
    }
}
