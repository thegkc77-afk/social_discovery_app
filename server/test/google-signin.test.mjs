import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { once } from 'node:events';
import { createSign } from 'node:crypto';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';

// The throwaway key and certificate in fixtures/ (PEM text in .txt files, so the
// repo's *.pem ignore rule does not hide them) exist for this test only. They
// stand in for the certificates Google publishes for a Firebase project, so the
// server can be exercised end to end without a real Google account.
const fixtures = fileURLToPath(new URL('./fixtures/', import.meta.url));
const certPem = await readFile(path.join(fixtures, 'firebase-test-cert.txt'), 'utf8');
const keyPem = await readFile(path.join(fixtures, 'firebase-test-key.txt'), 'utf8');
const KID = 'vibematch-test-key';
const PROJECT = 'vibematch-36fb9';

function base64url(value) {
  return Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');
}

function signToken(claims, { kid = KID, key = keyPem } = {}) {
  const header = base64url({ alg: 'RS256', kid, typ: 'JWT' });
  const payload = base64url(claims);
  const signature = createSign('RSA-SHA256').update(`${header}.${payload}`).sign(key);
  return `${header}.${payload}.${signature.toString('base64url')}`;
}

function claims(overrides = {}) {
  const now = Math.floor(Date.now() / 1000);
  return {
    iss: `https://securetoken.google.com/${PROJECT}`,
    aud: PROJECT,
    auth_time: now - 5,
    iat: now - 5,
    exp: now + 3600,
    sub: 'firebase-uid-123',
    email: 'google.user@vibematch.example',
    email_verified: true,
    name: 'Google User',
    picture: 'https://example.test/photo.png',
    firebase: { sign_in_provider: 'google.com', identities: {} },
    ...overrides,
  };
}

async function freePort() {
  const socket = createNetServer();
  socket.listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const port = socket.address().port;
  await new Promise((done) => socket.close(done));
  return port;
}

test('Google sign-in verifies the Firebase token and issues the normal session', async (t) => {
  const certServer = createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    res.setHeader('cache-control', 'public, max-age=300');
    res.end(JSON.stringify({ [KID]: certPem }));
  });
  certServer.listen(0, '127.0.0.1');
  await once(certServer, 'listening');
  const certUrl = `http://127.0.0.1:${certServer.address().port}/certs`;

  const temp = await mkdtemp(path.join(tmpdir(), 'vibematch-google-'));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, ['dist/index.js'], {
    cwd: fileURLToPath(new URL('../', import.meta.url)),
    env: {
      ...process.env,
      NODE_ENV: 'test',
      PORT: String(port),
      VIBEMATCH_DB_PATH: path.join(temp, 'google.db'),
      JWT_SECRET: 'test-only-secret-that-is-long-enough-to-pass',
      FIREBASE_PROJECT_ID: PROJECT,
      FIREBASE_CERT_URL: certUrl,
      EMAIL_USER: '',
      EMAIL_PASS: '',
      SUPABASE_URL: '',
      SUPABASE_SERVICE_ROLE_KEY: '',
      SUPABASE_ANON_KEY: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  for (const stream of [server.stdout, server.stderr]) {
    stream.on('data', (data) => { logs = (logs + data).slice(-8000); });
  }
  t.after(async () => {
    if (server.exitCode === null) { server.kill(); await once(server, 'exit'); }
    await new Promise((done) => certServer.close(done));
    await rm(temp, { recursive: true, force: true });
  });

  let ready = false;
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(base + '/api/health'); if (r.ok) { ready = true; break; } } catch {}
    if (server.exitCode !== null) break;
    await wait(75);
  }
  assert.ok(ready, logs);

  const post = async (body) => {
    const res = await fetch(base + '/api/auth/google', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };

  const first = await post({ idToken: signToken(claims()), acceptedTerms: true });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.success, true);
  assert.equal(first.body.isNewUser, true);
  assert.equal(first.body.user.email, 'google.user@vibematch.example');
  assert.equal(first.body.user.name, 'Google User');
  assert.ok(first.body.token);
  assert.equal(first.body.user.passwordHash, undefined);

  const me = await fetch(base + '/api/auth/me', { headers: { Authorization: 'Bearer ' + first.body.token } });
  assert.equal(me.status, 200);
  assert.equal((await me.json()).user.email, 'google.user@vibematch.example');

  const second = await post({ idToken: signToken(claims()), acceptedTerms: true });
  assert.equal(second.status, 200);
  assert.equal(second.body.isNewUser, false);
  assert.equal(second.body.user.id, first.body.user.id);

  const withoutTerms = await post({ idToken: signToken(claims({ email: 'no.terms@vibematch.example', sub: 'uid-2' })) });
  assert.equal(withoutTerms.status, 400);
  assert.equal(withoutTerms.body.code, 'TERMS_REQUIRED');

  const wrongAudience = await post({ idToken: signToken(claims({ aud: 'someone-elses-project' })), acceptedTerms: true });
  assert.equal(wrongAudience.status, 401);

  const expired = await post({ idToken: signToken(claims({ exp: Math.floor(Date.now() / 1000) - 600 })), acceptedTerms: true });
  assert.equal(expired.status, 401);

  const [header, , signature] = signToken(claims()).split('.');
  const tamperedPayload = base64url(claims({ email: 'attacker@vibematch.example' }));
  const tampered = await post({ idToken: `${header}.${tamperedPayload}.${signature}`, acceptedTerms: true });
  assert.equal(tampered.status, 401);

  const unknownKey = await post({ idToken: signToken(claims(), { kid: 'not-a-google-key' }), acceptedTerms: true });
  assert.equal(unknownKey.status, 401);

  const noToken = await post({ acceptedTerms: true });
  assert.equal(noToken.status, 400);
  assert.match(noToken.body.message, /token is required/i);
});
