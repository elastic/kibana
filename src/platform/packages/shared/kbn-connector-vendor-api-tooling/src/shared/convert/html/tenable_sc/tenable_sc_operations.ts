/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export interface TenableScOperation {
  readonly operationId: string;
  /** The file of the reference page that documents the operation, such as `Scan.htm`. */
  readonly page: string;
  /** The path under `/rest`, as the page's heading for it writes it (`{id}` where it also lists `{uuid}`). */
  readonly path: string;
  readonly method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
}

// The Tenable Security Center API reference (https://docs.tenable.com/security-center/api/) has no
// machine-readable description: a page per resource, with a heading per path and the methods under
// it laid out in one of three ways (a panel, a table, or bare headings). A page is converted with
// the operations listed here for it, and a page with none is an error, so an operation is added
// with its page. The reference has about 75 pages; only those a connector calls are listed.
export const TENABLE_SC_OPERATIONS: readonly TenableScOperation[] = [
  { operationId: 'listScans', page: 'Scan.htm', path: '/scan', method: 'GET' },
  { operationId: 'launchScan', page: 'Scan.htm', path: '/scan/{id}/launch', method: 'POST' },
  { operationId: 'listScanResults', page: 'Scan-Result.htm', path: '/scanResult', method: 'GET' },
  {
    operationId: 'getScanResult',
    page: 'Scan-Result.htm',
    path: '/scanResult/{id}',
    method: 'GET',
  },
  { operationId: 'listScanners', page: 'Scanner.htm', path: '/scanner', method: 'GET' },
  { operationId: 'listScanZones', page: 'Scan-Zone.htm', path: '/zone', method: 'GET' },
  { operationId: 'analyze', page: 'Analysis.htm', path: '/analysis', method: 'POST' },
  { operationId: 'searchHosts', page: 'Hosts.htm', path: '/hosts/search', method: 'POST' },
  { operationId: 'getPlugin', page: 'Plugin.htm', path: '/plugin/{id}', method: 'GET' },
  { operationId: 'listRepositories', page: 'Repository.htm', path: '/repository', method: 'GET' },
  { operationId: 'listAssets', page: 'Asset.htm', path: '/asset', method: 'GET' },
  {
    operationId: 'listAcceptRiskRules',
    page: 'Accept-Risk-Rule.htm',
    path: '/acceptRiskRule',
    method: 'GET',
  },
  {
    operationId: 'createAcceptRiskRule',
    page: 'Accept-Risk-Rule.htm',
    path: '/acceptRiskRule',
    method: 'POST',
  },
  {
    operationId: 'deleteAcceptRiskRule',
    page: 'Accept-Risk-Rule.htm',
    path: '/acceptRiskRule/{id}',
    method: 'DELETE',
  },
  {
    operationId: 'applyAcceptRiskRules',
    page: 'Accept-Risk-Rule.htm',
    path: '/acceptRiskRule/apply',
    method: 'POST',
  },
  { operationId: 'getCurrentUser', page: 'Current-User.htm', path: '/currentUser', method: 'GET' },
];
