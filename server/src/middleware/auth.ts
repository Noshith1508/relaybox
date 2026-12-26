import type { NextFunction, Request, Response } from 'express';
import jwt, { type JwtPayload } from 'jsonwebtoken';
import { z } from 'zod';
import { env } from '../config/env.js';

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}

const tokenPayloadSchema = z.object({
  id: z.string().min(1),
  email: z.string().email(),
  name: z.string().min(1),
});

function userFromToken(token: string): AuthenticatedUser | null {
  let verified: string | JwtPayload;
  try {
    verified = jwt.verify(token, env.JWT_SECRET);
  } catch {
    return null;
  }

  if (typeof verified === 'string') {
    return null;
  }

  const result = tokenPayloadSchema.safeParse({
    id: verified.sub,
    email: verified.email,
    name: verified.name,
  });

  if (!result.success) {
    return null;
  }

  return result.data;
}

function authenticate(
  req: Request,
  res: Response,
  next: NextFunction,
  token: string | undefined,
): void {
  const user = token ? userFromToken(token) : null;
  if (!user) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }

  req.user = user;
  next();
}

export function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const match = req.header('authorization')?.match(/^Bearer\s+(.+)$/i);
  authenticate(req, res, next, match?.[1]);
}

export function requireStreamAuth(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const match = req.header('authorization')?.match(/^Bearer\s+(.+)$/i);
  const queryToken = typeof req.query.token === 'string'
    ? req.query.token
    : undefined;
  authenticate(req, res, next, match?.[1] ?? queryToken);
}
