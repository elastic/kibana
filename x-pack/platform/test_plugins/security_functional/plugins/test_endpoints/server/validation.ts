/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { boundedString, z, lazySchema } from '@kbn/zod';
import moment from 'moment';
import type { Duration } from 'moment';

const parseDuration = (value: string | number | Duration): Duration => {
  if (moment.isDuration(value)) {
    return value;
  }
  if (typeof value === 'string') {
    const match = /^(0|[1-9][0-9]*)(ms|s|m|h|d|w|M|y|Y)(.*)$/.exec(value);
    if (match) {
      const duration = moment.duration(
        parseInt(match[1], 10),
        match[2] as moment.unitOfTime.DurationConstructor
      );
      return match[3] ? duration.add(parseDuration(match[3])) : duration;
    }
    value = Number(value);
  }
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error('Invalid duration');
  }
  return moment.duration(value);
};

export const durationSchema = lazySchema(() =>
  z
    .union([
      boundedString({ maxLength: 256 }),
      z.number(),
      z.custom<Duration>((value) => moment.isDuration(value)),
    ])
    .transform((value, context) => {
      try {
        return parseDuration(value);
      } catch {
        context.addIssue({ code: 'custom', message: 'Invalid duration' });
        return z.NEVER;
      }
    })
);

export const numberSchema = lazySchema(() =>
  z
    .union([
      z.number(),
      boundedString
        .warn({ maxLength: 256, label: 'test_endpoints.number' })
        .regex(/^\s*[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?\s*$/i)
        .transform(Number),
    ])
    .pipe(z.number().min(Number.MIN_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER))
);

export const booleanSchema = lazySchema(() =>
  z.union([
    z.boolean(),
    boundedString
      .warn({ maxLength: 256, label: 'test_endpoints.boolean' })
      .regex(/^(true|false)$/i)
      .transform((value) => value.toLowerCase() === 'true'),
  ])
);
