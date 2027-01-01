/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export const THREATCONNECT_CONNECTOR_TYPE_ID = '.threatconnect';
export const DEFAULT_URL = 'https://app.threatconnect.com';
export const API_PREFIX = '/api/v3';

/** Indicator types the connector creates and filters on (ThreatConnect `type` / TQL `typeName`). */
export const INDICATOR_TYPES = [
  'Address',
  'EmailAddress',
  'File',
  'Host',
  'URL',
  'ASN',
  'CIDR',
  'Email Subject',
  'Hashtag',
  'Mutex',
  'Registry Key',
  'User Agent',
  'IT Asset',
] as const;
export type IndicatorType = (typeof INDICATOR_TYPES)[number];

/** The body field that carries the indicator value, per type (File is chosen by hash length). */
export const INDICATOR_VALUE_FIELD: Record<Exclude<IndicatorType, 'File'>, string> = {
  Address: 'ip',
  EmailAddress: 'address',
  Host: 'hostName',
  URL: 'text',
  ASN: 'AS Number',
  CIDR: 'Block',
  'Email Subject': 'Subject',
  Hashtag: 'Hashtag',
  Mutex: 'Mutex',
  'Registry Key': 'Key Name',
  'User Agent': 'User Agent String',
  'IT Asset': 'Asset',
};

/** MD5, SHA1 and SHA256 hex lengths and the File indicator field each one fills. */
export const FILE_HASH_FIELD: Record<number, string> = { 32: 'md5', 40: 'sha1', 64: 'sha256' };

/**
 * The TQL parameter of each File hash, by hex length. The summary of a File indicator with more than
 * one hash is `MD5 : SHA1 : SHA256`, so only these parameters match a single hash.
 */
export const FILE_HASH_TQL: Record<number, string> = { 32: 'value1', 40: 'value2', 64: 'value3' };

/** One MD5, SHA1 or SHA256 hex hash. */
export const FILE_HASH = /^([0-9a-fA-F]{32}|[0-9a-fA-F]{40}|[0-9a-fA-F]{64})$/;

export const REGISTRY_VALUE_TYPES = [
  'REG_NONE',
  'REG_BINARY',
  'REG_DWORD',
  'REG_DWORD_LITTLE_ENDIAN',
  'REG_DWORD_BIG_ENDIAN',
  'REG_EXPAND_SZ',
  'REG_LINK',
  'REG_MULTI_SZ',
  'REG_QWORD',
  'REG_QWORD_LITTLE_ENDIAN',
  'REG_SZ',
] as const;

export const GROUP_TYPES = ['Incident', 'Event', 'Threat', 'Campaign', 'Adversary'] as const;

export const INCIDENT_STATUSES = [
  'New',
  'Open',
  'Stalled',
  'Containment Achieved',
  'Restoration Achieved',
  'Incident Reported',
  'Closed',
  'Rejected',
  'Deleted',
] as const;

export const EVENT_STATUSES = [
  'New',
  'In Progress',
  'Needs Review',
  'Escalated',
  'False Positive',
  'No Further Action',
  'Completed',
  'Reopened',
] as const;

export const GROUP_STATUSES = [...new Set([...INCIDENT_STATUSES, ...EVENT_STATUSES])] as [
  string,
  ...string[],
];

export const TAG_MODES = ['append', 'delete', 'replace'] as const;

export const CASE_STATUSES = ['Open', 'Closed'] as const;
export const CASE_SEVERITIES = ['Low', 'Medium', 'High', 'Critical'] as const;
export const CASE_RESOLUTIONS = [
  'Containment Achieved',
  'Deferred / Delayed',
  'Escalated',
  'False Positive',
  'In Progress / Investigating',
  'Not Specified',
  'Rejected',
  'Restoration Achieved',
] as const;
export const TASK_STATUSES = ['Pending', 'Open', 'Reopened', 'Closed'] as const;

/** Largest id JavaScript keeps exact; live ThreatConnect ids are around 2.25e15. */
export const ID_MAX = Number.MAX_SAFE_INTEGER;
/** Bounds from the instance's own OPTIONS answers (tags, notes, case text) or chosen by the connector. */
export const SHORT_TEXT_MAX = 255;
export const TAG_MAX = 128;
export const LIST_MAX = 1000;
export const INDICATOR_VALUE_MAX = 2048;
export const ATTRIBUTE_VALUE_MAX = 102400;
export const TQL_MAX = 4000;
export const GROUP_NAME_MAX = 500;
export const CASE_DESCRIPTION_MAX = 4000;
export const NOTE_MAX = 65500;
export const ARTIFACT_TYPE_MAX = 100;
export const ARTIFACT_SUMMARY_MAX = 500;
export const ARTIFACT_SOURCE_MAX = 100;
export const TASK_DESCRIPTION_MAX = 1500;
export const RESULT_LIMIT_DEFAULT = 25;
export const RESULT_LIMIT_MAX = 100;
