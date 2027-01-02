/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export interface QualysOperation {
  readonly operationId: string;
  /** The file name of the reference page that documents the operation. */
  readonly page: string;
  /**
   * The operation's path, with its API version (`/api/3.0/fo/scan/`). A page documents each
   * version in a section of its own, which starts with a line that gives the method and this path.
   */
  readonly path: string;
  /**
   * The path of the version the page documents, where the connector calls another one. The
   * operation is described by that section and served at `path`.
   */
  readonly documentedPath?: string;
  /** The `action` query parameter that picks the operation among those on the path. */
  readonly action?: string;
  /** The method the operation is called with; most also take the other. */
  readonly method: 'GET' | 'POST';
  /** What the operation answers with: an XML document, or the file it fetches. */
  readonly response: 'xml' | 'file';
  /** The formats a `file` answer is sent in, as media types; the first is the one generated. */
  readonly fileMediaTypes?: readonly string[];
}

// The Qualys VM and PA API reference (https://docs.qualys.com/en/vm/qweb-all-api/) has no
// machine-readable description, and its pages don't state which operation a section describes in
// a way that can be told apart (the page of scan management documents five actions at once, and
// the page for saved reports' download gives no action), so the operations a connector may call
// are listed here, with the page that documents each. A page of the reference is converted with
// the operations listed for it; a page with none is an error, so one is added with its page.
//
// Scans are launched, cancelled and fetched at `/api/3.0/fo/scan/`, which the reference only
// documents for 2.0 (it documents `list` for both): Qualys answers the same operations there, as
// the connector's live tests showed (elastic/kibana#311519).
export const QUALYS_OPERATIONS: readonly QualysOperation[] = [
  {
    operationId: 'listScans',
    page: 'list_vm_scans.htm',
    path: '/api/3.0/fo/scan/',
    action: 'list',
    method: 'GET',
    response: 'xml',
  },
  {
    operationId: 'launchScan',
    page: 'launch_vm_scan.htm',
    path: '/api/3.0/fo/scan/',
    documentedPath: '/api/2.0/fo/scan/',
    action: 'launch',
    method: 'POST',
    response: 'xml',
  },
  {
    operationId: 'cancelScan',
    page: 'manage_vm_scans.htm',
    path: '/api/3.0/fo/scan/',
    documentedPath: '/api/2.0/fo/scan/',
    action: 'cancel',
    method: 'POST',
    response: 'xml',
  },
  {
    operationId: 'fetchScanResults',
    page: 'manage_vm_scans.htm',
    path: '/api/3.0/fo/scan/',
    documentedPath: '/api/2.0/fo/scan/',
    action: 'fetch',
    method: 'GET',
    response: 'file',
    fileMediaTypes: ['application/json', 'text/csv'],
  },
  {
    operationId: 'listReports',
    page: 'list_reports.htm',
    path: '/api/3.0/fo/report/',
    action: 'list',
    method: 'GET',
    response: 'xml',
  },
  {
    operationId: 'launchReport',
    page: 'launch_report.htm',
    path: '/api/3.0/fo/report/',
    action: 'launch',
    method: 'POST',
    response: 'xml',
  },
  {
    operationId: 'fetchReport',
    page: 'download_saved_report.htm',
    path: '/api/3.0/fo/report/',
    action: 'fetch',
    method: 'GET',
    response: 'file',
    fileMediaTypes: ['text/csv', 'text/xml'],
  },
  {
    operationId: 'listHosts',
    page: 'host_list.htm',
    path: '/api/6.0/fo/asset/host/',
    action: 'list',
    method: 'GET',
    response: 'xml',
  },
  {
    operationId: 'listHostDetections',
    page: 'host_detection.htm',
    path: '/api/6.0/fo/asset/host/vm/detection/',
    action: 'list',
    method: 'GET',
    response: 'xml',
  },
  {
    operationId: 'listAssetGroups',
    page: 'list_asset_groups.htm',
    path: '/api/2.0/fo/asset/group/',
    action: 'list',
    method: 'GET',
    response: 'xml',
  },
  {
    operationId: 'addIps',
    page: 'add_ips.htm',
    path: '/api/2.0/fo/asset/ip/',
    action: 'add',
    method: 'POST',
    response: 'xml',
  },
  {
    operationId: 'listKnowledgeBaseVulnerabilities',
    page: 'knowledgebase.htm',
    path: '/api/4.0/fo/knowledge_base/vuln/',
    action: 'list',
    method: 'POST',
    response: 'xml',
  },
  {
    operationId: 'listTickets',
    page: 'list_tickets.htm',
    path: '/msp/ticket_list.php',
    method: 'GET',
    response: 'xml',
  },
  {
    operationId: 'editTickets',
    page: 'edit_tickets.htm',
    path: '/msp/ticket_edit.php',
    method: 'POST',
    response: 'xml',
  },
];
