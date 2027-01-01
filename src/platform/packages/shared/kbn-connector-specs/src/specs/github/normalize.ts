/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';

/** Accepts a missing value, and drops a value of an unexpected type instead of failing. */
export const tolerant = <T extends z.ZodType>(schema: T) => schema.nullish().catch(undefined);

/** A GitHub user object, of which only the login is read. */
export const RawUserSchema = lazySchema(() => z.looseObject({ login: tolerant(z.string()) }));

/** Removes the keys whose value is `undefined`. */
export const withoutUndefined = <T extends object>(value: T): T =>
  Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as T;
