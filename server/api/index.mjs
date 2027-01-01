// Vercel entry point. The project root is `server/`, so the function imports the
// compiled app from dist/. Socket.IO is not attached here: the socket server
// lives in src/index.ts, which runs on a long-lived host. See "Realtime on
// Vercel" in the root README for why, and what attaching it here would need.
import app from '../dist/app.js';

export default app;
