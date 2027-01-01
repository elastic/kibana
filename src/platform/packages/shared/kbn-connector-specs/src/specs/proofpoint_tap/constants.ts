/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export const PROOFPOINT_TAP_CONNECTOR_TYPE_ID = '.proofpoint_tap';

/** The one TAP API host Proofpoint documents for every customer. */
export const API_ORIGIN = 'https://tap-api-v2.proofpoint.com';

export const THREAT_TYPES = ['url', 'attachment', 'messageText'] as const;
export const THREAT_STATUSES = ['active', 'cleared', 'falsePositive'] as const;

/** Look-back windows in days that the People API accepts. */
export const PEOPLE_WINDOWS = [14, 30, 90] as const;

/** Connector bounds against oversized input; Proofpoint documents no length for these values. */
export const INTERVAL_MAX_LENGTH = 100;
export const ID_MAX_LENGTH = 128;
export const DATETIME_MAX_LENGTH = 64;

/** A SIEM window is at most 1 hour (Proofpoint). */
export const MAX_SINCE_SECONDS = 3600;

/** Largest page size of campaign ids and top clickers (Proofpoint). */
export const MAX_PAGE_SIZE = 200;

/** Connector limits: Proofpoint states no highest page and no largest Very Attacked People page. */
export const MAX_PAGE = 1000;
export const MAX_VAP_PAGE_SIZE = 1000;

/** Connector default: the Very Attacked People page size sent when the caller gives none. */
export const DEFAULT_VAP_PAGE_SIZE = 100;

/** Connector limits for decodeUrl: Proofpoint states none. */
export const MAX_DECODE_URLS = 100;
export const MAX_DECODE_URL_LENGTH = 8192;
