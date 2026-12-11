/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { UIAM_ERROR_CODES } from '@kbn/core-security-common';
import type { InvalidateAPIKeyResult } from '../authentication/api_keys/api_keys';

/**
 * Checks whether the UIAM invalidation response indicates the API key no longer exists.
 */
export const isMissingApiKey = (response: InvalidateAPIKeyResult | null): boolean =>
  response?.error_details?.some((d) => d.code === UIAM_ERROR_CODES.APIKEY_MISSING) ?? false;

/**
 * Checks whether the UIAM invalidation response indicates the API key was already revoked.
 */
export const isRevokedApiKey = (response: InvalidateAPIKeyResult | null): boolean =>
  response?.error_details?.some((d) => d.code === UIAM_ERROR_CODES.APIKEY_REVOKED) ?? false;

/**
 * Checks whether the UIAM invalidation response indicates the API key has expired.
 */
export const isExpiredApiKey = (response: InvalidateAPIKeyResult | null): boolean =>
  response?.error_details?.some((d) => d.code === UIAM_ERROR_CODES.APIKEY_EXPIRED) ?? false;
