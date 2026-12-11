/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';

const tokenBudgetsSchema = lazySchema(() =>
  z.record(z.string().min(1), z.number().int().positive())
);

export type TokenBudgetsSettingValue = string | Record<string, number> | undefined;

/**
 * Parses the `genAiSettings:dailyTokenBudgets` setting into a map of budget key to daily token
 * limit. The setting is a JSON setting, so it can be stored either as a string or as an object.
 */
export const parseTokenBudgets = (value: TokenBudgetsSettingValue): Map<string, number> => {
  if (value === undefined || value === '') {
    return new Map();
  }
  const parsed = tokenBudgetsSchema.parse(typeof value === 'string' ? JSON.parse(value) : value);
  return new Map(Object.entries(parsed));
};
