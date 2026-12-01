/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export const TELEMETRY_SAVED_OBJECT_TYPE = 'telemetry';
export const TELEMETRY_SAVED_OBJECT_ID = 'telemetry';

export const PUBLIC_CONFIG_PATH = '/api/telemetry/v2/config';
export const INTERNAL_CONFIG_PATH = '/internal/telemetry/config';
export const OPT_IN_PATH = '/internal/telemetry/optIn';
export const LAST_REPORTED_PATH = '/internal/telemetry/last_reported';
export const USER_HAS_SEEN_NOTICE_PATH = '/internal/telemetry/userHasSeenNotice';

const COMMON_HEADERS = {
  'kbn-xsrf': 'some-xsrf-token',
  'x-elastic-internal-origin': 'kibana',
};

export const INTERNAL_HEADERS = { ...COMMON_HEADERS, 'elastic-api-version': '2' };
export const PUBLIC_HEADERS = { ...COMMON_HEADERS, 'elastic-api-version': '2023-10-31' };
