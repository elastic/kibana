/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export { KibanaMigrator } from './src/kibana_migrator';
export type { KibanaMigratorOptions } from './src/kibana_migrator';
export { buildActiveMappings, buildTypesMappings } from './src/core';
export { DocumentMigrator } from './src/document_migrator';
export { getAggregatedTypesDocuments } from './src/actions/check_for_unknown_docs';
export {
  addExcludedTypesToBoolQuery,
  createBulkIndexOperationTuple,
  createBulkDeleteOperationBody,
} from './src/model/helpers';

// these are only used for integration tests
export {
  bulkOverwriteTransformedDocuments,
  closePit,
  createIndex,
  openPit,
  calculateExcludeFilters,
  checkForUnknownDocs,
  waitForIndexStatus,
  waitForTask,
  updateAndPickupMappings,
  updateMappings,
  updateAliases,
  transformDocs,
  readWithPit,
  refreshIndex,
  pickupUpdatedMappings,
  fetchIndices,
  waitForPickupUpdatedMappingsTask,
  checkClusterRoutingAllocationEnabled,
} from './src/actions';
export type {
  OpenPitResponse,
  ReadWithPit,
  UpdateByQueryResponse,
  UpdateAndPickupMappingsResponse,
  EsResponseTooLargeError,
} from './src/actions';
export {
  isClusterShardLimitExceeded,
  isIncompatibleMappingException,
  isWriteBlockException,
  isIndexNotFoundException,
} from './src/actions/es_errors';
export {
  deterministicallyRegenerateObjectId,
  type DocumentsTransformFailed,
  type DocumentsTransformSuccess,
} from './src/core';
export { getOutdatedDocumentsQuery } from './src/zdt/utils';
