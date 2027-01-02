/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { JsonSchema } from '../../../../emulator/schema/types';

/** What an operation answers with when it succeeds. */
export type LearnResponse =
  /** An entity of the reference, or with `collection`, the `{ value: [...] }` envelope of them. */
  | { readonly entity: string; readonly collection?: true }
  /** The JSON of the page's response example, for an answer no entity page describes. */
  | { readonly example: true }
  /** No body, such as a `204`. */
  | { readonly empty: true };

export interface LearnOperation {
  /** The page that documents the operation, relative to the reference's folder. */
  readonly page: string;
  readonly method: 'get' | 'post' | 'put' | 'patch' | 'delete';
  /**
   * The path as the page's "HTTP request" block gives it once normalized: without the host, with
   * an `/api` prefix in lowercase, and placeholders in camelCase (`{machine action id}` and
   * `<machineactionid>` become `{machineActionId}` and `{machineactionid}`).
   */
  readonly path: string;
  readonly response: LearnResponse;
}

/** A page of properties (`Property | Type | Description`), or the section of one that has them. */
export interface LearnEntity {
  readonly page: string;
  /** The heading of the section with the table, without its number (`1.3 `). */
  readonly section?: string;
}

export interface LearnReference {
  /** The reference's folder below the locale, such as `defender-endpoint/api/`. */
  readonly folder: string;
  readonly title: string;
  /** `info.version`: the version the reference says it documents. */
  readonly version: string;
  /** Every host the API is served from, which the pages name in prose or on other pages. */
  readonly servers: readonly string[];
  /** The entities responses and request bodies use, by the name of their component schema. */
  readonly entities: Readonly<Record<string, LearnEntity>>;
  /** The body of every error response, where the reference documents one for all operations. */
  readonly errorSchema?: JsonSchema;
  readonly operations: readonly LearnOperation[];
}

const MACHINE_ACTION: LearnResponse = { entity: 'MachineAction' };
const MACHINES: LearnResponse = { entity: 'Machine', collection: true };
const EXAMPLE: LearnResponse = { example: true };
const EMPTY: LearnResponse = { empty: true };

// Microsoft Defender for Endpoint's API reference
// (https://learn.microsoft.com/en-us/defender-endpoint/api/exposed-apis-list) publishes no
// machine-readable description. Its pages share one template, but say which entity an operation
// answers with only in prose, sometimes without a link ("a Machine Action entity", "*MachineAction*
// object"), so each operation names its answer here. Statistics, download links and logged-on users
// have no entity page, so they are read from the page's example.
const DEFENDER_ENDPOINT: LearnReference = {
  folder: 'defender-endpoint/api/',
  title: 'Microsoft Defender for Endpoint API',
  // exposed-apis-list: "The current version is V1.0"; an unversioned `/api` path serves it.
  version: '1.0',
  servers: [
    // exposed-apis-list: the service base URI and the servers closer to each geolocation.
    'https://api.security.microsoft.com',
    'https://us.api.security.microsoft.com',
    'https://eu.api.security.microsoft.com',
    'https://uk.api.security.microsoft.com',
    'https://au.api.security.microsoft.com',
    'https://swa.api.security.microsoft.com',
    'https://ina.api.security.microsoft.com',
    'https://aea.api.security.microsoft.com',
    // The legacy host, which the token audience still names and which still answers.
    'https://api.securitycenter.microsoft.com',
    // gov: "Microsoft Defender for Endpoint for US Government customers", GCC and GCC High/DoD.
    'https://api-gcc.securitycenter.microsoft.us',
    'https://api-gov.securitycenter.microsoft.us',
  ],
  entities: {
    Machine: { page: 'machine' },
    MachineAction: { page: 'machineaction' },
    Indicator: { page: 'ti-indicator' },
    File: { page: 'files' },
    Vulnerability: { page: 'vulnerability' },
    DeviceAvInfo: {
      page: 'device-health-api-methods-properties',
      section: 'Export device antivirus health details API properties (JSON response)',
    },
  },
  // common-errors: every error response has the error's code, a message and a correlation ID.
  errorSchema: {
    type: 'object',
    properties: {
      error: {
        type: 'object',
        properties: {
          code: { type: 'string' },
          message: { type: 'string' },
          target: { type: 'string' },
        },
      },
    },
  },
  operations: [
    { page: 'get-machines', method: 'get', path: '/api/machines', response: MACHINES },
    {
      page: 'find-machines-by-ip',
      method: 'get',
      path: "/api/machines/findbyip(ip='{ip}',timestamp={timeStamp})",
      response: MACHINES,
    },
    {
      page: 'get-machine-by-id',
      method: 'get',
      path: '/api/machines/{id}',
      response: { entity: 'Machine' },
    },
    {
      page: 'get-machine-log-on-users',
      method: 'get',
      path: '/api/machines/{id}/logonusers',
      response: EXAMPLE,
    },
    {
      // Numbered sections, one per method: the JSON export is section 1.
      page: 'device-health-export-antivirus-health-report-api',
      method: 'get',
      path: '/api/deviceavinfo',
      response: { entity: 'DeviceAvInfo', collection: true },
    },
    {
      page: 'isolate-machine',
      method: 'post',
      path: '/api/machines/{id}/isolate',
      response: MACHINE_ACTION,
    },
    {
      page: 'unisolate-machine',
      method: 'post',
      path: '/api/machines/{id}/unisolate',
      response: MACHINE_ACTION,
    },
    {
      page: 'run-live-response',
      method: 'post',
      path: '/api/machines/{machineId}/runliveresponse',
      response: MACHINE_ACTION,
    },
    { page: 'list-library-files', method: 'get', path: '/api/libraryfiles', response: EXAMPLE },
    {
      page: 'run-av-scan',
      method: 'post',
      path: '/api/machines/{id}/runAntiVirusScan',
      response: MACHINE_ACTION,
    },
    {
      page: 'collect-investigation-package',
      method: 'post',
      path: '/api/machines/{id}/collectInvestigationPackage',
      response: MACHINE_ACTION,
    },
    {
      page: 'stop-and-quarantine-file',
      method: 'post',
      path: '/api/machines/{id}/StopAndQuarantineFile',
      response: MACHINE_ACTION,
    },
    {
      page: 'restrict-code-execution',
      method: 'post',
      path: '/api/machines/{id}/restrictCodeExecution',
      response: MACHINE_ACTION,
    },
    {
      page: 'unrestrict-code-execution',
      method: 'post',
      path: '/api/machines/{id}/unrestrictCodeExecution',
      response: MACHINE_ACTION,
    },
    {
      page: 'add-or-remove-machine-tags',
      method: 'post',
      path: '/api/machines/{id}/tags',
      response: { entity: 'Machine' },
    },
    {
      page: 'get-machineactions-collection',
      method: 'get',
      path: '/api/machineactions',
      response: { entity: 'MachineAction', collection: true },
    },
    {
      page: 'get-machineaction-object',
      method: 'get',
      path: '/api/machineactions/{id}',
      response: MACHINE_ACTION,
    },
    {
      page: 'get-live-response-result',
      method: 'get',
      path: '/api/machineactions/{machineActionId}/GetLiveResponseResultDownloadLink(index={commandIndex})',
      response: EXAMPLE,
    },
    {
      page: 'cancel-machine-action',
      method: 'post',
      path: '/api/machineactions/{machineactionid}/cancel',
      response: MACHINE_ACTION,
    },
    {
      page: 'get-package-sas-uri',
      method: 'get',
      path: '/api/machineactions/{machineActionId}/getPackageUri',
      response: EXAMPLE,
    },
    {
      page: 'get-file-information',
      method: 'get',
      path: '/api/files/{id}',
      response: { entity: 'File' },
    },
    {
      page: 'get-file-statistics',
      method: 'get',
      path: '/api/files/{id}/stats',
      response: EXAMPLE,
    },
    {
      page: 'get-file-related-machines',
      method: 'get',
      path: '/api/files/{id}/machines',
      response: MACHINES,
    },
    { page: 'get-ip-statistics', method: 'get', path: '/api/ips/{ip}/stats', response: EXAMPLE },
    {
      page: 'get-domain-statistics',
      method: 'get',
      path: '/api/domains/{domain}/stats',
      response: EXAMPLE,
    },
    {
      page: 'get-domain-related-machines',
      method: 'get',
      path: '/api/domains/{domain}/machines',
      response: MACHINES,
    },
    {
      page: 'get-user-related-machines',
      method: 'get',
      path: '/api/users/{id}/machines',
      response: MACHINES,
    },
    {
      page: 'get-all-vulnerabilities',
      method: 'get',
      path: '/api/vulnerabilities',
      response: { entity: 'Vulnerability', collection: true },
    },
    {
      page: 'get-vuln-by-software',
      method: 'get',
      path: '/api/Software/{id}/vulnerabilities',
      response: { entity: 'Vulnerability', collection: true },
    },
    {
      page: 'get-ti-indicators-collection',
      method: 'get',
      path: '/api/indicators',
      response: { entity: 'Indicator', collection: true },
    },
    {
      page: 'post-ti-indicator',
      method: 'post',
      path: '/api/indicators',
      response: { entity: 'Indicator' },
    },
    {
      page: 'delete-ti-indicator-by-id',
      method: 'delete',
      path: '/api/indicators/{id}',
      response: EMPTY,
    },
    {
      page: 'import-ti-indicators',
      method: 'post',
      path: '/api/indicators/import',
      response: EXAMPLE,
    },
    {
      page: 'batch-delete-ti-indicators',
      method: 'post',
      path: '/api/indicators/BatchDelete',
      response: EMPTY,
    },
  ],
};

/** The Microsoft Learn API references that can be converted, with the operations of each. */
export const LEARN_REFERENCES: readonly LearnReference[] = [DEFENDER_ENDPOINT];
