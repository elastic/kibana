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
  customHostPattern,
  defineEndpoints,
  describeOptions,
  sandboxFromEndpoints,
} from '../../endpoints/resolve_endpoints';
import endpointsJson from './endpoints.json';

/** The Qualys platforms and the hosts of their API servers (see endpoints.json). */
export const QUALYS_ENDPOINTS = defineEndpoints(endpointsJson);

export const PLATFORM_IDS = combinationOptionKeys(QUALYS_ENDPOINTS);
export const DEFAULT_PLATFORM = combinationDefault(QUALYS_ENDPOINTS);
export const CUSTOM_PLATFORM = QUALYS_ENDPOINTS.combinations?.custom?.option ?? 'CUSTOM';

/** Host of a private platform: a name under one of the Qualys domains. */
export const QUALYS_HOST_PATTERN = customHostPattern(QUALYS_ENDPOINTS);

/** `US1 qualysapi.qualys.com, ...`: every platform with its API host, for help text. */
export const PLATFORM_HOSTS_TEXT = describeOptions(QUALYS_ENDPOINTS);

export const QUALYS_SANDBOX = sandboxFromEndpoints(QUALYS_ENDPOINTS);
