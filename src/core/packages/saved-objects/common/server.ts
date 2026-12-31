/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// Keep server interfaces distinct from the browser compatibility aliases in index.ts.
export type {
  SavedObject,
  SavedObjectAccessControl,
  SavedObjectAttribute,
  SavedObjectAttributes,
  SavedObjectAttributeSingle,
  SavedObjectReference,
  SavedObjectsRawDocSource,
  SavedObjectErrorResult,
  SavedObjectBulkResult,
} from './src/server_types';
export { isSavedObjectErrorResult } from './src/server_types';
