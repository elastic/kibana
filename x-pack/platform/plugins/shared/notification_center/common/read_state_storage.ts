/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, isoDateTime, lazySchema } from '@kbn/zod/v4';
import { notificationIdSchema } from './notification_schema';

/**
 * Per-user read state, stored in `core.userStorage`.
 * The server registers these keys. The UI plugin writes them when a user
 * marks a notification read, and the list route reads them to annotate `isRead`.
 */

/** Timestamp marker: notifications at or before it are read. */
export const READ_ALL_BEFORE_KEY = 'notificationCenter:readAllBefore';

/**
 * Timestamp marker: notifications at or before it have been seen (the bell was opened), so they
 * no longer light the bell dot. They stay unread in the list until clicked or cleared.
 */
export const SEEN_BEFORE_KEY = 'notificationCenter:seenBefore';

/**
 * Per-id read overrides keyed by `notification_id`.
 * Size limited by `MAX_OVERRIDES`. Mark-all-read clears this map.
 */
export const OVERRIDES_KEY = 'notificationCenter:overrides';

/**
 * userStorage doesn't allow null defaults, so this stands for an unset marker
 * until a user's first read replaces it.
 */
export const READ_ALL_BEFORE_DEFAULT = '1970-01-01T00:00:00.000Z';

/** Ceiling for the number of per-id read overrides. */
export const MAX_OVERRIDES = 500;

export const readAllBeforeSchema = lazySchema(() => isoDateTime());

/**
 * An override for one notification ID.
 * `read` records the explicit mark. `markedAt` is when it was written.
 */
export const readOverrideSchema = lazySchema(() =>
  z.object({ read: z.boolean(), markedAt: isoDateTime() }).strict()
);

export const overridesSchema = lazySchema(() =>
  z
    .record(notificationIdSchema, readOverrideSchema)
    .refine((overrides) => Object.keys(overrides).length <= MAX_OVERRIDES, {
      message: `Cannot exceed ${MAX_OVERRIDES} read overrides`,
    })
);

export type ReadOverride = z.infer<typeof readOverrideSchema>;
export type ReadOverrides = z.infer<typeof overridesSchema>;

/** Keep the newest MAX_OVERRIDES entries, dropping the oldest by `markedAt`. */
const boundOverrides = (overrides: ReadOverrides): ReadOverrides => {
  const entries = Object.entries(overrides);
  if (entries.length <= MAX_OVERRIDES) {
    return overrides;
  }
  return Object.fromEntries(
    entries
      .sort(([, a], [, b]) => Date.parse(a.markedAt) - Date.parse(b.markedAt))
      .slice(-MAX_OVERRIDES)
  );
};

/** Read-state map with `id` marked read at `markedAt`, bounded to `MAX_OVERRIDES`. */
export const withMarkedRead = (
  overrides: ReadOverrides,
  id: string,
  markedAt: string = new Date().toISOString()
): ReadOverrides => boundOverrides({ ...overrides, [id]: { read: true, markedAt } });
