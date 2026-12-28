/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApiClientFixture, ScoutTestConfig } from '@kbn/scout';

/**
 * Shared pieces of the `ftr_apis_*.spec.ts` suites.
 *
 * The `ftrApis` routes behind `kbnClient.savedObjects` are only meant for the test tooling, so
 * every route requires the `ftrApis` privilege, which only the superuser holds. Each spec pins that
 * contract for one route: the superuser is admitted, and no Kibana base or feature privilege on
 * the default space is enough to call it.
 *
 * The authorized calls delete or modify default-space saved objects (`_clean` removes every tag,
 * dashboard and visualization there), so these suites are not safe on a shared Cloud deployment.
 * Every spec is tagged `@local-stateful-classic` for that reason. Do not switch them to
 * `tags.stateful.classic`, which also selects `@cloud-stateful-classic`.
 */

export const DEFAULT_SPACE_ARCHIVE =
  'x-pack/platform/plugins/shared/security/test/scout/api/fixtures/ftr_apis_default_space.json';

export const COMMON_HEADERS = { 'kbn-xsrf': 'scout', 'x-elastic-internal-origin': 'kibana' };

export interface FtrApiRequest {
  method: 'get' | 'post' | 'put' | 'delete';
  path: string;
  body?: object;
}

// The same credentials `kbnClient` uses: the superuser is the only caller `ftrApis` admits.
export const getSuperuserHeaders = ({ auth }: ScoutTestConfig) => ({
  ...COMMON_HEADERS,
  Authorization: `Basic ${Buffer.from(`${auth.username}:${auth.password}`).toString('base64')}`,
});

export const sendRequest = (
  apiClient: ApiClientFixture,
  { method, path, body }: FtrApiRequest,
  headers: Record<string, string>
) => apiClient[method](path, { headers, body, responseType: 'json' });

export const getUnauthorizedBody = ({ method, path }: FtrApiRequest) => ({
  statusCode: 403,
  error: 'Forbidden',
  message: `API [${method.toUpperCase()} ${path}] is unauthorized for user, this action is granted by the Kibana privileges [ftrApis]`,
});
