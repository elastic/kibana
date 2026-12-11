/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export const CHECK_POINT_FIREWALL_CONNECTOR_TYPE_ID = '.check_point_firewall';

/**
 * Every command is POST {origin}/web_api/{command}, which the server answers with its newest API version,
 * or POST {origin}/web_api/v{apiVersion}/{command} when the connector config pins a version.
 */
export const API_PREFIX = '/web_api';
export const API_VERSION_MAX = 16;

// Connector bounds for inputs the Management API documents no limit for (the server validates them).
export const NAME_MAX = 1024;
export const TEXT_MAX = 4096;
export const LIST_MAX = 1000;
export const MASK_LENGTH_MAX = 128;
export const OFFSET_MAX = 1_000_000;

// Paging limits documented by the Management API for show-* list commands.
export const PAGE_LIMIT_MAX = 500;
export const PAGE_LIMIT_DEFAULT = 50;

export const DETAILS_LEVELS = ['uid', 'standard', 'full'] as const;

export const RULE_ACTIONS = [
  'Accept',
  'Drop',
  'Ask',
  'Inform',
  'Reject',
  'User Auth',
  'Client Auth',
  'Apply Layer',
] as const;

export const INDICATOR_ACTIONS = ['Inactive', 'Ask', 'Prevent', 'Detect'] as const;

/** Observable fields the connector sets itself; an observable type must not reuse them. */
export const RESERVED_OBSERVABLE_KEYS = ['name', 'confidence', 'severity', 'product', 'comments'];
