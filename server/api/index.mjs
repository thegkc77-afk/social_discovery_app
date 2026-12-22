// Vercel entry point. The project root is `server/`, so the function imports the
// compiled app from dist/. Socket.IO needs a long-lived HTTP server and is not
// attached here; chat realtime moves to its own service in a later step.
import app from '../dist/app.js';

export default app;
