/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/** Every public API route sits under this prefix of the tenant's API URL. */
export const API_PREFIX = '/public_api/v1';

/** The list APIs return at most 100 rows per request (search_to - search_from). */
export const PAGE_SIZE = 100;

/** Endpoint id filters on list actions (one page of results). */
export const MAX_FILTER_ENDPOINTS = 100;

export const SHA256_PATTERN = /^[A-Fa-f0-9]{64}$/;
