import { z } from 'zod';

export const createAccountSchema = z.object({
  name: z.string().min(1, 'name is required'),
  currency: z.string().length(3, 'currency must be a 3-letter code').toUpperCase().default('USD'),
  initialBalance: z.number().int().nonnegative().optional(),
});

export const transferSchema = z.object({
  fromAccountId: z.string().min(1),
  toAccountId: z.string().min(1),
  amount: z.number().int().positive('amount must be a positive integer in minor units'),
});
