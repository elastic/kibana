/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  combinationDefault,
  combinationOptionKeys,
  defineEndpoints,
  resolveServerUrl,
} from '../../endpoints/resolve_endpoints';
import endpointsJson from './endpoints.json';

export const PINGONE_CONNECTOR_TYPE_ID = '.pingone';
export const VENDOR = 'PingOne';

/** PingOne regions: the top-level domain of the API and auth hosts (api.pingone.<code>). */
export const ENDPOINTS = defineEndpoints(endpointsJson);
export const REGIONS = combinationOptionKeys(ENDPOINTS);
export const DEFAULT_REGION = combinationDefault(ENDPOINTS);

/** The host of the PingOne auth service of every region: where a token URL must point. */
export const AUTH_HOSTS: readonly string[] = REGIONS.map(
  (region) => new URL(resolveServerUrl(ENDPOINTS, { region }, 'auth')).host
);

export const API_PREFIX = '/v1';

/** Largest page size accepted for the paged lists. */
export const PAGE_SIZE_MAX = 1000;

/** Media types that select a PingOne operation on a shared path; sent with an empty body. */
export const MEDIA_TYPES = {
  forceChange: 'application/vnd.pingidentity.password.forceChange',
  passwordUnlock: 'application/vnd.pingidentity.password.unlock',
  accountUnlock: 'application/vnd.pingidentity.account.unlock+json',
} as const;
