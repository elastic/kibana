/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AuthTypeDef, ConnectorSpec } from '@kbn/connector-specs';
import { authTypeUsesRelay, getAuthModeForAuthTypeId } from '@kbn/connector-specs';

/** An auth type of the declarative spec, with the defaults and flags the connector gives it. */
export type AuthEntry =
  | string
  | {
      type: string;
      defaults: Record<string, unknown>;
      overrides?: { label?: string; meta?: Record<string, Record<string, unknown>> };
      [flag: string]: unknown;
    };

export const authTypeOf = (entry: AuthEntry): string =>
  typeof entry === 'string' ? entry : entry.type;

const FLAGS = ['isRecommended', 'isLegacy', 'isExperimental', 'supportsSandbox'] as const;

const toEntry = (type: string | AuthTypeDef): AuthEntry => {
  if (typeof type === 'string') {
    return type;
  }
  const entry: Exclude<AuthEntry, string> = { type: type.type, defaults: type.defaults ?? {} };
  for (const flag of FLAGS) {
    if (type[flag] !== undefined) {
      entry[flag] = type[flag];
    }
  }
  const { overrides } = type;
  if (overrides && (overrides.label || overrides.meta)) {
    entry.overrides = {
      ...(overrides.label && { label: overrides.label }),
      ...(overrides.meta && { meta: structuredClone(overrides.meta) }),
    };
  }
  return entry;
};

/** The connector's auth types a declarative spec can use: shared credentials, and no relay. */
export const usableAuth = (spec: ConnectorSpec): AuthEntry[] =>
  (spec.auth?.types ?? [])
    .filter((type) => {
      const id = typeof type === 'string' ? type : type.type;
      return getAuthModeForAuthTypeId(id) === 'shared' && !authTypeUsesRelay(id);
    })
    .map(toEntry);
