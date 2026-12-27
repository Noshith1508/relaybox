import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { env } from './config/env.js';
import { AppError } from './errors/AppError.js';
import { errorHandler } from './middleware/errorHandler.js';
import { authRouter } from './routes/auth.js';
import { endpointsRouter } from './routes/endpoints.js';
import { healthRouter } from './routes/health.js';
import { replayRouter } from './routes/replay.js';
import { ingestWebhook } from './routes/webhooks.js';

export const app = express();

// Required on Render so express-rate-limit reads the real client IP
app.set('trust proxy', 1);

app.use(helmet());
app.use(cors({ origin: env.CLIENT_ORIGIN }));

app.all(
  '/hook/:slug',
  express.raw({ type: '*/*', limit: '100kb', inflate: false }),
  ingestWebhook,
);

app.use(express.json({ limit: '100kb' }));

app.use('/api/auth', rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
}));

// Lightweight keep-alive route (wakes Render without querying Neon)
app.get('/api/ping', (_req, res) => {
  res.status(200).json({ status: 'ok' });
});

app.use('/api', healthRouter);
app.use('/api/auth', authRouter);
app.use('/api/endpoints', endpointsRouter);
app.use('/api/requests', replayRouter);

app.use((_req, _res, next) => {
  next(new AppError('Not found.', 404));
});

app.use(errorHandler);