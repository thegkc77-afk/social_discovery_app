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

check('message responses carry no meetups any more', !('meetups' in (fresh.json || {})), `keys=${Object.keys(fresh.json || {}).join(',')}`);

// --- starting a conversation over HTTP ------------------------------------
// Without a socket the app has no way to create a match on its first message,
// so it asks for one first. Since the heart became a like, that request needs a
// mutual like behind it.
const dave = await makeUser('Dave', 'dave@example.com', 25.6005, 85.1005);
const daveToken = generateToken(dave);

const tooSoon = await call('POST', `/api/matches/with/${dave}`, aliceToken);
check('a chat cannot open before a mutual like', tooSoon.status === 403, `status=${tooSoon.status}`);

const selfLike = await call('POST', `/api/likes/${alice}`, aliceToken);
check('you cannot like yourself', selfLike.status === 400, `status=${selfLike.status}`);

const likeOne = await call('POST', `/api/likes/${dave}`, aliceToken);
check('a one-way like is stored and is not a match', likeOne.status === 200 && likeOne.json?.data?.matched === false, `status=${likeOne.status} body=${JSON.stringify(likeOne.json).slice(0, 120)}`);

const likeAgain = await call('POST', `/api/likes/${dave}`, aliceToken);
check('a duplicate like does not match twice', likeAgain.status === 200 && likeAgain.json?.data?.matched === false, `status=${likeAgain.status}`);

const daveIncoming = await call('GET', '/api/likes/incoming', daveToken);
check('the liked person sees who liked them', Array.isArray(daveIncoming.json?.data) && daveIncoming.json.data.some((entry) => entry.id === alice), `count=${daveIncoming.json?.data?.length}`);

const daveNotifications = await call('GET', '/api/notifications', daveToken);
check('the like shows in the notification list', Array.isArray(daveNotifications.json?.data) && daveNotifications.json.data.some((item) => item.type === 'like' && item.actorId === alice), `unread=${daveNotifications.json?.unreadCount}`);
check('the like counts as unread', daveNotifications.json?.unreadCount > 0, `unread=${daveNotifications.json?.unreadCount}`);

const markedRead = await call('POST', '/api/notifications/read', daveToken, {});
check('notifications can be marked read', markedRead.status === 200 && markedRead.json?.data?.unreadCount === 0, `unread=${markedRead.json?.data?.unreadCount}`);

const likeBack = await call('POST', `/api/likes/${alice}`, daveToken);
check('liking back creates the match', likeBack.status === 200 && likeBack.json?.data?.matched === true && typeof likeBack.json?.data?.matchId === 'string', `status=${likeBack.status} body=${JSON.stringify(likeBack.json).slice(0, 160)}`);

const started = await call('POST', `/api/matches/with/${dave}`, aliceToken);
check('POST /matches/with reuses the mutual-like match', started.status === 200 && started.json?.data?.matchId === likeBack.json?.data?.matchId, `status=${started.status}`);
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

// --- Talk Now: quiet topic, then a match found by polling ------------------
const carol = await makeUser('Carol', 'carol@example.com', 25.6002, 85.1002);
const carolToken = generateToken(carol);
const carolJoin = await call('POST', '/api/talk-now/join', carolToken, { topic: 'Gaming' });
check('joining with nobody waiting says so plainly', carolJoin.status === 200 && carolJoin.json?.matched === false && Array.isArray(carolJoin.json?.data?.availableTopics) && carolJoin.json.data.availableTopics.length === 0, `body=${JSON.stringify(carolJoin.json).slice(0, 200)}`);

const daveJoin = await call('POST', '/api/talk-now/join', daveToken, { topic: 'Gaming' });
check('someone joining the same topic matches the waiting user', daveJoin.json?.matched === true && typeof daveJoin.json?.match?.matchId === 'string', `body=${JSON.stringify(daveJoin.json).slice(0, 200)}`);

const carolStatus = await call('GET', '/api/talk-now/status', carolToken);
check('the waiting user learns about the match by polling', carolStatus.json?.data?.matched?.matchId === daveJoin.json?.match?.matchId, `body=${JSON.stringify(carolStatus.json).slice(0, 200)}`);

const carolAck = await call('POST', '/api/talk-now/ack', carolToken, {});
check('acknowledging the match clears it', carolAck.status === 200 && carolAck.json?.data?.acknowledged === true);
const carolAfter = await call('GET', '/api/talk-now/status', carolToken);
check('a seen match is not shown again', !carolAfter.json?.data?.matched, `body=${JSON.stringify(carolAfter.json).slice(0, 160)}`);

const erin = await makeUser('Erin', 'erin@example.com', 25.6003, 85.1003);
const erinJoin = await call('POST', '/api/talk-now/join', generateToken(erin), { topic: 'Music' });
check('waiting on a quiet topic keeps the search open', erinJoin.json?.matched === false && typeof erinJoin.json?.data?.expiresAt === 'string');

const frank = await makeUser('Frank', 'frank@example.com', 25.6004, 85.1004);
const frankJoin = await call('POST', '/api/talk-now/join', generateToken(frank), { topic: 'General' });
check('General Talk matches anyone eligible who is waiting', frankJoin.json?.matched === true && frankJoin.json?.match?.topic === 'General', `body=${JSON.stringify(frankJoin.json).slice(0, 200)}`);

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
