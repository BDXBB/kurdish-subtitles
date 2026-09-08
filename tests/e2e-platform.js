const crypto = require('crypto');

const BASE = process.env.API_BASE || 'http://127.0.0.1:8081';

function sign(secret, timestamp, nonce, method, path, body) {
  const normalizedPath = '/' + String(path || '').replace(/^\/+/, '');
  const bodyHash = crypto.createHash('sha256').update(body || '', 'utf8').digest('hex');
  const payload = [String(timestamp), String(nonce), String(method).toUpperCase(), normalizedPath, bodyHash].join('\n');
  return crypto.createHmac('sha256', secret).update(payload, 'utf8').digest('hex');
}

async function request(method, path, { secret, installationId, client, data, badSignature } = {}) {
  const body = data === undefined ? '' : JSON.stringify(data);
  const headers = { Accept: 'application/json', 'Content-Type': 'application/json' };
  if (secret && installationId) {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const nonce = crypto.randomBytes(16).toString('hex');
    headers['X-Client'] = client;
    headers['X-Installation-Id'] = installationId;
    headers['X-Timestamp'] = timestamp;
    headers['X-Nonce'] = nonce;
    headers['X-Signature'] = badSignature
      ? 'deadbeef'
      : sign(secret, timestamp, nonce, method, path, body);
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
    data: { client, app_version: '2.3.0', os_name: client === 'android' ? 'android' : 'chromium' },
  });
  if (result.status >= 400 || !result.json.installation_id || !result.json.secret) {
    throw new Error(`${client} install failed: ${JSON.stringify(result)}`);
  }
  return result.json;
}

async function verifyClient(client) {
  const installed = await install(client);
  const creds = {
    client,
    installationId: installed.installation_id,
    secret: installed.secret,
  };

  const auth = await request('POST', '/api/v1/installations/authenticate', creds);
  if (auth.status !== 200 || auth.json.authenticated !== true) {
    throw new Error(`${client} authenticate failed: ${JSON.stringify(auth)}`);
  }

  const invalid = await request('GET', '/api/v1/version', { ...creds, badSignature: true });
  if (invalid.status !== 401) {
    throw new Error(`${client} invalid HMAC was not rejected: ${JSON.stringify(invalid)}`);
  }

  const version = await request('GET', '/api/v1/version', creds);
  if (version.status !== 200 || version.json.success !== true) {
    throw new Error(`${client} version failed: ${JSON.stringify(version)}`);
  }

  const config = await request('GET', '/api/v1/client/config', creds);
  if (config.status !== 200 || config.json.success !== true) {
    throw new Error(`${client} config failed: ${JSON.stringify(config)}`);
  }

  const models = await request('GET', '/api/v1/models', creds);
  if (models.status !== 200 || models.json.success !== true) {
    throw new Error(`${client} models failed: ${JSON.stringify(models)}`);
  }

  const chat = await request('POST', '/api/v1/chat', {
    ...creds,
    data: { messages: [{ role: 'user', content: 'Reply with the word ok' }] },
  });
  if (chat.status === 401) {
    throw new Error(`${client} chat HMAC rejected`);
  }

  const captions = await request('POST', '/api/v1/captions/resolve', {
    ...creds,
    data: { source: 'youtube', source_id: 'phase6-e2e', language: 'en' },
  });
  if (captions.status === 401) {
    throw new Error(`${client} captions HMAC rejected`);
  }

  const license = await request('GET', '/api/v1/license', creds);
  if (license.status !== 200) {
    throw new Error(`${client} license failed: ${JSON.stringify(license)}`);
  }
  if (license.json.licensed === true && !license.json.product_code) {
    throw new Error(`${client} licensed snapshot missing product`);
  }

  const billing = await request('POST', '/api/v1/billing/orders', {
    ...creds,
    data: { product_code: 'premium_monthly', amount: 1, currency: 'USD' },
  });
  if (billing.status === 201 || billing.status === 200) {
    if (Number(billing.json.amount) === 1) {
      throw new Error(`${client} billing accepted client-supplied amount`);
    }
  } else if (billing.status === 401) {
    throw new Error(`${client} billing HMAC rejected`);
  }

  const recover = await request('POST', '/api/v1/license/recover', {
    ...creds,
    data: { recovery_code: 'KT-0000-0000-0000-0000-0000-0000-0000-0000' },
  });
  if (recover.status === 409 && recover.json.error_code === 'seat_limit_reached') {
    throw new Error(`${client} recover auto-handled seat overflow`);
  }

  console.log(`${client}: install/HMAC/captions/AI/license/billing checks passed (chat=${chat.status}, captions=${captions.status}, billing=${billing.status}, recover=${recover.status})`);
}

async function main() {
  const health = await request('GET', '/api/v1/health');
  if (health.status !== 200 || health.json.success !== true) {
    throw new Error('health failed: ' + JSON.stringify(health));
  }
  await verifyClient('extension');
  await verifyClient('android');
  console.log('live API verification passed');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
