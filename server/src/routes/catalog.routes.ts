import { Router, Request, Response } from 'express';
import { db } from '../db/store.js';

const router = Router();

router.get('/interests', async (_req: Request, res: Response) => {
  return res.json({
    success: true,
    data: await db.getInterests(),
  });
});

router.get('/intents', async (_req: Request, res: Response) => {
  return res.json({
    success: true,
    data: await db.getIntents(),
  });
});

export default router;

