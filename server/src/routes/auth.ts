import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import type { QueryResultRow } from 'pg';
import { z } from 'zod';
import { env } from '../config/env.js';
import { query } from '../db/pool.js';
import { AppError } from '../errors/AppError.js';
import { requireAuth } from '../middleware/auth.js';

interface PublicUserRow extends QueryResultRow {
  id: string;
  email: string;
  name: string;
  created_at: Date;
}

interface UserRow extends PublicUserRow {
  password_hash: string;
}

const registerSchema = z.object({
  email: z.string().trim().email().max(320),
  password: z.string().min(8).max(128).refine(
    (password) => Buffer.byteLength(password, 'utf8') <= 72,
    'Password must be at most 72 UTF-8 bytes',
  ),
  name: z.string().trim().min(1).max(100).optional(),
});

const loginSchema = z.object({
  email: z.string().trim().email().max(320),
  password: z.string().min(1).max(128).refine(
    (password) => Buffer.byteLength(password, 'utf8') <= 72,
    'Password must be at most 72 UTF-8 bytes',
  ),
});

export const authRouter = Router();

function createToken(user: Pick<UserRow, 'id' | 'email' | 'name'>): string {
  return jwt.sign(
    { email: user.email, name: user.name },
    env.JWT_SECRET,
    { subject: user.id, expiresIn: '7d' },
  );
}

function publicUser(user: PublicUserRow) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    createdAt: user.created_at.toISOString(),
  };
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === '23505'
  );
}

authRouter.post('/register', async (req, res) => {
  const input = registerSchema.parse(req.body);
  const email = input.email.toLowerCase();
  const name = input.name ?? email.split('@')[0];
  const passwordHash = await bcrypt.hash(input.password, 12);

  let user: UserRow;
  try {
    const result = await query<UserRow>(
      `INSERT INTO users (email, name, password_hash)
       VALUES ($1, $2, $3)
       RETURNING id, email, name, password_hash, created_at`,
      [email, name, passwordHash],
    );
    user = result.rows[0];
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new AppError('An account with this email already exists.', 409);
    }
    throw error;
  }

  res.status(201).json({
    user: publicUser(user),
    token: createToken(user),
  });
});

authRouter.post('/login', async (req, res) => {
  const input = loginSchema.parse(req.body);
  const result = await query<UserRow>(
    `SELECT id, email, name, password_hash, created_at
     FROM users
     WHERE email = $1`,
    [input.email.toLowerCase()],
  );
  const user = result.rows[0];

  if (!user || !(await bcrypt.compare(input.password, user.password_hash))) {
    res.status(401).json({ error: 'Invalid email or password' });
    return;
  }

  res.json({
    user: publicUser(user),
    token: createToken(user),
  });
});

authRouter.get('/me', requireAuth, async (req, res) => {
  const result = await query<PublicUserRow>(
    'SELECT id, email, name, created_at FROM users WHERE id = $1',
    [req.user!.id],
  );
  const user = result.rows[0];

  if (!user) {
    throw new AppError('User not found.', 404);
  }

  res.json({ user: publicUser(user) });
});
