/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export const CISCO_SECURE_ACCESS_CONNECTOR_TYPE_ID = '.cisco_secure_access';
export const VENDOR = 'Cisco Secure Access';

/** Secure Access API regions; each has its own API host, which also serves the token endpoint. */
export const REGIONS = ['global', 'australia'] as const;
export type Region = (typeof REGIONS)[number];
export const DEFAULT_REGION: Region = 'global';

export const API_HOSTS: Readonly<Record<Region, string>> = {
  global: 'api.sse.cisco.com',
  australia: 'api.au.sse.cisco.com',
};

export const TOKEN_PATH = '/auth/v2/token';
export const TOKEN_URLS: readonly string[] = REGIONS.map(
  (region) => `https://${API_HOSTS[region]}${TOKEN_PATH}`
);
export const DEFAULT_TOKEN_URL = `https://${API_HOSTS[DEFAULT_REGION]}${TOKEN_PATH}`;

export const DESTINATION_LISTS_PATH = '/policies/v2/destinationlists';

/**
 * Reporting data regions: where Secure Access keeps the organization's report data (Admin, Log
 * Management, Data Storage). Reports are read from /reports.<region>/v2 of the API host.
 */
export const REPORTING_REGIONS = ['us', 'eu'] as const;
export type ReportingRegion = (typeof REPORTING_REGIONS)[number];
export const DEFAULT_REPORTING_REGION: ReportingRegion = 'us';
export const reportsPath = (region: ReportingRegion): string => `/reports.${region}/v2`;

/** Page size of the destination list APIs (the vendor maximum). */
export const PAGE_SIZE = 100;
/** Pages read by the connector's own scans (name search, value lookup): 100 pages of 100 entries. */
export const MAX_SCAN_PAGES = 100;

/** Largest JavaScript safe integer, the bound of numeric Secure Access ids. */
export const MAX_ID = Number.MAX_SAFE_INTEGER;
