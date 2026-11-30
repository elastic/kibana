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
// every action input. Each input is a valid input of the action with one value changed. Every ID is a
// UUID, so a dot segment, a separator or any other non-UUID value is refused before a request exists.
const CASES: Array<[string, string, Record<string, unknown>, boolean]> = [
  // B-listMfaDevices-2
  ['listMfaDevices', 'required input userId missing', {}, false],
  // B-listMfaDevices-3
  ['listMfaDevices', 'userId empty', { userId: '' }, false],
  // B-listMfaDevices-4
  ['listMfaDevices', 'userId whitespace only', { userId: '   ' }, false],
  // B-listMfaDevices-5
  [
    'listMfaDevices',
    'userId at maximum length',
    { userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f' },
    true,
  ],
  // B-listMfaDevices-6
  [
    'listMfaDevices',
    'userId over maximum length',
    { userId: 'xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx' },
    false,
  ],
  // B-listMfaDevices-7
  [
    'listMfaDevices',
    "userId is a dot segment '.': one encoded segment or rejected, never another route",
    { userId: '.' },
    false,
  ],
  // B-listMfaDevices-8
  [
    'listMfaDevices',
    "userId is a dot segment '..': one encoded segment or rejected, never another route",
    { userId: '..' },
    false,
  ],
  // B-listMfaDevices-9
  [
    'listMfaDevices',
    "userId is a dot segment '%2e': one encoded segment or rejected, never another route",
    { userId: '%2e' },
    false,
  ],
  // B-listMfaDevices-10
  [
    'listMfaDevices',
    "userId is a dot segment '%2e%2e': one encoded segment or rejected, never another route",
    { userId: '%2e%2e' },
    false,
  ],
  // B-listMfaDevices-11
  [
    'listMfaDevices',
    "userId is a dot segment 'a/..': one encoded segment or rejected, never another route",
    { userId: 'a/..' },
    false,
  ],
  // B-listMfaDevices-12
  [
    'listMfaDevices',
    "userId is a dot segment '../x': one encoded segment or rejected, never another route",
    { userId: '../x' },
    false,
  ],
  // B-listMfaDevices-13
  ['listMfaDevices', "userId holds a path separator 'a%2fb'", { userId: 'a%2fb' }, false],
  // B-listMfaDevices-14
  ['listMfaDevices', "userId holds a path separator 'a%5cb'", { userId: 'a%5cb' }, false],
  // B-listMfaDevices-15
  ['listMfaDevices', "userId holds a path separator 'a/b'", { userId: 'a/b' }, false],
  // B-listMfaDevices-16
  ['listMfaDevices', "userId holds a path separator 'a\\\\b'", { userId: 'a\\b' }, false],
  // B-listMfaDevices-17
  ['listMfaDevices', "userId odd value ''", { userId: '' }, false],
  // B-listMfaDevices-18
  ['listMfaDevices', "userId odd value 'x/'", { userId: 'x/' }, false],
  // B-listMfaDevices-19
  ['listMfaDevices', "userId odd value 'x?y=1'", { userId: 'x?y=1' }, false],
  // B-listMfaDevices-20
  ['listMfaDevices', "userId odd value 'x#frag'", { userId: 'x#frag' }, false],
  // B-listMfaDevices-21
  [
    'listMfaDevices',
    "userId odd value 'xxxxxxxxxxxxxxxxxxxx'",
    { userId: 'x'.repeat(2049) },
    false,
  ],
  // B-listMfaDevices-22
  ['listMfaDevices', "userId odd value 'café-中文'", { userId: 'café-中文' }, false],
  // B-listMfaDevices-23
  [
    'listMfaDevices',
    'limit at its minimum',
    { userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f', limit: 1 },
    true,
  ],
  // B-listMfaDevices-24
  [
    'listMfaDevices',
    'limit below its minimum',
    { userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f', limit: 0 },
    false,
  ],
  // B-listMfaDevices-25
  ['listMfaDevices', 'limit is not a number', { userId: 'x', limit: 'not-a-number' }, false],
  // B-listMfaDevices-26
  [
    'listMfaDevices',
    'nextLink at maximum length',
    {
      userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f',
      nextLink: `https://api.pingone.com/v1/environments/env/activities?cursor=${'a'.repeat(1986)}`,
    },
    true,
  ],
  // B-listMfaDevices-27
  [
    'listMfaDevices',
    'nextLink over maximum length',
    { userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f', nextLink: 'x'.repeat(2049) },
    false,
  ],
  // B-listMfaDevices-28
  [
    'listMfaDevices',
    'optional limit with nextLink is refused',
    {
      userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f',
      limit: 1,
      nextLink: 'https://api.pingone.com/v1/environments/env/activities?cursor=abc',
    },
    false,
  ],
  // B-deleteMfaDevice-2
  [
    'deleteMfaDevice',
    'required input userId missing',
    { deviceId: '1d2c3b4a-5f6e-4d7c-8b9a-0f1e2d3c4b5a' },
    false,
  ],
  // B-deleteMfaDevice-3
  ['deleteMfaDevice', 'userId empty', { userId: '', deviceId: 'x' }, false],
  // B-deleteMfaDevice-4
  ['deleteMfaDevice', 'userId whitespace only', { userId: '   ', deviceId: 'x' }, false],
  // B-deleteMfaDevice-5
  [
    'deleteMfaDevice',
    'userId at maximum length',
    {
      userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f',
      deviceId: '1d2c3b4a-5f6e-4d7c-8b9a-0f1e2d3c4b5a',
    },
    true,
  ],
  // B-deleteMfaDevice-6
  [
    'deleteMfaDevice',
    'userId over maximum length',
    {
      userId: 'xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
      deviceId: '1d2c3b4a-5f6e-4d7c-8b9a-0f1e2d3c4b5a',
    },
    false,
  ],
  // B-deleteMfaDevice-7
  [
    'deleteMfaDevice',
    "userId is a dot segment '.': one encoded segment or rejected, never another route",
    { userId: '.', deviceId: 'x' },
    false,
  ],
  // B-deleteMfaDevice-8
  [
    'deleteMfaDevice',
    "userId is a dot segment '..': one encoded segment or rejected, never another route",
    { userId: '..', deviceId: 'x' },
    false,
  ],
  // B-deleteMfaDevice-9
  [
    'deleteMfaDevice',
    "userId is a dot segment '%2e': one encoded segment or rejected, never another route",
    { userId: '%2e', deviceId: 'x' },
    false,
  ],
  // B-deleteMfaDevice-10
  [
    'deleteMfaDevice',
    "userId is a dot segment '%2e%2e': one encoded segment or rejected, never another route",
    { userId: '%2e%2e', deviceId: 'x' },
    false,
  ],
  // B-deleteMfaDevice-11
  [
    'deleteMfaDevice',
    "userId is a dot segment 'a/..': one encoded segment or rejected, never another route",
    { userId: 'a/..', deviceId: 'x' },
    false,
  ],
  // B-deleteMfaDevice-12
  [
    'deleteMfaDevice',
    "userId is a dot segment '../x': one encoded segment or rejected, never another route",
    { userId: '../x', deviceId: 'x' },
    false,
  ],
  // B-deleteMfaDevice-13
  [
    'deleteMfaDevice',
    "userId holds a path separator 'a%2fb'",
    { userId: 'a%2fb', deviceId: 'x' },
    false,
  ],
  // B-deleteMfaDevice-14
  [
    'deleteMfaDevice',
    "userId holds a path separator 'a%5cb'",
    { userId: 'a%5cb', deviceId: 'x' },
    false,
  ],
  // B-deleteMfaDevice-15
  [
    'deleteMfaDevice',
    "userId holds a path separator 'a/b'",
    { userId: 'a/b', deviceId: 'x' },
    false,
  ],
  // B-deleteMfaDevice-16
  [
    'deleteMfaDevice',
    "userId holds a path separator 'a\\\\b'",
    { userId: 'a\\b', deviceId: 'x' },
    false,
  ],
  // B-deleteMfaDevice-17
  ['deleteMfaDevice', "userId odd value ''", { userId: '', deviceId: 'x' }, false],
  // B-deleteMfaDevice-18
  ['deleteMfaDevice', "userId odd value 'x/'", { userId: 'x/', deviceId: 'x' }, false],
  // B-deleteMfaDevice-19
  ['deleteMfaDevice', "userId odd value 'x?y=1'", { userId: 'x?y=1', deviceId: 'x' }, false],
  // B-deleteMfaDevice-20
  ['deleteMfaDevice', "userId odd value 'x#frag'", { userId: 'x#frag', deviceId: 'x' }, false],
  // B-deleteMfaDevice-21
  [
    'deleteMfaDevice',
    "userId odd value 'xxxxxxxxxxxxxxxxxxxx'",
    { userId: 'x'.repeat(2049), deviceId: 'x' },
    false,
  ],
  // B-deleteMfaDevice-22
  [
    'deleteMfaDevice',
    "userId odd value 'café-中文'",
    { userId: 'café-中文', deviceId: 'x' },
    false,
  ],
  // B-deleteMfaDevice-23
  [
    'deleteMfaDevice',
    'required input deviceId missing',
    { userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f' },
    false,
  ],
  // B-deleteMfaDevice-24
  ['deleteMfaDevice', 'deviceId empty', { userId: 'x', deviceId: '' }, false],
  // B-deleteMfaDevice-25
  ['deleteMfaDevice', 'deviceId whitespace only', { userId: 'x', deviceId: '   ' }, false],
  // B-deleteMfaDevice-26
  [
    'deleteMfaDevice',
    'deviceId at maximum length',
    {
      userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f',
      deviceId: '1d2c3b4a-5f6e-4d7c-8b9a-0f1e2d3c4b5a',
    },
    true,
  ],
  // B-deleteMfaDevice-27
  [
    'deleteMfaDevice',
    'deviceId over maximum length',
    {
      userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f',
      deviceId: 'xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
    },
    false,
  ],
  // B-deleteMfaDevice-28
  [
    'deleteMfaDevice',
    "deviceId is a dot segment '.': one encoded segment or rejected, never another route",
    { userId: 'x', deviceId: '.' },
    false,
  ],
  // B-deleteMfaDevice-29
  [
    'deleteMfaDevice',
    "deviceId is a dot segment '..': one encoded segment or rejected, never another route",
    { userId: 'x', deviceId: '..' },
    false,
  ],
  // B-deleteMfaDevice-30
  [
    'deleteMfaDevice',
    "deviceId is a dot segment '%2e': one encoded segment or rejected, never another route",
    { userId: 'x', deviceId: '%2e' },
    false,
  ],
  // B-deleteMfaDevice-31
  [
    'deleteMfaDevice',
    "deviceId is a dot segment '%2e%2e': one encoded segment or rejected, never another route",
    { userId: 'x', deviceId: '%2e%2e' },
    false,
  ],
  // B-deleteMfaDevice-32
  [
    'deleteMfaDevice',
    "deviceId is a dot segment 'a/..': one encoded segment or rejected, never another route",
    { userId: 'x', deviceId: 'a/..' },
    false,
  ],
  // B-deleteMfaDevice-33
  [
    'deleteMfaDevice',
    "deviceId is a dot segment '../x': one encoded segment or rejected, never another route",
    { userId: 'x', deviceId: '../x' },
    false,
  ],
  // B-deleteMfaDevice-34
  [
    'deleteMfaDevice',
    "deviceId holds a path separator 'a%2fb'",
    { userId: 'x', deviceId: 'a%2fb' },
    false,
  ],
  // B-deleteMfaDevice-35
  [
    'deleteMfaDevice',
    "deviceId holds a path separator 'a%5cb'",
    { userId: 'x', deviceId: 'a%5cb' },
    false,
  ],
  // B-deleteMfaDevice-36
  [
    'deleteMfaDevice',
    "deviceId holds a path separator 'a/b'",
    { userId: 'x', deviceId: 'a/b' },
    false,
  ],
  // B-deleteMfaDevice-37
  [
    'deleteMfaDevice',
    "deviceId holds a path separator 'a\\\\b'",
    { userId: 'x', deviceId: 'a\\b' },
    false,
  ],
  // B-deleteMfaDevice-38
  ['deleteMfaDevice', "deviceId odd value ''", { userId: 'x', deviceId: '' }, false],
  // B-deleteMfaDevice-39
  ['deleteMfaDevice', "deviceId odd value 'x/'", { userId: 'x', deviceId: 'x/' }, false],
  // B-deleteMfaDevice-40
  ['deleteMfaDevice', "deviceId odd value 'x?y=1'", { userId: 'x', deviceId: 'x?y=1' }, false],
  // B-deleteMfaDevice-41
  ['deleteMfaDevice', "deviceId odd value 'x#frag'", { userId: 'x', deviceId: 'x#frag' }, false],
  // B-deleteMfaDevice-42
  [
    'deleteMfaDevice',
    "deviceId odd value 'xxxxxxxxxxxxxxxxxxxx'",
    { userId: 'x', deviceId: 'x'.repeat(2049) },
    false,
  ],
  // B-deleteMfaDevice-43
  [
    'deleteMfaDevice',
    "deviceId odd value 'café-中文'",
    { userId: 'x', deviceId: 'café-中文' },
    false,
  ],
  // B-searchAuditActivities-2
  [
    'searchAuditActivities',
    'startTime at maximum length',
    {
      startTime: ' '.repeat(5) + '2026-11-01T00:00:00.123456789+05:30',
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
      endTime: ' '.repeat(5) + '2026-11-01T00:00:00.123456789+05:30',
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
];

describe('device and audit action input boundaries', () => {
  it.each(CASES)('%s: %s', (action, _title, input, accepted) => {
    expect(parseInput(action, input).success).toBe(accepted);
  });
});
