/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { defineEndpoints, serverUrl } from '../../endpoints/resolve_endpoints';
import endpointsJson from './endpoints.json';

export const TENABLE_VM_CONNECTOR_TYPE_ID = '.tenable_vm';

/** Tenable documents one API host for Tenable Vulnerability Management. */
export const TENABLE_API_URL = serverUrl(defineEndpoints(endpointsJson), 'api');

export const VENDOR = 'Tenable Vulnerability Management';

/** Largest value of the int32 integers the Tenable API takes. */
export const INT32_MAX = 2147483647;

/** Largest dateRange the live tenant answers with data: above 90 days the workbench returns nothing. */
export const DATE_RANGE_MAX_DAYS = 90;

/** Page size of the list actions: a page stays small enough for an agent tool result. */
export const PAGE_LIMIT_DEFAULT = 50;
export const PAGE_LIMIT_MAX = 200;

/** Default and largest output of downloadScanExport: 1 MiB and 10 MiB. */
export const DOWNLOAD_DEFAULT_BYTES = 1024 * 1024;
export const DOWNLOAD_MAX_BYTES = 10 * 1024 * 1024;

export const SEVERITIES = ['info', 'low', 'medium', 'high', 'critical'] as const;
export const VULNERABILITY_STATES = ['OPEN', 'REOPENED', 'FIXED'] as const;
export const SCAN_EXPORT_FORMATS = ['csv', 'html', 'pdf', 'nessus'] as const;
export const SCAN_EXPORT_CHAPTERS = [
  'vuln_hosts_summary',
  'vuln_by_host',
  'vuln_by_plugin',
  'remediations',
] as const;
