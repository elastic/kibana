/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { vi } from 'vitest';

/**
 * Pin moment-timezone's guessed and default timezone to America/New_York so
 * tests remain deterministic regardless of the host machine's timezone.
 */
vi.mock('moment-timezone', async (importOriginal) => {
  const original = await importOriginal<{
    default?: { tz: { guess: () => string; setDefault: (tz: string) => void } };
    tz?: { guess: () => string; setDefault: (tz: string) => void };
  }>();
  const moment = original.default ?? original;
  if (moment && 'tz' in moment && moment.tz) {
    moment.tz.guess = () => 'America/New_York';
    moment.tz.setDefault('America/New_York');
  }
  return { ...original, default: moment };
});
