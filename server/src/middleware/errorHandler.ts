import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import { AppError } from '../errors/AppError.js';

function hasStatus(error: unknown, status: number): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'status' in error &&
    error.status === status
  );
}

export const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
  if (error instanceof ZodError) {
    res.status(400).json({
      error: 'Validation failed',
      details: error.flatten(),
    });
    return;
  }

  if (error instanceof SyntaxError && hasStatus(error, 400)) {
    res.status(400).json({ error: 'Malformed JSON' });
    return;
  }

  if (error instanceof AppError) {
    res.status(error.status).json({ error: error.message });
    return;
  }

  if (hasStatus(error, 413)) {
    res.status(413).json({ error: 'Request body too large' });
    return;
  }

  console.error('Unhandled request error:', error);
  res.status(500).json({ error: 'Internal server error' });
};
