(function (global) {
  const Platform = global.KurdishPlatform || {};

  function toHex(buffer) {
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    let hex = '';
    for (let i = 0; i < bytes.length; i++) {
      hex += bytes[i].toString(16).padStart(2, '0');
    }
    return hex;
  }

  function randomNonce() {
    const bytes = new Uint8Array(16);
    global.crypto.getRandomValues(bytes);
    return toHex(bytes);
  }

  async function sha256Hex(text) {
    const encoded = new TextEncoder().encode(text ?? '');
    const digest = await global.crypto.subtle.digest('SHA-256', encoded);
    return toHex(digest);
  }

  async function hmacSha256Hex(secret, message) {
    const key = await global.crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );
    const signature = await global.crypto.subtle.sign(
      'HMAC',
      key,
      new TextEncoder().encode(message)
    );
    return toHex(signature);
  }

  async function signRequest({ secret, timestamp, nonce, method, path, body }) {
    const normalizedPath = '/' + String(path || '').replace(/^\/+/, '');
    const bodyHash = await sha256Hex(body ?? '');
    const payload = [
      String(timestamp),
      String(nonce),
      String(method || 'GET').toUpperCase(),
      normalizedPath,
      bodyHash,
    ].join('\n');
    return hmacSha256Hex(secret, payload);
  }

  Platform.toHex = toHex;
  Platform.randomNonce = randomNonce;
  Platform.sha256Hex = sha256Hex;
  Platform.hmacSha256Hex = hmacSha256Hex;
  Platform.signRequest = signRequest;

  global.KurdishPlatform = Platform;
})(typeof self !== 'undefined' ? self : globalThis);
