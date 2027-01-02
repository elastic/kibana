/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { describeInputFormats } from '../../test/input_formats';
import { HarfangLab } from './harfanglab';

describeInputFormats(HarfangLab, [
  ...['agentId', 'groupId', 'jobId', 'sourceId'].map((field) => ({
    field,
    accepts: ['0fae71cf-ebde-4533-a50c-b3c0290378db', '42', 'aB3_dE-f9_x'],
    rejects: ['', '..', 'a/b', 'a b'],
  })),
  ...['from', 'to', 'createdAfter', 'updatedAfter'].map((field) => ({
    field,
    accepts: ['2026-01-31T09:00:00Z', '2026-01-31T09:00:00.123+01:00'],
    rejects: ['2026-01-31', '2026-01-31T09:00:00'],
  })),
  {
    field: 'ipAddress',
    accepts: ['203.0.113.7', '2001:db8::1'],
    rejects: ['edr.example.com', '203.0.113.0/24', ''],
  },
]);
