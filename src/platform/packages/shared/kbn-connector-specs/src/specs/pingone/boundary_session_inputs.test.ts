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
  // B-revokeUserSessions-2
  ['revokeUserSessions', 'required input userId missing', {}, false],
  // B-revokeUserSessions-3
  ['revokeUserSessions', 'userId empty', { userId: '' }, false],
  // B-revokeUserSessions-4
  ['revokeUserSessions', 'userId whitespace only', { userId: '   ' }, false],
  // B-revokeUserSessions-5
  [
    'revokeUserSessions',
    'userId at maximum length',
    { userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f' },
    true,
  ],
  // B-revokeUserSessions-6
  [
    'revokeUserSessions',
    'userId over maximum length',
    { userId: 'xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx' },
    false,
  ],
  // B-revokeUserSessions-7
  [
    'revokeUserSessions',
    "userId is a dot segment '.': one encoded segment or rejected, never another route",
    { userId: '.' },
    false,
  ],
  // B-revokeUserSessions-8
  [
    'revokeUserSessions',
    "userId is a dot segment '..': one encoded segment or rejected, never another route",
    { userId: '..' },
    false,
  ],
  // B-revokeUserSessions-9
  [
    'revokeUserSessions',
    "userId is a dot segment '%2e': one encoded segment or rejected, never another route",
    { userId: '%2e' },
    false,
  ],
  // B-revokeUserSessions-10
  [
    'revokeUserSessions',
    "userId is a dot segment '%2e%2e': one encoded segment or rejected, never another route",
    { userId: '%2e%2e' },
    false,
  ],
  // B-revokeUserSessions-11
  [
    'revokeUserSessions',
    "userId is a dot segment 'a/..': one encoded segment or rejected, never another route",
    { userId: 'a/..' },
    false,
  ],
  // B-revokeUserSessions-12
  [
    'revokeUserSessions',
    "userId is a dot segment '../x': one encoded segment or rejected, never another route",
    { userId: '../x' },
    false,
  ],
  // B-revokeUserSessions-13
  ['revokeUserSessions', "userId holds a path separator 'a%2fb'", { userId: 'a%2fb' }, false],
  // B-revokeUserSessions-14
  ['revokeUserSessions', "userId holds a path separator 'a%5cb'", { userId: 'a%5cb' }, false],
  // B-revokeUserSessions-15
  ['revokeUserSessions', "userId holds a path separator 'a/b'", { userId: 'a/b' }, false],
  // B-revokeUserSessions-16
  ['revokeUserSessions', "userId holds a path separator 'a\\\\b'", { userId: 'a\\b' }, false],
  // B-revokeUserSessions-17
  ['revokeUserSessions', "userId odd value ''", { userId: '' }, false],
  // B-revokeUserSessions-18
  ['revokeUserSessions', "userId odd value 'x/'", { userId: 'x/' }, false],
  // B-revokeUserSessions-19
  ['revokeUserSessions', "userId odd value 'x?y=1'", { userId: 'x?y=1' }, false],
  // B-revokeUserSessions-20
  ['revokeUserSessions', "userId odd value 'x#frag'", { userId: 'x#frag' }, false],
  // B-revokeUserSessions-21
  [
    'revokeUserSessions',
    "userId odd value 'xxxxxxxxxxxxxxxxxxxx'",
    { userId: 'x'.repeat(2049) },
    false,
  ],
  // B-revokeUserSessions-22
  ['revokeUserSessions', "userId odd value 'café-中文'", { userId: 'café-中文' }, false],
  // B-forcePasswordChange-2
  ['forcePasswordChange', 'required input userId missing', {}, false],
  // B-forcePasswordChange-3
  ['forcePasswordChange', 'userId empty', { userId: '' }, false],
  // B-forcePasswordChange-4
  ['forcePasswordChange', 'userId whitespace only', { userId: '   ' }, false],
  // B-forcePasswordChange-5
  [
    'forcePasswordChange',
    'userId at maximum length',
    { userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f' },
    true,
  ],
  // B-forcePasswordChange-6
  [
    'forcePasswordChange',
    'userId over maximum length',
    { userId: 'xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx' },
    false,
  ],
  // B-forcePasswordChange-7
  [
    'forcePasswordChange',
    "userId is a dot segment '.': one encoded segment or rejected, never another route",
    { userId: '.' },
    false,
  ],
  // B-forcePasswordChange-8
  [
    'forcePasswordChange',
    "userId is a dot segment '..': one encoded segment or rejected, never another route",
    { userId: '..' },
    false,
  ],
  // B-forcePasswordChange-9
  [
    'forcePasswordChange',
    "userId is a dot segment '%2e': one encoded segment or rejected, never another route",
    { userId: '%2e' },
    false,
  ],
  // B-forcePasswordChange-10
  [
    'forcePasswordChange',
    "userId is a dot segment '%2e%2e': one encoded segment or rejected, never another route",
    { userId: '%2e%2e' },
    false,
  ],
  // B-forcePasswordChange-11
  [
    'forcePasswordChange',
    "userId is a dot segment 'a/..': one encoded segment or rejected, never another route",
    { userId: 'a/..' },
    false,
  ],
  // B-forcePasswordChange-12
  [
    'forcePasswordChange',
    "userId is a dot segment '../x': one encoded segment or rejected, never another route",
    { userId: '../x' },
    false,
  ],
  // B-forcePasswordChange-13
  ['forcePasswordChange', "userId holds a path separator 'a%2fb'", { userId: 'a%2fb' }, false],
  // B-forcePasswordChange-14
  ['forcePasswordChange', "userId holds a path separator 'a%5cb'", { userId: 'a%5cb' }, false],
  // B-forcePasswordChange-15
  ['forcePasswordChange', "userId holds a path separator 'a/b'", { userId: 'a/b' }, false],
  // B-forcePasswordChange-16
  ['forcePasswordChange', "userId holds a path separator 'a\\\\b'", { userId: 'a\\b' }, false],
  // B-forcePasswordChange-17
  ['forcePasswordChange', "userId odd value ''", { userId: '' }, false],
  // B-forcePasswordChange-18
  ['forcePasswordChange', "userId odd value 'x/'", { userId: 'x/' }, false],
  // B-forcePasswordChange-19
  ['forcePasswordChange', "userId odd value 'x?y=1'", { userId: 'x?y=1' }, false],
  // B-forcePasswordChange-20
  ['forcePasswordChange', "userId odd value 'x#frag'", { userId: 'x#frag' }, false],
  // B-forcePasswordChange-21
  [
    'forcePasswordChange',
    "userId odd value 'xxxxxxxxxxxxxxxxxxxx'",
    { userId: 'x'.repeat(2049) },
    false,
  ],
  // B-forcePasswordChange-22
  ['forcePasswordChange', "userId odd value 'café-中文'", { userId: 'café-中文' }, false],
  // B-getUserGroups-2
  ['getUserGroups', 'required input userId missing', {}, false],
  // B-getUserGroups-3
  ['getUserGroups', 'userId empty', { userId: '' }, false],
  // B-getUserGroups-4
  ['getUserGroups', 'userId whitespace only', { userId: '   ' }, false],
  // B-getUserGroups-5
  [
    'getUserGroups',
    'userId at maximum length',
    { userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f' },
    true,
  ],
  // B-getUserGroups-6
  [
    'getUserGroups',
    'userId over maximum length',
    { userId: 'xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx' },
    false,
  ],
  // B-getUserGroups-7
  [
    'getUserGroups',
    "userId is a dot segment '.': one encoded segment or rejected, never another route",
    { userId: '.' },
    false,
  ],
  // B-getUserGroups-8
  [
    'getUserGroups',
    "userId is a dot segment '..': one encoded segment or rejected, never another route",
    { userId: '..' },
    false,
  ],
  // B-getUserGroups-9
  [
    'getUserGroups',
    "userId is a dot segment '%2e': one encoded segment or rejected, never another route",
    { userId: '%2e' },
    false,
  ],
  // B-getUserGroups-10
  [
    'getUserGroups',
    "userId is a dot segment '%2e%2e': one encoded segment or rejected, never another route",
    { userId: '%2e%2e' },
    false,
  ],
  // B-getUserGroups-11
  [
    'getUserGroups',
    "userId is a dot segment 'a/..': one encoded segment or rejected, never another route",
    { userId: 'a/..' },
    false,
  ],
  // B-getUserGroups-12
  [
    'getUserGroups',
    "userId is a dot segment '../x': one encoded segment or rejected, never another route",
    { userId: '../x' },
    false,
  ],
  // B-getUserGroups-13
  ['getUserGroups', "userId holds a path separator 'a%2fb'", { userId: 'a%2fb' }, false],
  // B-getUserGroups-14
  ['getUserGroups', "userId holds a path separator 'a%5cb'", { userId: 'a%5cb' }, false],
  // B-getUserGroups-15
  ['getUserGroups', "userId holds a path separator 'a/b'", { userId: 'a/b' }, false],
  // B-getUserGroups-16
  ['getUserGroups', "userId holds a path separator 'a\\\\b'", { userId: 'a\\b' }, false],
  // B-getUserGroups-17
  ['getUserGroups', "userId odd value ''", { userId: '' }, false],
  // B-getUserGroups-18
  ['getUserGroups', "userId odd value 'x/'", { userId: 'x/' }, false],
  // B-getUserGroups-19
  ['getUserGroups', "userId odd value 'x?y=1'", { userId: 'x?y=1' }, false],
  // B-getUserGroups-20
  ['getUserGroups', "userId odd value 'x#frag'", { userId: 'x#frag' }, false],
  // B-getUserGroups-21
  ['getUserGroups', "userId odd value 'xxxxxxxxxxxxxxxxxxxx'", { userId: 'x'.repeat(2049) }, false],
  // B-getUserGroups-22
  ['getUserGroups', "userId odd value 'café-中文'", { userId: 'café-中文' }, false],
  // B-getUserGroups-23
  [
    'getUserGroups',
    'limit at its minimum',
    { userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f', limit: 1 },
    true,
  ],
  // B-getUserGroups-24
  [
    'getUserGroups',
    'limit below its minimum',
    { userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f', limit: 0 },
    false,
  ],
  // B-getUserGroups-25
  [
    'getUserGroups',
    'limit at its maximum',
    { userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f', limit: 1000 },
    true,
  ],
  // B-getUserGroups-26
  [
    'getUserGroups',
    'limit above its maximum',
    { userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f', limit: 1001 },
    false,
  ],
  // B-getUserGroups-27
  [
    'getUserGroups',
    'limit is not a number',
    { userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f', limit: 'not-a-number' },
    false,
  ],
  // B-getUserGroups-28
  [
    'getUserGroups',
    'nextLink at maximum length',
    {
      userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f',
      nextLink: `https://api.pingone.com/v1/environments/env/activities?cursor=${'a'.repeat(1986)}`,
    },
    true,
  ],
  // B-getUserGroups-29
  [
    'getUserGroups',
    'nextLink over maximum length',
    { userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f', nextLink: 'x'.repeat(2049) },
    false,
  ],
  // B-getUserGroups-30
  [
    'getUserGroups',
    'optional limit with nextLink is refused',
    {
      userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f',
      limit: 1,
      nextLink: 'https://api.pingone.com/v1/environments/env/activities?cursor=abc',
    },
    false,
  ],
  // B-listUserSessions-2
  ['listUserSessions', 'required input userId missing', {}, false],
  // B-listUserSessions-3
  ['listUserSessions', 'userId empty', { userId: '' }, false],
  // B-listUserSessions-4
  ['listUserSessions', 'userId whitespace only', { userId: '   ' }, false],
  // B-listUserSessions-5
  [
    'listUserSessions',
    'userId at maximum length',
    { userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f' },
    true,
  ],
  // B-listUserSessions-6
  [
    'listUserSessions',
    'userId over maximum length',
    { userId: 'xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx' },
    false,
  ],
  // B-listUserSessions-7
  [
    'listUserSessions',
    "userId is a dot segment '.': one encoded segment or rejected, never another route",
    { userId: '.' },
    false,
  ],
  // B-listUserSessions-8
  [
    'listUserSessions',
    "userId is a dot segment '..': one encoded segment or rejected, never another route",
    { userId: '..' },
    false,
  ],
  // B-listUserSessions-9
  [
    'listUserSessions',
    "userId is a dot segment '%2e': one encoded segment or rejected, never another route",
    { userId: '%2e' },
    false,
  ],
  // B-listUserSessions-10
  [
    'listUserSessions',
    "userId is a dot segment '%2e%2e': one encoded segment or rejected, never another route",
    { userId: '%2e%2e' },
    false,
  ],
  // B-listUserSessions-11
  [
    'listUserSessions',
    "userId is a dot segment 'a/..': one encoded segment or rejected, never another route",
    { userId: 'a/..' },
    false,
  ],
  // B-listUserSessions-12
  [
    'listUserSessions',
    "userId is a dot segment '../x': one encoded segment or rejected, never another route",
    { userId: '../x' },
    false,
  ],
  // B-listUserSessions-13
  ['listUserSessions', "userId holds a path separator 'a%2fb'", { userId: 'a%2fb' }, false],
  // B-listUserSessions-14
  ['listUserSessions', "userId holds a path separator 'a%5cb'", { userId: 'a%5cb' }, false],
  // B-listUserSessions-15
  ['listUserSessions', "userId holds a path separator 'a/b'", { userId: 'a/b' }, false],
  // B-listUserSessions-16
  ['listUserSessions', "userId holds a path separator 'a\\\\b'", { userId: 'a\\b' }, false],
  // B-listUserSessions-17
  ['listUserSessions', "userId odd value ''", { userId: '' }, false],
  // B-listUserSessions-18
  ['listUserSessions', "userId odd value 'x/'", { userId: 'x/' }, false],
  // B-listUserSessions-19
  ['listUserSessions', "userId odd value 'x?y=1'", { userId: 'x?y=1' }, false],
  // B-listUserSessions-20
  ['listUserSessions', "userId odd value 'x#frag'", { userId: 'x#frag' }, false],
  // B-listUserSessions-21
  [
    'listUserSessions',
    "userId odd value 'xxxxxxxxxxxxxxxxxxxx'",
    { userId: 'x'.repeat(2049) },
    false,
  ],
  // B-listUserSessions-22
  ['listUserSessions', "userId odd value 'café-中文'", { userId: 'café-中文' }, false],
];

describe('session action input boundaries', () => {
  it.each(CASES)('%s: %s', (action, _title, input, accepted) => {
    expect(parseInput(action, input).success).toBe(accepted);
  });
});
