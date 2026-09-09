const crypto = require('crypto');

const BASE = process.env.API_BASE || 'http://127.0.0.1:8081';

function sign(secret, timestamp, nonce, method, path, body) {
  const normalizedPath = '/' + String(path || '').replace(/^\/+/, '');
  const bodyHash = crypto.createHash('sha256').update(body || '', 'utf8').digest('hex');
  const payload = [String(timestamp), String(nonce), String(method).toUpperCase(), normalizedPath, bodyHash].join('\n');
  return crypto.createHmac('sha256', secret).update(payload, 'utf8').digest('hex');
}

async function request(method, path, { secret, installationId, client, data, badSignature, timestamp, nonce } = {}) {
  const body = data === undefined ? '' : JSON.stringify(data);
  const headers = { Accept: 'application/json', 'Content-Type': 'application/json' };
  if (secret && installationId) {
    const ts = timestamp || String(Math.floor(Date.now() / 1000));
    const n = nonce || crypto.randomBytes(16).toString('hex');
    headers['X-Client'] = client;
    headers['X-Installation-Id'] = installationId;
    headers['X-Timestamp'] = ts;
    headers['X-Nonce'] = n;
    headers['X-Signature'] = badSignature ? 'deadbeef'.repeat(8) : sign(secret, ts, n, method, path, body);
  }
  const response = await fetch(BASE + path, {
    method,
    headers,
    body: method === 'GET' || body === '' ? undefined : body,
  });
  const json = await response.json().catch(() => ({}));
  return { status: response.status, json };
}

async function install(client) {
  const result = await request('POST', '/api/v1/installations', {
    data: { client, app_version: '2.3.3', os_name: client === 'android' ? 'android' : 'chromium' },
  });
  if (result.status >= 400 || !result.json.installation_id || !result.json.secret) {
    throw new Error(`${client} install failed: ${JSON.stringify(result)}`);
  }
  return result.json;
}

async function countInstallations() {
  // No admin API; use unique registration IDs tracked locally in this script only.
  return null;
}

async function verify401Handling(client) {
  const first = await install(client);
  const creds = { client, installationId: first.installation_id, secret: first.secret };

  const invalid = await request('POST', '/api/v1/installations/authenticate', { ...creds, badSignature: true });
  if (invalid.status !== 401 || invalid.json.error_code !== 'invalid_signature') {
    throw new Error(`${client} invalid signature should return error_code=invalid_signature`);
  }

  const stillValid = await request('POST', '/api/v1/installations/authenticate', creds);
  if (stillValid.status !== 200 || stillValid.json.authenticated !== true) {
    throw new Error(`${client} installation should survive invalid_signature without re-register`);
  }

  const unknown = await request('POST', '/api/v1/installations/authenticate', {
    ...creds,
    installationId: '01UNKNOWNINSTALL000000000000',
  });
  if (unknown.status !== 401 || unknown.json.error_code !== 'unknown_installation') {
    throw new Error(`${client} missing installation should return unknown_installation`);
  }

  const replacement = await install(client);
  if (replacement.installation_id === first.installation_id) {
    throw new Error(`${client} new registration should create a distinct installation id`);
  }

  console.log(`${client}: 401 reason codes verified (invalid_signature preserved, unknown_installation re-register allowed)`);
}

async function verifyLiveEndpoints(client) {
  const installed = await install(client);
  const creds = { client, installationId: installed.installation_id, secret: installed.secret };

  const models = await request('GET', '/api/v1/models', creds);
  const chat = await request('POST', '/api/v1/chat', {
    ...creds,
    data: { messages: [{ role: 'user', content: 'Reply with ok only' }] },
  });
  const captions = await request('POST', '/api/v1/captions/resolve', {
    ...creds,
    data: { source: 'youtube', source_id: 'dQw4w9WgXcQ', language: 'en' },
  });
  const billing = await request('POST', '/api/v1/billing/orders', {
    ...creds,
    data: { product_code: 'premium_monthly' },
  });
  const billingTamper = await request('POST', '/api/v1/billing/orders', {
    ...creds,
    data: { product_code: 'premium_monthly', amount: 1, currency: 'USD' },
  });

  console.log(`${client}: models=${models.status} chat=${chat.status} captions=${captions.status} billing=${billing.status}`);
  if (billingTamper.status === 201 && Number(billingTamper.json.amount) === 1) {
    throw new Error(`${client} billing accepted client-controlled amount`);
  }
  if (billingTamper.status === 201) {
    console.log(`${client}: billing ignored tampered amount (server amount=${billingTamper.json.amount}, currency=${billingTamper.json.currency})`);
  }
}

async function main() {
  const health = await request('GET', '/api/v1/health');
  if (health.status !== 200) throw new Error('health check failed');

  await verify401Handling('extension');
  await verify401Handling('android');
  await verifyLiveEndpoints('extension');
  await verifyLiveEndpoints('android');
  console.log('hardening auth verification passed');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
