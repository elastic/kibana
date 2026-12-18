/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export {
  SavedObjectsRepository,
  SavedObjectsClient,
  SavedObjectsClientProvider,
  PointInTimeFinder,
  getUnsupportedFindAggsReason,
} from './src';
export type { ISavedObjectsClientProvider } from './src';
export { createFailClosedOlsExtension } from './src/lib/fail_closed_ols_extension';
export type {
  SavedObjectsFindResponseWithAcl,
  SavedObjectsRepositoryFindInternalOptions,
  SavedObjectsRepositoryGetInternalOptions,
  SavedObjectWithAcl,
} from './src/lib/internal_options';
