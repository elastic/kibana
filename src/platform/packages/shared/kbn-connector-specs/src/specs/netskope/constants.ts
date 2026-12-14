/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export const NETSKOPE_CONNECTOR_TYPE_ID = '.netskope';
export const VENDOR = 'Netskope';

/** The REST API v2 token header; the api_key_header auth type stores the secret under this name. */
export const TOKEN_HEADER = 'Netskope-Api-Token';

/** Netskope tenants are served from subdomains of this domain, for example yourtenant.goskope.com. */
export const TENANT_DOMAIN = 'goskope.com';

/** Latest Unix time (seconds) accepted for a time range: 2100-01-01T00:00:00Z. */
export const EPOCH_MAX = 4_102_444_800;

/** Largest page size of the datasearch and SCIM lists (the vendor documents no maximum). */
export const PAGE_SIZE_MAX = 1000;

/**
 * Default page size of listAlerts, listIncidents and listEvents. Live incident records reach about
 * 24 KB, so 25 records stay under the platform response limit (1 MB by default).
 */
export const PAGE_SIZE_DEFAULT = 25;

/** Largest page size of listIncidents: 40 records of about 24 KB stay under the 1 MB response limit. */
export const INCIDENT_PAGE_SIZE_MAX = 40;

/** Length of the default time range of the searches Netskope refuses without one: 24 hours. */
export const DEFAULT_WINDOW_SECONDS = 86_400;

/** Largest offset or startIndex. */
export const OFFSET_MAX = 10_000_000;

/** Largest URL list id. */
export const LIST_ID_MAX = 2_147_483_647;

/** Largest number of URLs in one append or replace. */
export const URLS_MAX = 10_000;

export const EVENT_TYPES = ['page', 'application', 'network', 'audit', 'infrastructure'] as const;
export const ALERT_TYPES = [
  'policy',
  'dlp',
  'malware',
  'uba',
  'Compromised Credential',
  'watchlist',
] as const;
export const INCIDENT_SEVERITIES = ['Low', 'Medium', 'High'] as const;
export const INCIDENT_STATUSES = ['new', 'in_progress', 'resolved'] as const;
export const INCIDENT_FIELDS = ['status', 'severity', 'assignee'] as const;
export const URL_LIST_TYPES = ['exact', 'regex'] as const;
