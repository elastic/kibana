/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * API servers of the Qualys shared platforms, as listed on the Qualys platform identification
 * page (https://www.qualys.com/platform-identification/). The first one is the default.
 */
export const PLATFORM_HOSTS = {
  US1: 'qualysapi.qualys.com',
  US2: 'qualysapi.qg2.apps.qualys.com',
  US3: 'qualysapi.qg3.apps.qualys.com',
  US4: 'qualysapi.qg4.apps.qualys.com',
  GOV1: 'qualysapi.gov1.qualys.us',
  EU1: 'qualysapi.qualys.eu',
  EU2: 'qualysapi.qg2.apps.qualys.eu',
  EU3: 'qualysapi.qg3.apps.qualys.it',
  IN1: 'qualysapi.qg1.apps.qualys.in',
  CA1: 'qualysapi.qg1.apps.qualys.ca',
  AE1: 'qualysapi.qg1.apps.qualys.ae',
  UK1: 'qualysapi.qg1.apps.qualys.co.uk',
  AU1: 'qualysapi.qg1.apps.qualys.com.au',
  KSA1: 'qualysapi.qg1.apps.qualysksa.com',
} as const;

export type SharedPlatform = keyof typeof PLATFORM_HOSTS;

/** A private platform has its own API server, given in customPlatformUrl. */
export const CUSTOM_PLATFORM = 'CUSTOM';

export const PLATFORM_IDS = [
  ...(Object.keys(PLATFORM_HOSTS) as SharedPlatform[]),
  CUSTOM_PLATFORM,
] as const;

export const DEFAULT_PLATFORM: SharedPlatform = 'US1';

/** Host of a private platform: a name under one of the Qualys domains. */
export const QUALYS_HOST_PATTERN =
  /^([a-z0-9-]+\.)+(qualys\.(com|eu|us|it|in|ca|ae|co\.uk|com\.au)|qualysksa\.com)$/i;

/** Qualys rejects an API call without this header. */
export const REQUESTED_WITH = 'Kibana';

/** Rows of scan results returned by one getScanResults call. */
export const MAX_RESULT_ROWS = 1000;

/** Characters of CSV or XML text returned by one getScanResults or fetchReport call. */
export const MAX_CONTENT_CHARS = 250_000;

/**
 * Largest answer fetchReport and getScanResults download (10 MiB); the Kibana default of 1 MB
 * stops most reports and extended scan results.
 */
export const REPORT_MAX_BYTES = 10 * 1024 * 1024;

/**
 * Qualys code of a cancel that found no scan with the reference in a state it can cancel: the scan
 * already ended, or the reference is unknown.
 */
export const SCAN_NOT_CANCELLABLE_CODE = '15000';

/** Ticket lists answer with at most this many tickets per call. */
export const TICKETS_PER_CALL = 1000;

/** Digits, and comma-separated digits or digit ranges (QIDs, host, group and ticket numbers). */
export const ID_LIST_PATTERN = /^\d+(-\d+)?(,\d+(-\d+)?)*$/;

/** IPv4 or IPv6 addresses and ranges, comma separated. */
export const IP_LIST_PATTERN = /^[0-9A-Fa-f:.,-]+$/;

/** IPv4 or IPv6 addresses, ranges and CIDR blocks, comma separated. */
export const IP_CIDR_LIST_PATTERN = /^[0-9A-Fa-f:.,/-]+$/;

export const SCAN_REF_PATTERN = /^scan\/\d+\.\d+$/;
export const DIGITS_PATTERN = /^\d+$/;
