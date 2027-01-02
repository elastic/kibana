/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export { savedObjectsClientMock } from './saved_objects_client.mock';
export { savedObjectsRepositoryMock } from './repository.mock';
export { savedObjectsClientProviderMock } from './scoped_client_provider.mock';
export { savedObjectsExtensionsMock } from './saved_objects_extensions.mock';
export {
  createOlsTestExtension,
  type OlsTestExtensionParams,
  type OlsTestAuditedChange,
} from './ols_test_extension';
