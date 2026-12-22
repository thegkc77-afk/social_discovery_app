# Chat over HTTP (serverless deployments)

Vercel Functions cannot hold a Socket.IO connection open, so the API also
serves chat over plain HTTP. Both paths share the same rules: the caller must
be a member of an active match, neither side may have blocked the other, and a
repeated `clientMessageId` returns the message that already exists.

## Send

```
POST /api/matches/:matchId/messages
Authorization: Bearer <jwt>
{ "content": "hey", "clientMessageId": "optional-8-100-chars" }
```

201 returns the stored message, including its `seq` cursor. 403 means the
conversation is not available (not a member, blocked, or match ended). 429
means more than 40 messages in a minute. A retry with the same
`clientMessageId` is safe and never double-sends or double-notifies.

## Read and poll

```
GET /api/matches/:matchId/messages              -> { data: [...], cursor, meetups }
GET /api/matches/:matchId/messages?afterSeq=12  -> { data: [...newer], cursor }
```

`cursor` is the `seq` of the newest message returned. Poll with the last cursor
you saw; an empty `data` means nothing new and the cursor stays where it was.
Poll every 3-5 seconds while the chat screen is open, and always fetch once
without `afterSeq` when the screen opens so history is complete.

## Notifications

A stored message notifies the recipient through Expo push (`newMatches` for the
first message in a match, `newMessages` after that), honouring the switches in
`/api/notifications/prefs`. A retried send does not notify twice.

## What the app still needs

`client/src/services/socket.ts` and `client/src/app/chats/[id].tsx` still use
Socket.IO. To run chat on Vercel they need to fall back to these endpoints when
the socket is not connected. On a long-lived host (Render, local) the socket
path still works unchanged.
