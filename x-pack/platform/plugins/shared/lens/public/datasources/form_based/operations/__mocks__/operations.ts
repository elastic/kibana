/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const actualOperations = jest.requireActual('../operations');

jest.spyOn(actualOperations.operationDefinitionMap.date_histogram, 'paramEditor');
jest.spyOn(actualOperations.operationDefinitionMap.terms, 'onOtherColumnChanged');

export const {
  getCurrentFieldsForOperation,
  getOperationHelperForMultipleFields,
  hasOperationSupportForMultipleFields,
  getOperationTypesForField,
  getAvailableOperationsByMetadata,
  operationDefinitionMap,
  getOperationDisplay,
  getSortScoreByPriorityForField,
  memoizedGetAvailableOperationsByMetadata,
} = actualOperations;
