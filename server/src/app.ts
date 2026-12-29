import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import { ENV } from './config/env.js';
import { allowsBrowserOrigin } from './config/browser-origin.js';
import { authMiddleware } from './middleware/auth.js';
import { requireCompleteOnboarding } from './services/onboarding.service.js';
import { isDatabaseReachable } from './db/pg.js';
import { ensureSchema } from './db/schema.js';

import authRoutes from './routes/auth.routes.js';
import profileRoutes from './routes/profile.routes.js';
import geoRoutes from './routes/geo.routes.js';
import catalogRoutes from './routes/catalog.routes.js';
import usersRoutes from './routes/users.routes.js';
import talkNowRoutes from './routes/talkNow.routes.js';
import matchesRoutes from './routes/matches.routes.js';
import socialRoutes from './routes/social.routes.js';
import reportsRoutes from './routes/reports.routes.js';
import likesRoutes from './routes/likes.routes.js';
import notificationsRoutes from './routes/notifications.routes.js';
import publicRoutes from './routes/public.routes.js';

/**
 * The HTTP API, with no listener and no socket server attached, so the same
 * app runs behind `server.listen` on a long-lived host and as a serverless
 * function on Vercel.
 */
export function createApp() {
  const app = express();

  // Behind a proxy every request arrives from the proxy's address. Trusting it
  // (one hop by default in deployment) is what makes req.ip the caller's address;
  // leave TRUST_PROXY unset when the API is reachable directly.
  if (ENV.TRUST_PROXY) app.set('trust proxy', ENV.TRUST_PROXY);

  app.use(
    cors({
      origin: (origin, done) => done(null, allowsBrowserOrigin(origin, ENV.CLIENT_ORIGIN)),
      allowedHeaders: ['Authorization', 'Content-Type'],
      exposedHeaders: ['Retry-After'],
    })
  );
  app.use(express.json());
  // The public account-deletion page posts a plain HTML form.
  app.use(express.urlencoded({ extended: false }));

  // Every deployment starts cold, and the schema has to exist before the first
  // query. ensureSchema() is memoised, so this costs one check per process.
  app.use(async (_req: Request, _res: Response, next: NextFunction) => {
    try {
      await ensureSchema();
      next();
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/health', async (_req: Request, res: Response) => {
    const reachable = await isDatabaseReachable();
    res.status(reachable ? 200 : 503).json({
      status: reachable ? 'ok' : 'database_unreachable',
      database: 'postgres',
      time: new Date().toISOString(),
    });
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/profile', profileRoutes);
  // Place lookup stays reachable during onboarding, so it is gated on a session
  // but not on a finished onboarding.
  app.use('/api/geo', authMiddleware, geoRoutes);
  app.use('/api', catalogRoutes);
  app.use('/api/users', authMiddleware, requireCompleteOnboarding, usersRoutes);
  app.use('/api/talk-now', authMiddleware, requireCompleteOnboarding, talkNowRoutes);
  app.use('/api/matches', authMiddleware, requireCompleteOnboarding, matchesRoutes);
  app.use('/api/social', authMiddleware, requireCompleteOnboarding, socialRoutes);
  app.use('/api/reports', authMiddleware, requireCompleteOnboarding, reportsRoutes);
  app.use('/api/likes', authMiddleware, requireCompleteOnboarding, likesRoutes);
  app.use('/api/notifications', authMiddleware, notificationsRoutes);

  // The root path is a human landing point, not an API route: answer it so a
  // browser sees what this service is instead of a bare 404.
  app.get('/', (_req: Request, res: Response) => {
    res.json({
      service: 'VibeMatch API',
      status: 'ok',
      health: '/api/health',
      source: 'https://github.com/thegkc77-afk/social_discovery_app',
    });
  });

  // Public pages: terms, privacy and account deletion. These must stay
  // reachable without a session so a locked-out user can still delete data.
  app.use('/', publicRoutes);

  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ success: false, message: 'API endpoint not found' });
  });

  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    const status = Number.isInteger(err?.status) && err.status >= 400 && err.status <= 599 ? err.status : 500;
    if (status >= 500) console.error('[ServerError]', { name: err?.name, code: err?.code, status });
    const message = status === 413 ? 'Request is too large'
      : status === 400 ? 'Invalid request'
      : status < 500 ? 'Request could not be processed' : 'Internal Server Error';
    res.status(status).json({ success: false, message });
  });

  return app;
}

// Vercel's Node builder also treats a file named app.ts as a server entry and
// requires a default export; exporting the app keeps that entry working and
// gives the function a single shared instance.
export default createApp();
