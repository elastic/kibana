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

export const TREND_VISION_ONE_CONNECTOR_TYPE_ID = '.trend_vision_one';
export const VENDOR = 'TrendAI Vision One';

const ENDPOINTS = defineEndpoints(endpointsJson);

/** United States, the first region of the product's API reference. */
export const DEFAULT_API_URL = serverUrl(ENDPOINTS, 'us');

/** The documented regions, by the id of their server in endpoints.json. */
const REGION_NAMES: ReadonlyArray<readonly [string, string]> = [
  ['us', 'United States'],
  ['de', 'Germany'],
  ['sg', 'Singapore'],
  ['jp', 'Japan'],
  ['au', 'Australia'],
  ['in', 'India'],
  ['ae', 'United Arab Emirates'],
  ['uk', 'United Kingdom'],
  ['ca', 'Canada'],
  ['za', 'South Africa'],
  ['id', 'Indonesia'],
];

/** The documented regional API hosts, as listed in the product's API reference. */
export const REGION_HOSTS: Readonly<Record<string, string>> = Object.fromEntries(
  REGION_NAMES.map(([serverId, region]) => [region, new URL(serverUrl(ENDPOINTS, serverId)).host])
);

/** The top-level fields of an Observed Attack Techniques detection (vendor spec, GET /v3.0/oat/detections). */
export const OAT_FIELDS = [
  'detail',
  'detectedDateTime',
  'endpoint',
  'entityName',
  'entityType',
  'filters',
  'ingestedDateTime',
  'source',
  'uuid',
] as const;

export const API_PREFIX = '/v3.0';
export const REQUEST_TIMEOUT_MS = 60_000;
/**
 * updateAlertStatus without an etag reads the alert, then sends the PATCH: the PATCH gets the time
 * left of this shared deadline (up to REQUEST_TIMEOUT_MS), so both stay under the execute API's 120 s.
 */
export const UPDATE_ALERT_DEADLINE_MS = 100_000;

export const ENDPOINT_FILTER_MAX = 1024;
export const OAT_FILTER_MAX = 4000;
/** Largest page size of each list action; a caller nextLink may not ask for more. */
export const ENDPOINT_TOP_MAX = 200;
export const OAT_TOP_MAX = 100;
/** Characters above U+00FF are silently removed from an HTTP header by the HTTP client. */
export const ABOVE_LATIN1 = /[\u0100-\uffff]/;

/** Deprecated by the product: removed from every returned alert and never sent. */
export const DEPRECATED_ALERT_FIELD = 'investigationStatus';

export const ALERT_STATUSES = ['Open', 'In Progress', 'Closed'] as const;
export const INVESTIGATION_RESULTS = [
  'No Findings',
  'Noteworthy',
  'True Positive',
  'False Positive',
  'Benign True Positive',
  'Other Findings',
] as const;
export const ALERT_SEVERITIES = ['critical', 'high', 'medium', 'low'] as const;
export const DATE_TIME_TARGETS = [
  'createdDateTime',
  'updatedDateTime',
  'firstInvestigatedDateTime',
] as const;

export const OBJECT_TYPES = [
  'url',
  'domain',
  'ip',
  'fileSha1',
  'fileSha256',
  'senderMailAddress',
] as const;
export type ObjectType = (typeof OBJECT_TYPES)[number];

/** Per-type value limits from the product's suspicious object schemas. */
export const OBJECT_VALUE_MAX: Readonly<Record<ObjectType, number>> = {
  url: 2048,
  domain: 253,
  ip: 39,
  fileSha1: 40,
  fileSha256: 64,
  senderMailAddress: 320,
};

export const ENDPOINT_SELECT_FIELDS = [
  'endpointName',
  'osName',
  'type',
  'ipAddresses',
  'isolationStatus',
  'osPlatform',
  'osVersion',
  'osKernelVersion',
  'osArchitecture',
  'cpuArchitecture',
  'displayName',
  'agentGuid',
  'lastLoggedOnUser',
  'lastUsedIp',
  'serviceGatewayOrProxy',
  'serialNumber',
  'versionControlPolicy',
  'agentUpdatePolicy',
  'agentUpdateStatus',
  'creditAllocatedLicenses',
  'securityPolicy',
  'securityPolicyOverriddenStatus',
  'eppAgentComponentVersion',
  'eppAgentComponentUpdatePolicy',
  'eppAgentComponentUpdateStatus',
  'eppAgentKernelSupportPackageVersion',
  'eppAgentProtectionManager',
  'eppAgentProductNames',
  'eppAgentEndpointGroup',
  'eppAgentStatus',
  'eppAgentPolicyName',
  'eppAgentVersion',
  'eppAgentLastConnectedDateTime',
  'eppAgentLastScannedDateTime',
  'eppAgentInstalledComponentIds',
  'eppAgentPatterns',
  'edrSensorEndpointGroup',
  'edrSensorProductNames',
  'edrSensorVersion',
  'edrSensorComponentUpdatePolicy',
  'edrSensorComponentUpdateStatus',
  'edrSensorKernelSupportPackageVersion',
  'edrSensorConnectivity',
  'edrSensorLastConnectedDateTime',
  'edrSensorStatus',
  'edrSensorAdvancedRiskTelemetryStatus',
  'edrSensorPatterns',
  'eppAgentVirtualMachineDetailsCloudInstanceId',
  'eppAgentVirtualMachineDetailsCloudProvider',
  'eppAgentVirtualMachineDetailsCloudAccountId',
  'eppAgentVirtualMachineDetailsPowerState',
] as const;
