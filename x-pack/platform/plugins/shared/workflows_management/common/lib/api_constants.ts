/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** `elastic-api-version` for internal workflow routes (`access: internal`). */
export const INTERNAL_API_VERSION = '1';

/** The routes that manage the secrets of a space. */
export const SECRETS_PATH = '/internal/workflows/secrets';
export const SECRET_PATH = `${SECRETS_PATH}/{name}`;

/** The routes that manage the secret providers of a space. */
export const SECRET_PROVIDERS_PATH = '/internal/workflows/secret_providers';
export const SECRET_PROVIDER_PATH = `${SECRET_PROVIDERS_PATH}/{id}`;
export const SECRET_PROVIDER_TEST_PATH = `${SECRET_PROVIDER_PATH}/_test`;
