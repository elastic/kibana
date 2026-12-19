/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { NOTIFICATION_NAMESPACES } from './notification_registry_utils';

/**
 * Namespaces the user has turned off, stored in `core.userStorage`.
 * An empty list means every registered namespace stays enabled.
 */
export const DISABLED_NAMESPACES_KEY = 'notificationCenter:disabledNamespaces';

/** Caps the stored list. Always at least as large as the registry. */
export const MAX_DISABLED_NAMESPACES = Math.max(32, NOTIFICATION_NAMESPACES.length);

const knownNamespaces: ReadonlySet<string> = new Set(NOTIFICATION_NAMESPACES);

/** Registered namespace ids the user disabled. Unknown ids are dropped. */
export const disabledNamespacesSchema = lazySchema(() =>
  z
    .array(z.string().max(64))
    .max(MAX_DISABLED_NAMESPACES)
    .transform((ids) => {
      const unique: string[] = [];
      for (const id of ids) {
        if (knownNamespaces.has(id) && !unique.includes(id)) {
          unique.push(id);
        }
      }
      return unique;
    })
);

export type DisabledNamespaces = z.infer<typeof disabledNamespacesSchema>;
