import http from 'http';
import { ENV } from './config/env.js';
import { createApp } from './app.js';
import { initSocketIO } from './socket/index.js';
import { ensureSchema } from './db/schema.js';
import { getSenderAddress, isEmailConfigured, verifyEmailTransporter } from './services/email.service.js';

const app = createApp();
const server = http.createServer(app);

// Long-lived host (local dev, a container): Socket.IO needs a real HTTP server,
// which a serverless function does not have.
initSocketIO(server, ENV.CLIENT_ORIGIN);

server.listen(ENV.PORT, '0.0.0.0', () => {
  console.log(`🚀 VibeMatch Server running on http://0.0.0.0:${ENV.PORT}`);

  if (isEmailConfigured()) {
    verifyEmailTransporter().then((result) => {
      if (result.ok) {
        console.log(`✅ [EmailService] SMTP ready via ${ENV.SMTP_HOST}:${ENV.SMTP_PORT}. Login codes are sent as ${getSenderAddress()}.`);
      } else {
        console.warn(`⚠️  [EmailService] SMTP verification failed via ${ENV.SMTP_HOST}:${ENV.SMTP_PORT}: ${result.error}`);
      }
    });
  } else {
    console.log('⚠️  [EmailService] EMAIL_USER/EMAIL_PASS not configured in server/.env');
  }

  if (!ENV.DATABASE_URL) {
    console.warn('⚠️  [Database] DATABASE_URL is not set; calls that touch data will fail.');
    return;
  }
  ensureSchema()
    .then(() => console.log('✅ [Database] Postgres schema ready'))
    .catch((error) => console.error('❌ [Database] schema setup failed:', error?.message || error));
});
