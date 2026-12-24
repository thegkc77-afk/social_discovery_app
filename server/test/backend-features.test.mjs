// End-to-end checks for the backend work that has to hold on a serverless
// deployment: HTTP chat (send + polling), reports, push token registration and
// account deletion. Runs the compiled app against PGlite over the Postgres
// wire protocol, so no Neon account is needed.
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import http from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';

const PORT = 55435;
const pg = new PGlite();
const pgServer = new PGLiteSocketServer({ db: pg, port: PORT });
await pgServer.start();

process.env.DATABASE_URL = `postgres://postgres:postgres@127.0.0.1:${PORT}/postgres`;
process.env.DATABASE_SSL = 'false';
process.env.JWT_SECRET = randomBytes(48).toString('hex');
process.env.PORT = '0';
// PGlite serves one connection at a time; the production pool talks to Neon.
process.env.PG_POOL_MAX = '1';

const app = (await import('../dist/app.js')).default;
const { db: store } = await import('../dist/db/store.js');
const { generateToken } = await import('../dist/middleware/auth.js');

const server = http.createServer(app);
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

// First request through the app creates the schema, exactly as on a cold start.
await fetch(`${base}/api/health`);

const checks = [];
const check = (name, ok, extra = '') => checks.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);

const stamp = new Date().toISOString();
async function makeUser(name, email, lat, lng) {
  const id = randomUUID();
  await store.createUser({
    id, name, email, passwordHash: 'x', dateOfBirth: '2000-01-01', gender: 'male',
    bio: '', occupation: '', education: '', relationshipGoal: '', avatar: '',
    photos: ['https://example.com/a.jpg', 'https://example.com/b.jpg'],
    interests: ['music', 'movies', 'books'], intents: ['dating'],
    isVerified: false, accountStatus: 'active', createdAt: stamp, updatedAt: stamp,
  });
  await store.setUserLocation(id, 'Patna', lat, lng);
  await store.markOnboardingFinished(id, stamp);
  return id;
}

const alice = await makeUser('Alice', 'alice@example.com', 25.6, 85.1);
const bob = await makeUser('Bob', 'bob@example.com', 25.601, 85.101);
const aliceToken = generateToken(alice);
const bobToken = generateToken(bob);

const call = async (method, path, token, body) => {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  let json = null;
  try { json = await res.json(); } catch { /* html or empty */ }
  return { status: res.status, json };
};

// --- chat over HTTP -------------------------------------------------------
const match = await store.createMatch(alice, bob, 'General');

const sent = await call('POST', `/api/matches/${match.id}/messages`, aliceToken, {
  content: 'hello from HTTP', clientMessageId: 'client-msg-0001',
});
check('POST message creates it', sent.status === 201 && sent.json?.data?.content === 'hello from HTTP', `status=${sent.status}`);

const retry = await call('POST', `/api/matches/${match.id}/messages`, aliceToken, {
  content: 'hello from HTTP', clientMessageId: 'client-msg-0001',
});
check('a retried send returns the same message', retry.json?.data?.id === sent.json?.data?.id, 'retryStatus=' + retry.status + ' body=' + JSON.stringify(retry.json).slice(0, 200));

const history = await call('GET', `/api/matches/${match.id}/messages`, bobToken);
check('the peer can read the history', history.status === 200 && history.json.data.length === 1, `count=${history.json?.data?.length}`);

const cursor = history.json.cursor;
check('history returns a cursor', Number.isFinite(cursor) && cursor > 0, `cursor=${cursor}`);

const emptyPoll = await call('GET', `/api/matches/${match.id}/messages?afterSeq=${cursor}`, bobToken);
check('polling with the latest cursor returns nothing new', emptyPoll.status === 200 && emptyPoll.json.data.length === 0);

const reply = await call('POST', `/api/matches/${match.id}/messages`, bobToken, { content: 'reply' });
check('the peer can send', reply.status === 201, 'status=' + reply.status + ' body=' + JSON.stringify(reply.json).slice(0, 200));
const fresh = await call('GET', `/api/matches/${match.id}/messages?afterSeq=${cursor}`, aliceToken);
check('polling returns only the new message', fresh.json?.data?.length === 1 && fresh.json.data[0].content === 'reply', JSON.stringify(fresh.json).slice(0, 300));
check('the new cursor moved forward', fresh.json.cursor > cursor, `cursor=${fresh.json.cursor}`);

const badPoll = await call('GET', `/api/matches/${match.id}/messages?afterSeq=-5`, aliceToken);
check('a bad cursor is rejected', badPoll.status === 400);

check('a poll also carries the meetups', Array.isArray(fresh.json?.meetups), `meetups=${typeof fresh.json?.meetups}`);

// --- starting a conversation over HTTP ------------------------------------
// Without a socket the app has no way to create a match on its first message,
// so it asks for one first and gets the existing match back if there is one.
const dave = await makeUser('Dave', 'dave@example.com', 25.6005, 85.1005);
const daveToken = generateToken(dave);
const started = await call('POST', `/api/matches/with/${dave}`, aliceToken);
check('POST /matches/with starts a conversation', started.status === 200 && typeof started.json?.data?.matchId === 'string', `status=${started.status} body=${JSON.stringify(started.json).slice(0, 160)}`);
const startedAgain = await call('POST', `/api/matches/with/${dave}`, aliceToken);
check('starting it twice reuses the match', startedAgain.json?.data?.matchId === started.json?.data?.matchId, `status=${startedAgain.status}`);
const selfStart = await call('POST', `/api/matches/with/${alice}`, aliceToken);
check('you cannot start a conversation with yourself', selfStart.status === 400, `status=${selfStart.status}`);
const daveSend = await call('POST', `/api/matches/${started.json?.data?.matchId}/messages`, daveToken, { content: 'hi from dave' });
check('the new conversation can be posted to', daveSend.status === 201, `status=${daveSend.status}`);

const emptySend = await call('POST', `/api/matches/${match.id}/messages`, aliceToken, { content: '   ' });
check('an empty message is rejected', emptySend.status === 400);

const stranger = await makeUser('Eve', 'eve@example.com', 25.6, 85.1);
const strangerSend = await call('POST', `/api/matches/${match.id}/messages`, generateToken(stranger), { content: 'hi' });
check('a non-member cannot post into the chat', strangerSend.status === 403, `status=${strangerSend.status}`);

// --- block stops chat -----------------------------------------------------
await call('POST', `/api/matches/${match.id}/block`, bobToken);
const afterBlock = await call('POST', `/api/matches/${match.id}/messages`, aliceToken, { content: 'still there?' });
check('blocking closes the conversation', afterBlock.status === 403, `status=${afterBlock.status}`);
await store.unblockUser(bob, alice);

// --- reports --------------------------------------------------------------
const reasons = await call('GET', '/api/reports/reasons', aliceToken);
check('report reasons are served', reasons.status === 200 && reasons.json.data.length >= 5);

const reported = await call('POST', '/api/reports', aliceToken, {
  targetUserId: bob, reason: 'spam', details: 'sends ads', messageId: sent.json.data.id,
});
check('a user and message can be reported', reported.status === 200 || reported.status === 201, `status=${reported.status}`);
check('the report is stored', (await store.getOpenReportCount()) >= 1);

const selfReport = await call('POST', '/api/reports', aliceToken, { targetUserId: alice, reason: 'spam' });
check('reporting yourself is rejected', selfReport.status === 400);

const badReason = await call('POST', '/api/reports', aliceToken, { targetUserId: bob, reason: 'not-a-reason' });
check('an unknown reason is rejected', badReason.status === 400);

// --- push notifications ---------------------------------------------------
const token = 'ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]';
const registered = await call('POST', '/api/notifications/token', aliceToken, { token, platform: 'android' });
check('an Expo push token registers', registered.status === 200);
check('the token is stored', (await store.getPushTokens(alice)).includes(token));

const prefs = await call('PUT', '/api/notifications/prefs', aliceToken, { newMessages: false });
check('notification preferences save', prefs.status === 200 && prefs.json.data.newMessages === false);

const badToken = await call('POST', '/api/notifications/token', aliceToken, { token: 'not-a-token' });
check('a malformed push token is rejected', badToken.status === 400);

const removed = await call('DELETE', '/api/notifications/token', aliceToken, { token });
check('a push token can be removed', removed.status === 200 && !(await store.getPushTokens(alice)).includes(token));

// --- account deletion -----------------------------------------------------
const deleted = await call('DELETE', '/api/profile/account', bobToken, { confirm: 'DELETE' });
check('the account deletes itself', deleted.status === 200, `status=${deleted.status}`);
check('the row is gone', !(await store.findUserById(bob)));
check('their messages go with it', (await store.getMessagesForMatch(match.id)).length === 0);
check('a deleted account can no longer authenticate', (await call('GET', '/api/profile', bobToken)).status === 401);

// --- public deletion request flow ----------------------------------------
const requested = await call('POST', '/delete-account', null, { email: 'alice@example.com' });
check('the public deletion request is accepted', requested.status === 200 || requested.status === 202 || requested.status === 503, `status=${requested.status}`);

console.log(checks.join('\n'));
const failed = checks.filter((c) => c.startsWith('FAIL'));
console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`);

await new Promise((resolve) => server.close(resolve));
await pgServer.stop();
process.exit(failed.length ? 1 : 0);
