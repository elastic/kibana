/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export { UserStorageService } from './src/user_storage_service';
export type { UserStorageSetupDeps } from './src/user_storage_service';
export { UserStorageClient } from './src/user_storage_client';
export { userStorageType, userStorageGlobalType } from './src/saved_objects';
export { USER_STORAGE_SO_TYPE, USER_STORAGE_GLOBAL_SO_TYPE } from './src/saved_objects';
