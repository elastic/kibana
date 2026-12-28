/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/** Qualys rejects an API call without this header. */
export const REQUESTED_WITH = 'Kibana';

/** Scan result rows one getScanResults call returns by default (an agent turn stays small), and at most. */
export const DEFAULT_RESULT_ROWS = 100;
export const MAX_RESULT_ROWS = 1000;

/** Characters of CSV or XML text one getScanResults or fetchReport call returns by default, and at most. */
export const DEFAULT_CONTENT_CHARS = 50_000;
export const MAX_CONTENT_CHARS = 250_000;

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
