/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export const POLYSWARM_CONNECTOR_TYPE_ID = '.polyswarm';
export const VENDOR = 'PolySwarm';
export const PLAN_MESSAGE = `${VENDOR} refused the request (401/403): the API key is invalid, or your plan does not include this feature; run getAccountFeatures to check the key and see the plan's features and quotas`;

/** The PolySwarm API has one public host (https://docs.polyswarm.io/customers/polyswarm-rest-api-v3/). */
export const API_URL = 'https://api.polyswarm.network/v3';

export const COMMUNITIES = ['default', 'private'] as const;
export type Community = (typeof COMMUNITIES)[number];
export const DEFAULT_COMMUNITY: Community = 'default';

export const SCAN_CONFIGS = ['default', 'more-time', 'most-time'] as const;
export const SCAN_ARCHIVE_TYPES = ['zip', '7zip', 'pdf'] as const;
export const SANDBOX_ARCHIVE_TYPES = ['zip', 'pdf'] as const;
export const HISTORICAL_WINDOW_DAYS = ['30', '60', '90', '180'] as const;

/**
 * Longest base64 file input of the upload actions: 10485760 characters (a file of
 * 7.5 MiB), the default workflow step input limit. PolySwarm documents no upload
 * limit of its own.
 */
export const MAX_BASE64_LENGTH = 10_485_760;

/**
 * PolySwarm documents no length limit for names, YARA text, queries or filters.
 * Inputs are bounded by the default workflow step input limit only, so no value
 * the platform can carry is refused before PolySwarm sees it.
 */
export const MAX_TEXT_LENGTH = MAX_BASE64_LENGTH;
/** Same bound for id lists: the shortest id ("1", quoted, with a comma) takes 4 characters. */
export const MAX_IDS = MAX_TEXT_LENGTH / 4;
/** PolySwarm documents no page size limit; the bound keeps the value a safe integer. */
export const MAX_SAFE_NUMBER = Number.MAX_SAFE_INTEGER;
/** Page size the list actions ask for when the caller sets none: a default of this connector, not a PolySwarm limit. */
export const DEFAULT_PAGE_SIZE = 25;
