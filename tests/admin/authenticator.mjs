// Test-only software passkey: makes real ES256 registration and sign-in
// responses so the server's WebAuthn checks run end to end.
import { createHash, createSign, generateKeyPairSync, randomBytes } from 'node:crypto';

const b64 = (buffer) => Buffer.from(buffer).toString('base64url');
const sha256 = (data) => createHash('sha256').update(data).digest();

function cbor(value) {
  const head = (major, n) => {
    if (n < 24) return Buffer.from([(major << 5) | n]);
    if (n < 256) return Buffer.from([(major << 5) | 24, n]);
    const b = Buffer.alloc(3); b[0] = (major << 5) | 25; b.writeUInt16BE(n, 1); return b;
  };
  if (Number.isInteger(value)) return value >= 0 ? head(0, value) : head(1, -1 - value);
  if (Buffer.isBuffer(value)) return Buffer.concat([head(2, value.length), value]);
  if (typeof value === 'string') { const s = Buffer.from(value); return Buffer.concat([head(3, s.length), s]); }
  if (value instanceof Map) {
    return Buffer.concat([head(5, value.size), ...[...value].flatMap(([k, v]) => [cbor(k), cbor(v)])]);
  }
  throw new Error('Unsupported CBOR value');
}

export function softAuthenticator({ rpID = 'jamesblair.me', origin = 'https://www.jamesblair.me' } = {}) {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const credentialId = randomBytes(32);
  let counter = 0;
  const flags = 0x01 | 0x04 | 0x08 | 0x10; // present, verified, backup eligible, backed up

  function clientData(type, challenge, from = origin) {
    return Buffer.from(JSON.stringify({ type, challenge, origin: from, crossOrigin: false }));
  }
  function authData(extra) {
    const head = Buffer.alloc(37);
    sha256(rpID).copy(head, 0);
    head[32] = flags | (extra ? 0x40 : 0);
    head.writeUInt32BE(counter, 33);
    return extra ? Buffer.concat([head, extra]) : head;
  }

  return {
    id: b64(credentialId),
    register(options, from) {
      const coseKey = cbor(new Map([[1, 2], [3, -7], [-1, 1],
        [-2, Buffer.from(jwk.x, 'base64url')], [-3, Buffer.from(jwk.y, 'base64url')]]));
      const length = Buffer.alloc(2); length.writeUInt16BE(credentialId.length);
      const data = authData(Buffer.concat([Buffer.alloc(16), length, credentialId, coseKey]));
      const attestationObject = cbor(new Map([['fmt', 'none'], ['attStmt', new Map()], ['authData', data]]));
      return { id: b64(credentialId), rawId: b64(credentialId), type: 'public-key', clientExtensionResults: {},
        response: { clientDataJSON: b64(clientData('webauthn.create', options.challenge, from)),
          attestationObject: b64(attestationObject), transports: ['internal', 'hybrid'] } };
    },
    signIn(options, from) {
      counter += 1;
      const data = authData();
      const client = clientData('webauthn.get', options.challenge, from);
      const signer = createSign('SHA256');
      signer.update(Buffer.concat([data, sha256(client)]));
      return { id: b64(credentialId), rawId: b64(credentialId), type: 'public-key', clientExtensionResults: {},
        response: { clientDataJSON: b64(client), authenticatorData: b64(data), signature: b64(signer.sign(privateKey)),
          userHandle: b64(Buffer.from('jamesblair.me-admin')) } };
    },
  };
}
