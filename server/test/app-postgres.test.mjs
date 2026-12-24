// End-to-end check: the compiled server, its real `pg` pool and the schema,
// against PGlite exposed over the Postgres wire protocol. Proves the app boots
// and serves traffic on Postgres without a Neon account.
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import http from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';

const PORT = 55432;
const db = new PGlite();
const server = new PGLiteSocketServer({ db, port: PORT });
await server.start();

process.env.DATABASE_URL = `postgres://postgres:postgres@127.0.0.1:${PORT}/postgres`;
process.env.DATABASE_SSL = 'false';
process.env.JWT_SECRET = randomBytes(48).toString('hex');
process.env.PORT = '0';

const { createApp } = await import('../dist/app.js');
const { db: store } = await import('../dist/db/store.js');
const { generateToken } = await import('../dist/middleware/auth.js');

const app = createApp();
const httpServer = http.createServer(app);
await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${httpServer.address().port}`;

const checks = [];
const check = (name, ok, extra = '') => checks.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);

const health = await fetch(`${base}/api/health`);
const healthBody = await health.json();
check('health reports postgres', health.status === 200 && healthBody.database === 'postgres', JSON.stringify(healthBody));

const id = randomUUID();
const now = new Date().toISOString();
await store.createUser({
  id,
  name: 'Gautam',
  email: 'g@example.com',
  passwordHash: 'x',
  dateOfBirth: '2007-12-10',
  gender: 'male',
  bio: '',
  occupation: '',
  education: '',
  relationshipGoal: '',
  avatar: '',
  photos: [],
  interests: ['music', 'movies', 'books'],
  intents: ['dating'],
  isVerified: false,
  accountStatus: 'active',
  createdAt: now,
  updatedAt: now,
});
const found = await store.findUserById(id);
check('store writes and reads a user', found?.email === 'g@example.com', found ? `interests=${found.interests.length}` : 'not found');

const token = generateToken(id);
const profile = await fetch(`${base}/api/profile`, { headers: { Authorization: `Bearer ${token}` } });
const profileBody = await profile.json();
check(
  'authenticated request reaches the database',
  profile.status === 200 && profileBody?.data?.email === 'g@example.com',
  `status=${profile.status} email=${profileBody?.data?.email}`
);

const badToken = await fetch(`${base}/api/profile`, { headers: { Authorization: 'Bearer nope' } });
check('bad token is rejected', badToken.status === 401);

const otp = await fetch(`${base}/api/auth/send-email-otp`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: 'g@example.com' }),
});
check('otp endpoint responds without crashing', [200, 429, 503].includes(otp.status), `status=${otp.status}`);

const deleted = await store.deleteAccount(id);
check('account delete cascades', deleted === true && !(await store.findUserById(id)));

console.log(checks.join('\n'));
const failed = checks.filter((c) => c.startsWith('FAIL'));
console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`);

await new Promise((resolve) => httpServer.close(resolve));
await server.stop();
process.exit(failed.length ? 1 : 0);
