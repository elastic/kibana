/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const actualHelpers = jest.requireActual('../layer_helpers');

jest.spyOn(actualHelpers, 'copyColumn');
jest.spyOn(actualHelpers, 'insertOrReplaceColumn');
jest.spyOn(actualHelpers, 'insertNewColumn');
jest.spyOn(actualHelpers, 'replaceColumn');
jest.spyOn(actualHelpers, 'adjustColumnReferencesForChangedColumn');
jest.spyOn(actualHelpers, 'getErrorMessages');
jest.spyOn(actualHelpers, 'getColumnOrder');

export const {
  copyColumn,
  insertOrReplaceColumn,
  insertNewColumn,
  replaceColumn,
  canTransition,
  reorderByGroups,
  getMetricOperationTypes,
  updateColumnLabel,
  updateColumnParam,
  adjustColumnReferencesForChangedColumn,
  deleteColumn,
  getColumnOrder,
  getExistingColumnGroups,
  updateLayerIndexPattern,
  getErrorMessages,
  isReferenced,
  getReferenceRoot,
  hasTermsWithManyBuckets,
  isOperationAllowedAsReference,
  updateDefaultLabels,
  resetIncomplete,
  isColumnValidAsReference,
  getManagedColumnsFrom,
} = actualHelpers;
