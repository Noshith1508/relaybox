import { Router } from 'express';
import { query } from '../db/pool.js';

export const healthRouter = Router();

healthRouter.get('/health', async (_req, res) => {
  await query('SELECT 1');
  res.json({ status: 'ok', db: 'connected' });
});
