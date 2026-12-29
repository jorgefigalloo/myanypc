// =========================================================================
// AnyPC Enterprise v4.0.0 — Motor E2EE en Navegador (WebCrypto Nativo)
// Protocolo: ECDH (P-256) + SHA-256 KDF + AES-256-CBC + HMAC-SHA256 (EtM)
// Interoperable byte a byte con Node.js (core/e2ee.js) y C# (NativeSecurity.cs)
// =========================================================================
(function () {
  'use strict';

  function isSupported() {
    return Boolean(window.crypto && window.crypto.subtle && typeof window.crypto.subtle.generateKey === 'function');
  }

  function bytesToBase64(bytes) {
    const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let bin = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < arr.length; i += chunkSize) {
      bin += String.fromCharCode.apply(null, arr.subarray(i, i + chunkSize));
    }
    return btoa(bin);
  }

  function base64ToBytes(b64) {
    const bin = atob(String(b64 || ''));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function constantTimeEqual(a, b) {
    if (!a || !b || a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
    return diff === 0;
  }

  function toHexUpper(bytes, maxLen) {
    const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const len = maxLen ? Math.min(arr.length, maxLen) : arr.length;
    let hex = '';
    for (let i = 0; i < len; i++) {
      hex += arr[i].toString(16).padStart(2, '0');
    }
    return hex.toUpperCase();
  }

  async function createClientHandshake() {
    if (!isSupported()) return null;

    const keyPair = await window.crypto.subtle.generateKey(
      { name: 'ECDH', namedCurve: 'P-256' },
      false,
      ['deriveBits']
    );
    const rawPub = new Uint8Array(await window.crypto.subtle.exportKey('raw', keyPair.publicKey));
    const clientPubBase64 = bytesToBase64(rawPub);

    async function complete(hostPubBase64) {
      const hostRaw = base64ToBytes(hostPubBase64);
      if (hostRaw.length !== 65 || hostRaw[0] !== 0x04) {
        throw new Error('Clave pública E2EE del servidor inválida');
      }

      const hostPubKey = await window.crypto.subtle.importKey(
        'raw',
        hostRaw,
        { name: 'ECDH', namedCurve: 'P-256' },
        false,
        []
      );

      // 1. Raw ECDH X-coordinate (256 bits)
      const rawSecretBits = await window.crypto.subtle.deriveBits(
        { name: 'ECDH', public: hostPubKey },
        keyPair.privateKey,
        256
      );

      // 2. masterKey = SHA-256(rawSecret) -> matches .NET CNG Hash KDF & Node.js
      const masterKeyBytes = await window.crypto.subtle.digest('SHA-256', rawSecretBits);
      const masterHmacKey = await window.crypto.subtle.importKey(
        'raw',
        masterKeyBytes,
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign']
      );

      const te = new TextEncoder();
      const encKeyRaw = await window.crypto.subtle.sign('HMAC', masterHmacKey, te.encode('anypc-e2ee-v1-enc'));
      const macKeyRaw = await window.crypto.subtle.sign('HMAC', masterHmacKey, te.encode('anypc-e2ee-v1-mac'));

      const encKey = await window.crypto.subtle.importKey(
        'raw',
        encKeyRaw,
        { name: 'AES-CBC' },
        false,
        ['encrypt', 'decrypt']
      );
      const macKey = await window.crypto.subtle.importKey(
        'raw',
        macKeyRaw,
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign']
      );

      const fpHash = await window.crypto.subtle.digest('SHA-256', encKeyRaw);
      const fingerprint = toHexUpper(fpHash, 4);

      async function encryptBytes(plainBytes) {
        const iv = window.crypto.getRandomValues(new Uint8Array(16));
        const ctBuf = await window.crypto.subtle.encrypt({ name: 'AES-CBC', iv }, encKey, plainBytes);
        const ct = new Uint8Array(ctBuf);
        const ivAndCt = new Uint8Array(16 + ct.length);
        ivAndCt.set(iv, 0);
        ivAndCt.set(ct, 16);
        const macBuf = await window.crypto.subtle.sign('HMAC', macKey, ivAndCt);
        return { iv, ct, mac: new Uint8Array(macBuf) };
      }

      async function decryptBytes(iv, ct, mac) {
        if (!iv || !ct || !mac || iv.length !== 16 || mac.length !== 32) {
          throw new Error('Paquete E2EE malformado');
        }
        const ivAndCt = new Uint8Array(16 + ct.length);
        ivAndCt.set(iv, 0);
        ivAndCt.set(ct, 16);
        const expectedMac = new Uint8Array(await window.crypto.subtle.sign('HMAC', macKey, ivAndCt));
        if (!constantTimeEqual(expectedMac, mac)) {
          throw new Error('Falló la verificación de integridad E2EE (MAC)');
        }
        const plainBuf = await window.crypto.subtle.decrypt({ name: 'AES-CBC', iv }, encKey, ct);
        return new Uint8Array(plainBuf);
      }

      return {
        proto: 'ecdh-p256-aes256cbc-hmac256',
        fingerprint,

        async encryptTextEnvelope(plainText) {
          const plainBytes = new TextEncoder().encode(String(plainText));
          const { iv, ct, mac } = await encryptBytes(plainBytes);
          return JSON.stringify({
            type: 'e2ee',
            iv: bytesToBase64(iv),
            ct: bytesToBase64(ct),
            mac: bytesToBase64(mac)
          });
        },

        async decryptTextEnvelope(envelope) {
          const iv = base64ToBytes(envelope.iv);
          const ct = base64ToBytes(envelope.ct);
          const mac = base64ToBytes(envelope.mac);
          const plainBytes = await decryptBytes(iv, ct, mac);
          return new TextDecoder().decode(plainBytes);
        },

        async decryptBinaryFrame(arrayBuffer) {
          const view = new Uint8Array(arrayBuffer);
          if (view.length < 53) throw new Error('Frame E2EE truncado');
          // Magic: "E2EE" (0x45 0x32 0x45 0x45)
          if (view[0] !== 0x45 || view[1] !== 0x32 || view[2] !== 0x45 || view[3] !== 0x45) {
            return arrayBuffer;
          }
          const iv = view.subarray(4, 20);
          const mac = view.subarray(20, 52);
          const ct = view.subarray(52);
          const plainBytes = await decryptBytes(iv, ct, mac);
          return plainBytes.buffer.slice(plainBytes.byteOffset, plainBytes.byteOffset + plainBytes.byteLength);
        }
      };
    }

    return {
      proto: 'ecdh-p256-aes256cbc-hmac256',
      clientPubBase64,
      complete
    };
  }

  function isE2eeBinaryFrame(arrayBuffer) {
    if (!arrayBuffer || arrayBuffer.byteLength < 53) return false;
    const v = new Uint8Array(arrayBuffer, 0, 4);
    return v[0] === 0x45 && v[1] === 0x32 && v[2] === 0x45 && v[3] === 0x45;
  }

  window.AnyPCE2EE = {
    isSupported,
    createClientHandshake,
    isE2eeBinaryFrame
  };
})();
