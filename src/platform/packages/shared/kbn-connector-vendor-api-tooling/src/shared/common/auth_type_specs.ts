/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { authTypeSpecs } from '@kbn/connector-specs/server';
import type { NormalizedAuthType } from '@kbn/connector-specs';

/** The id of an auth type entry, which a connector spec writes as a string or an object. */
export const authTypeIdOf = (entry: string | { readonly type: string }): string =>
  typeof entry === 'string' ? entry : entry.type;

/** Every auth type Kibana registers, with its server implementation. */
export const allAuthTypeSpecs = (): NormalizedAuthType[] => [
  ...new Map(
    Object.values(authTypeSpecs).flatMap((spec) =>
      'configure' in spec ? [[spec.id, spec as NormalizedAuthType] as const] : []
    )
  ).values(),
];

/** The auth type registered under `id`, as the actions plugin stores it. */
export const findAuthTypeSpec = (id: string): NormalizedAuthType | undefined =>
  allAuthTypeSpecs().find((spec) => spec.id === id);
