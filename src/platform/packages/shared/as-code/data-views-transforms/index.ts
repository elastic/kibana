/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export {
  extractDataViewReference,
  injectDataViewReference,
  type StoredAsCodeDataView,
} from './src/data_view_references';
export * from './src/from_stored_data_view';
export * from './src/from_stored_fields';
export * from './src/to_stored_data_view';
export * from './src/to_stored_fields';
