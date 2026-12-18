/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { legacyObjectId } from '@kbn/object-id-compat';
import { stableStringify } from '@kbn/std';
import type { IndexStorageSettings } from '..';

export function getSchemaVersion(storage: IndexStorageSettings): string {
  // Mixed-version nodes must agree on the version or they repeatedly rewrite unchanged mappings.
  return legacyObjectId(stableStringify(storage.schema.properties));
}
