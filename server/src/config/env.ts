import 'dotenv/config';
import { z } from 'zod';

const clientOriginSchema = z.string().min(1).transform((input, context) => {
  const candidates = input.split(',').map((origin) => origin.trim());
  if (candidates.length === 1 && candidates[0] === '*') {
    return '*';
  }
  if (candidates.some((origin) => !origin || origin === '*')) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'CLIENT_ORIGIN must be * or a comma-separated list of origins.',
    });
    return z.NEVER;
  }

  const origins: string[] = [];
  for (const candidate of candidates) {
    let parsed: URL;
    try {
      parsed = new URL(candidate);
    } catch {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Invalid CLIENT_ORIGIN: ${candidate}`,
      });
      return z.NEVER;
    }

    if (
      !['http:', 'https:'].includes(parsed.protocol) ||
      parsed.username !== '' ||
      parsed.password !== '' ||
      parsed.pathname !== '/' ||
      parsed.search !== '' ||
      parsed.hash !== ''
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: `CLIENT_ORIGIN must contain only an origin: ${candidate}`,
      });
      return z.NEVER;
    }
    origins.push(parsed.origin);
  }
  return [...new Set(origins)];
});

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().url().refine((value) => {
    const protocol = new URL(value).protocol;
    return protocol === 'postgres:' || protocol === 'postgresql:';
  }, 'DATABASE_URL must use postgres:// or postgresql://'),
  JWT_SECRET: z.string().min(16),
  CLIENT_ORIGIN: clientOriginSchema,
});

export const env = envSchema.parse(process.env);
