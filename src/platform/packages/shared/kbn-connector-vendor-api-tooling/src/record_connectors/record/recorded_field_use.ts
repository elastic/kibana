/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { FieldUse } from '../contract/field_use';
import { FIELD_USE_KINDS } from '../contract/field_use';

/** `FieldUse` with sorted lists, as stored in reports. */
export interface RecordedFieldUse {
  readonly read: readonly string[];
  readonly copied: readonly string[];
  readonly returned: readonly string[];
  /** Containers a copy took that the result doesn't hold, e.g. overwritten keys; left out when none. */
  readonly dropped?: readonly string[];
  /** Fields of the JSON request bodies it sent, and query parameters as `?name`; left out when none. */
  readonly sent?: readonly string[];
  /** GraphQL only: the fields its queries select; left out when none. */
  readonly selected?: readonly string[];
  /** GraphQL only: the fields its queries select under an alias, as `path=field`; left out when none. */
  readonly aliased?: readonly string[];
  /** GraphQL only: the enum values and strings its queries send as arguments; left out when none. */
  readonly values?: readonly string[];
  /** GraphQL only: the arguments each selection of a field sent; left out when none. */
  readonly occurrences?: readonly string[];
  /** GraphQL only: the type condition each selected field is under, as `path=Type`; left out when none. */
  readonly conditions?: readonly string[];
}

// Recorded even when empty; the other kinds are left out then.
const ALWAYS_RECORDED: ReadonlySet<string> = new Set(['read', 'copied', 'returned']);

/** A field use with its sets as sorted lists, leaving out the empty optional kinds. */
export const toRecordedFieldUse = (use: FieldUse): RecordedFieldUse => {
  const recorded: Partial<Record<keyof FieldUse, string[]>> = {};
  for (const kind of FIELD_USE_KINDS) {
    if (use[kind].size > 0 || ALWAYS_RECORDED.has(kind)) {
      recorded[kind] = [...use[kind]].sort();
    }
  }
  return { read: [], copied: [], returned: [], ...recorded };
};
