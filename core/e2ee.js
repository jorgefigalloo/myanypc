const crypto = require('crypto');

const E2EE_MAGIC = Buffer.from('E2EE', 'ascii');

function deriveKeysFromSharedSecret(rawSharedSecret) {
  // Master key = SHA-256(raw ECDH X coordinate) to match WebCrypto & .NET CNG Hash KDF byte-for-byte
  const masterKey = crypto.createHash('sha256').update(rawSharedSecret).digest();
  const encKey = crypto.createHmac('sha256', masterKey).update('anypc-e2ee-v1-enc').digest();
  const macKey = crypto.createHmac('sha256', masterKey).update('anypc-e2ee-v1-mac').digest();
  const fingerprint = crypto.createHash('sha256').update(encKey).digest('hex').slice(0, 8).toUpperCase();
  return { encKey, macKey, fingerprint };
}

function createHostE2eeSession(clientPubBase64) {
  if (!clientPubBase64 || typeof clientPubBase64 !== 'string') {
    throw new Error('Missing client E2EE public key');
  }
  const clientPub = Buffer.from(clientPubBase64, 'base64');
  if (clientPub.length !== 65 || clientPub[0] !== 0x04) {
    throw new Error('Invalid uncompressed P-256 public key');
  }

  const ecdh = crypto.createECDH('prime256v1');
  const hostPub = ecdh.generateKeys();
  const rawSecret = ecdh.computeSecret(clientPub);
  const { encKey, macKey, fingerprint } = deriveKeysFromSharedSecret(rawSecret);

  function encryptBytes(plainBuf) {
    const iv = crypto.randomBytes(16);
    const cipher = crypto.createCipheriv('aes-256-cbc', encKey, iv);
    const ct = Buffer.concat([cipher.update(plainBuf), cipher.final()]);
    const mac = crypto.createHmac('sha256', macKey).update(iv).update(ct).digest();
    return { iv, ct, mac };
  }

  function decryptBytes(iv, ct, mac) {
    if (!iv || !ct || !mac || iv.length !== 16 || mac.length !== 32) {
      throw new Error('Malformed E2EE payload');
    }
    const expectedMac = crypto.createHmac('sha256', macKey).update(iv).update(ct).digest();
    if (!crypto.timingSafeEqual(expectedMac, mac)) {
      throw new Error('E2EE MAC verification failed');
    }
    const decipher = crypto.createDecipheriv('aes-256-cbc', encKey, iv);
    return Buffer.concat([decipher.update(ct), decipher.final()]);
  }

  return {
    proto: 'ecdh-p256-aes256cbc-hmac256',
    hostPubBase64: hostPub.toString('base64'),
    fingerprint,

    encryptJson(objOrString) {
      const text = typeof objOrString === 'string' ? objOrString : JSON.stringify(objOrString);
      const { iv, ct, mac } = encryptBytes(Buffer.from(text, 'utf8'));
      return JSON.stringify({
        type: 'e2ee',
        iv: iv.toString('base64'),
        ct: ct.toString('base64'),
        mac: mac.toString('base64')
      });
    },

    decryptEnvelope(envelope) {
      if (!envelope || envelope.type !== 'e2ee') return null;
      const iv = Buffer.from(String(envelope.iv || ''), 'base64');
      const ct = Buffer.from(String(envelope.ct || ''), 'base64');
      const mac = Buffer.from(String(envelope.mac || ''), 'base64');
      const plain = decryptBytes(iv, ct, mac);
      return plain.toString('utf8');
    },

    encryptBinary(plainBuf) {
      const { iv, ct, mac } = encryptBytes(Buffer.isBuffer(plainBuf) ? plainBuf : Buffer.from(plainBuf));
      return Buffer.concat([E2EE_MAGIC, iv, mac, ct]);
    },

    decryptBinary(frameBuf) {
      const buf = Buffer.isBuffer(frameBuf) ? frameBuf : Buffer.from(frameBuf);
      if (buf.length < 53 || !buf.slice(0, 4).equals(E2EE_MAGIC)) {
        throw new Error('Invalid E2EE binary frame');
      }
      const iv = buf.slice(4, 20);
      const mac = buf.slice(20, 52);
      const ct = buf.slice(52);
      return decryptBytes(iv, ct, mac);
    }
  };
}

module.exports = {
  createHostE2eeSession,
  deriveKeysFromSharedSecret
};
