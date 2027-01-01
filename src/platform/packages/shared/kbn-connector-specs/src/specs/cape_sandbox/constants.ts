/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export const CAPE_SANDBOX_CONNECTOR_TYPE_ID = '.cape_sandbox';

/** Every CAPE REST route lives below this prefix of the web server. */
export const API_PREFIX = '/apiv2';

/** CAPE task ids are database integers. */
export const MAX_TASK_ID = 2_147_483_647;

/** Base64 characters of one upload: 30,000,000 bytes, the default CAPE max_sample_size. */
export const MAX_CONTENT_CHARS = 40_000_000;

/** Largest report or network capture the connector returns. */
export const MAX_DOWNLOAD_MB = 10;
export const BYTES_PER_MB = 1_048_576;

/** Default size limit of getReport (50 KB): a report an agent can read; maxBytes raises it. */
export const DEFAULT_REPORT_BYTES = 51_200;

/** Largest maxBytes of getReport (1 MB): the default Kibana connector response limit. */
export const MAX_REPORT_BYTES = BYTES_PER_MB;

/** Rows returned by getFileByHash; the CAPE route has no paging. */
export const MAX_SEARCH_ROWS = 100;

/** Longest analysis the connector requests (one day). */
export const MAX_ANALYSIS_SECONDS = 86_400;

export const REPORT_FORMATS = ['json', 'litereport'] as const;
export const HASH_TYPES = ['md5', 'sha256'] as const;
export type HashType = (typeof HASH_TYPES)[number];
export const HASH_LENGTHS: Record<HashType, number> = { md5: 32, sha256: 64 };

/** An MD5 no sample has: the connection test searches for it. */
export const TEST_MD5 = '0'.repeat(32);
