/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { parseInput } from './test_helpers';

// Limits, enums, required inputs, blank values, wrong types, optional pairs and unsafe path values of
// the searchAuditActivities input. Each input is a valid input of the action with one value changed. Every ID is a
// UUID, so a dot segment, a separator or any other non-UUID value is refused before a request exists.
const CASES: Array<[string, string, Record<string, unknown>, boolean]> = [
  // B-searchAuditActivities-2
  [
    'searchAuditActivities',
    'startTime at maximum length',
    {
      startTime: ' '.repeat(5) + '2026-11-01T00:00:00.123+05:30',
      endTime: '2026-11-02T00:00:00Z',
    },
    true,
  ],
  // B-searchAuditActivities-3
  [
    'searchAuditActivities',
    'startTime over maximum length',
    { startTime: 'xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx', endTime: '2026-11-02T00:00:00Z' },
    false,
  ],
  // B-searchAuditActivities-4
  [
    'searchAuditActivities',
    'endTime at maximum length',
    {
      endTime: ' '.repeat(5) + '2026-11-01T00:00:00.123+05:30',
      startTime: '2026-10-31T00:00:00Z',
    },
    true,
  ],
  // B-searchAuditActivities-5
  [
    'searchAuditActivities',
    'endTime over maximum length',
    { endTime: 'xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx', startTime: '2026-11-01T00:00:00Z' },
    false,
  ],
  // B-searchAuditActivities-6
  [
    'searchAuditActivities',
    'actorUserId at maximum length',
    {
      actorUserId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f',
      startTime: '2026-11-01T00:00:00Z',
      endTime: '2026-11-02T00:00:00Z',
    },
    true,
  ],
  // B-searchAuditActivities-7
  [
    'searchAuditActivities',
    'actorUserId over maximum length',
    {
      actorUserId: 'xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
      startTime: '2026-11-01T00:00:00Z',
      endTime: '2026-11-02T00:00:00Z',
    },
    false,
  ],
  // B-searchAuditActivities-8
  [
    'searchAuditActivities',
    'resourceId at maximum length',
    {
      resourceId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f',
      startTime: '2026-11-01T00:00:00Z',
      endTime: '2026-11-02T00:00:00Z',
    },
    true,
  ],
  // B-searchAuditActivities-9
  [
    'searchAuditActivities',
    'resourceId over maximum length',
    {
      resourceId: 'xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
      startTime: '2026-11-01T00:00:00Z',
      endTime: '2026-11-02T00:00:00Z',
    },
    false,
  ],
  // B-searchAuditActivities-10
  [
    'searchAuditActivities',
    'actionType at maximum length',
    {
      actionType: 'A'.repeat(100),
      startTime: '2026-11-01T00:00:00Z',
      endTime: '2026-11-02T00:00:00Z',
    },
    true,
  ],
  // B-searchAuditActivities-11
  [
    'searchAuditActivities',
    'actionType over maximum length',
    {
      actionType: 'x'.repeat(101),
      startTime: '2026-11-01T00:00:00Z',
      endTime: '2026-11-02T00:00:00Z',
    },
    false,
  ],
  // B-searchAuditActivities-12
  [
    'searchAuditActivities',
    'limit at its minimum',
    { limit: 1, startTime: '2026-11-01T00:00:00Z', endTime: '2026-11-02T00:00:00Z' },
    true,
  ],
  // B-searchAuditActivities-13
  [
    'searchAuditActivities',
    'limit below its minimum',
    { limit: 0, startTime: '2026-11-01T00:00:00Z', endTime: '2026-11-02T00:00:00Z' },
    false,
  ],
  // B-searchAuditActivities-14
  [
    'searchAuditActivities',
    'limit is not a number',
    { limit: 'not-a-number', startTime: '2026-11-01T00:00:00Z', endTime: '2026-11-02T00:00:00Z' },
    false,
  ],
  // B-searchAuditActivities-15
  [
    'searchAuditActivities',
    'nextLink at maximum length',
    {
      nextLink: `https://api.pingone.com/v1/environments/env/activities?cursor=${'a'.repeat(1986)}`,
    },
    true,
  ],
  // B-searchAuditActivities-16
  ['searchAuditActivities', 'nextLink over maximum length', { nextLink: 'x'.repeat(2049) }, false],
  // B-searchAuditActivities-17
  [
    'searchAuditActivities',
    'optional startTime with endTime',
    { startTime: '2026-11-01T00:00:00Z', endTime: '2026-11-02T00:00:00Z' },
    true,
  ],
  // B-searchAuditActivities-18
  [
    'searchAuditActivities',
    'optional startTime with actorUserId',
    {
      startTime: '2026-11-01T00:00:00Z',
      actorUserId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f',
      endTime: '2026-11-02T00:00:00Z',
    },
    true,
  ],
  // B-searchAuditActivities-19
  [
    'searchAuditActivities',
    'optional startTime with resourceId',
    {
      startTime: '2026-11-01T00:00:00Z',
      resourceId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f',
      endTime: '2026-11-02T00:00:00Z',
    },
    true,
  ],
  // B-searchAuditActivities-20
  [
    'searchAuditActivities',
    'optional startTime with actionType',
    {
      startTime: '2026-11-01T00:00:00Z',
      actionType: 'USER.ACCESS_ALLOWED',
      endTime: '2026-11-02T00:00:00Z',
    },
    true,
  ],
  // B-searchAuditActivities-21
  [
    'searchAuditActivities',
    'optional startTime with limit',
    { startTime: '2026-11-01T00:00:00Z', limit: 1, endTime: '2026-11-02T00:00:00Z' },
    true,
  ],
  // B-searchAuditActivities-22
  [
    'searchAuditActivities',
    'optional startTime with nextLink is refused',
    {
      startTime: '2026-11-01T00:00:00Z',
      nextLink: 'https://api.pingone.com/v1/environments/env/activities?cursor=abc',
    },
    false,
  ],
  // B-searchAuditActivities-23
  [
    'searchAuditActivities',
    'startTime with three fractional digits (milliseconds)',
    { startTime: '2026-11-01T00:00:00.123Z', endTime: '2026-11-02T00:00:00Z' },
    true,
  ],
  // B-searchAuditActivities-24
  [
    'searchAuditActivities',
    'startTime with four fractional digits is finer than a millisecond',
    { startTime: '2026-11-01T00:00:00.1234Z', endTime: '2026-11-02T00:00:00Z' },
    false,
  ],
  // B-searchAuditActivities-25
  [
    'searchAuditActivities',
    'endTime with nine fractional digits is finer than a millisecond',
    { startTime: '2026-11-01T00:00:00Z', endTime: '2026-11-02T00:00:00.123456789Z' },
    false,
  ],
];

describe('audit action input boundaries', () => {
  it.each(CASES)('%s: %s', (action, _title, input, accepted) => {
    expect(parseInput(action, input).success).toBe(accepted);
  });
});
