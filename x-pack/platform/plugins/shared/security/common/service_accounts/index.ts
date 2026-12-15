/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export type { ServiceAccountRoleLimits } from './constants';
export {
  ES_SERVICE_ACCOUNT_NAMESPACE,
  ES_SERVICE_ACCOUNT_TOKEN_NAME,
  SERVICE_ACCOUNT_LIST_MAX_PAGE_SIZE,
  SERVICE_ACCOUNT_MAX_STRING_FIELD_LENGTH,
  SERVICE_ACCOUNT_DESCRIPTION_MAX_LENGTH,
  SERVICE_ACCOUNT_FULL_NAME_MAX_LENGTH,
  SERVICE_ACCOUNT_NAME_MAX_LENGTH,
  SERVICE_ACCOUNT_NAME_REGEX,
  SERVICE_ACCOUNT_TOKEN_MAX_LENGTH,
} from './constants';
export { getServiceAccountLabel, getServiceAccountSecondaryName } from './label';
export {
  getCreateServiceAccountParamsSchema,
  getServiceAccountRolesSchema,
  serviceAccountFullNameSchema,
  serviceAccountIdSchema,
  serviceAccountNameSchema,
} from './schemas';
export { toServiceAccountName } from './to_service_account_name';
export type {
  DeleteServiceAccountConflictAttributes,
  DeleteServiceAccountResponse,
  ListServiceAccountWorkloadsResponse,
  ListServiceAccountsResponse,
  ServiceAccountDirectoryCreator,
  ServiceAccountDirectoryEntry,
} from './types';
