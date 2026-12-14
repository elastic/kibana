/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export { getSecretsErrorMessage } from './src/api';
export type { SecretsApi, SecretsHttpError } from './src/api';
export { useCreateSecret, useDeleteSecret, useSecrets, useUpdateSecret } from './src/hooks';
export { SecretsManagement } from './src/secrets_management';
export { SecretsUiProvider, useSecretsUiServices } from './src/services';
export type { SecretsUiServices } from './src/services';
