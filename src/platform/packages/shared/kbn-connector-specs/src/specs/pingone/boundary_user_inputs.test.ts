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
  // B-getUser-2
  ['getUser', 'userId at maximum length', { userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f' }, true],
  // B-getUser-3
  [
    'getUser',
    'userId over maximum length',
    { userId: 'xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx' },
    false,
  ],
  // B-getUser-4
  [
    'getUser',
    "userId is a dot segment '.': one encoded segment or rejected, never another route",
    { userId: '.' },
    false,
  ],
  // B-getUser-5
  [
    'getUser',
    "userId is a dot segment '..': one encoded segment or rejected, never another route",
    { userId: '..' },
    false,
  ],
  // B-getUser-6
  [
    'getUser',
    "userId is a dot segment '%2e': one encoded segment or rejected, never another route",
    { userId: '%2e' },
    false,
  ],
  // B-getUser-7
  [
    'getUser',
    "userId is a dot segment '%2e%2e': one encoded segment or rejected, never another route",
    { userId: '%2e%2e' },
    false,
  ],
  // B-getUser-8
  [
    'getUser',
    "userId is a dot segment 'a/..': one encoded segment or rejected, never another route",
    { userId: 'a/..' },
    false,
  ],
  // B-getUser-9
  [
    'getUser',
    "userId is a dot segment '../x': one encoded segment or rejected, never another route",
    { userId: '../x' },
    false,
  ],
  // B-getUser-10
  ['getUser', "userId holds a path separator 'a%2fb'", { userId: 'a%2fb' }, false],
  // B-getUser-11
  ['getUser', "userId holds a path separator 'a%5cb'", { userId: 'a%5cb' }, false],
  // B-getUser-12
  ['getUser', "userId holds a path separator 'a/b'", { userId: 'a/b' }, false],
  // B-getUser-13
  ['getUser', "userId holds a path separator 'a\\\\b'", { userId: 'a\\b' }, false],
  // B-getUser-14
  ['getUser', "userId odd value ''", { userId: '' }, false],
  // B-getUser-15
  ['getUser', "userId odd value 'x/'", { userId: 'x/' }, false],
  // B-getUser-16
  ['getUser', "userId odd value 'x?y=1'", { userId: 'x?y=1' }, false],
  // B-getUser-17
  ['getUser', "userId odd value 'x#frag'", { userId: 'x#frag' }, false],
  // B-getUser-18
  ['getUser', "userId odd value 'xxxxxxxxxxxxxxxxxxxx'", { userId: 'x'.repeat(2049) }, false],
  // B-getUser-19
  ['getUser', "userId odd value 'café-中文'", { userId: 'café-中文' }, false],
  // B-getUser-20
  ['getUser', 'username at maximum length', { username: 'x'.repeat(256) }, true],
  // B-getUser-21
  ['getUser', 'username over maximum length', { username: 'x'.repeat(257) }, false],
  // B-getUser-22
  ['getUser', 'email at maximum length', { email: 'x'.repeat(256) }, true],
  // B-getUser-23
  ['getUser', 'email over maximum length', { email: 'x'.repeat(257) }, false],
  // B-getUser-24
  [
    'getUser',
    'optional userId with username is refused',
    { userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f', username: 'alice' },
    false,
  ],
  // B-getUser-25
  [
    'getUser',
    'optional userId with email is refused',
    { userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f', email: 'alice@example.com' },
    false,
  ],
  // B-getUser-26
  [
    'getUser',
    'optional username with email is refused',
    { username: 'alice', email: 'alice@example.com' },
    false,
  ],
  // B-disableUser-2
  ['disableUser', 'required input userId missing', {}, false],
  // B-disableUser-3
  ['disableUser', 'userId empty', { userId: '' }, false],
  // B-disableUser-4
  ['disableUser', 'userId whitespace only', { userId: '   ' }, false],
  // B-disableUser-5
  [
    'disableUser',
    'userId at maximum length',
    { userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f' },
    true,
  ],
  // B-disableUser-6
  [
    'disableUser',
    'userId over maximum length',
    { userId: 'xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx' },
    false,
  ],
  // B-disableUser-7
  [
    'disableUser',
    "userId is a dot segment '.': one encoded segment or rejected, never another route",
    { userId: '.' },
    false,
  ],
  // B-disableUser-8
  [
    'disableUser',
    "userId is a dot segment '..': one encoded segment or rejected, never another route",
    { userId: '..' },
    false,
  ],
  // B-disableUser-9
  [
    'disableUser',
    "userId is a dot segment '%2e': one encoded segment or rejected, never another route",
    { userId: '%2e' },
    false,
  ],
  // B-disableUser-10
  [
    'disableUser',
    "userId is a dot segment '%2e%2e': one encoded segment or rejected, never another route",
    { userId: '%2e%2e' },
    false,
  ],
  // B-disableUser-11
  [
    'disableUser',
    "userId is a dot segment 'a/..': one encoded segment or rejected, never another route",
    { userId: 'a/..' },
    false,
  ],
  // B-disableUser-12
  [
    'disableUser',
    "userId is a dot segment '../x': one encoded segment or rejected, never another route",
    { userId: '../x' },
    false,
  ],
  // B-disableUser-13
  ['disableUser', "userId holds a path separator 'a%2fb'", { userId: 'a%2fb' }, false],
  // B-disableUser-14
  ['disableUser', "userId holds a path separator 'a%5cb'", { userId: 'a%5cb' }, false],
  // B-disableUser-15
  ['disableUser', "userId holds a path separator 'a/b'", { userId: 'a/b' }, false],
  // B-disableUser-16
  ['disableUser', "userId holds a path separator 'a\\\\b'", { userId: 'a\\b' }, false],
  // B-disableUser-17
  ['disableUser', "userId odd value ''", { userId: '' }, false],
  // B-disableUser-18
  ['disableUser', "userId odd value 'x/'", { userId: 'x/' }, false],
  // B-disableUser-19
  ['disableUser', "userId odd value 'x?y=1'", { userId: 'x?y=1' }, false],
  // B-disableUser-20
  ['disableUser', "userId odd value 'x#frag'", { userId: 'x#frag' }, false],
  // B-disableUser-21
  ['disableUser', "userId odd value 'xxxxxxxxxxxxxxxxxxxx'", { userId: 'x'.repeat(2049) }, false],
  // B-disableUser-22
  ['disableUser', "userId odd value 'café-中文'", { userId: 'café-中文' }, false],
  // B-enableUser-2
  ['enableUser', 'required input userId missing', {}, false],
  // B-enableUser-3
  ['enableUser', 'userId empty', { userId: '' }, false],
  // B-enableUser-4
  ['enableUser', 'userId whitespace only', { userId: '   ' }, false],
  // B-enableUser-5
  [
    'enableUser',
    'userId at maximum length',
    { userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f' },
    true,
  ],
  // B-enableUser-6
  [
    'enableUser',
    'userId over maximum length',
    { userId: 'xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx' },
    false,
  ],
  // B-enableUser-7
  [
    'enableUser',
    "userId is a dot segment '.': one encoded segment or rejected, never another route",
    { userId: '.' },
    false,
  ],
  // B-enableUser-8
  [
    'enableUser',
    "userId is a dot segment '..': one encoded segment or rejected, never another route",
    { userId: '..' },
    false,
  ],
  // B-enableUser-9
  [
    'enableUser',
    "userId is a dot segment '%2e': one encoded segment or rejected, never another route",
    { userId: '%2e' },
    false,
  ],
  // B-enableUser-10
  [
    'enableUser',
    "userId is a dot segment '%2e%2e': one encoded segment or rejected, never another route",
    { userId: '%2e%2e' },
    false,
  ],
  // B-enableUser-11
  [
    'enableUser',
    "userId is a dot segment 'a/..': one encoded segment or rejected, never another route",
    { userId: 'a/..' },
    false,
  ],
  // B-enableUser-12
  [
    'enableUser',
    "userId is a dot segment '../x': one encoded segment or rejected, never another route",
    { userId: '../x' },
    false,
  ],
  // B-enableUser-13
  ['enableUser', "userId holds a path separator 'a%2fb'", { userId: 'a%2fb' }, false],
  // B-enableUser-14
  ['enableUser', "userId holds a path separator 'a%5cb'", { userId: 'a%5cb' }, false],
  // B-enableUser-15
  ['enableUser', "userId holds a path separator 'a/b'", { userId: 'a/b' }, false],
  // B-enableUser-16
  ['enableUser', "userId holds a path separator 'a\\\\b'", { userId: 'a\\b' }, false],
  // B-enableUser-17
  ['enableUser', "userId odd value ''", { userId: '' }, false],
  // B-enableUser-18
  ['enableUser', "userId odd value 'x/'", { userId: 'x/' }, false],
  // B-enableUser-19
  ['enableUser', "userId odd value 'x?y=1'", { userId: 'x?y=1' }, false],
  // B-enableUser-20
  ['enableUser', "userId odd value 'x#frag'", { userId: 'x#frag' }, false],
  // B-enableUser-21
  ['enableUser', "userId odd value 'xxxxxxxxxxxxxxxxxxxx'", { userId: 'x'.repeat(2049) }, false],
  // B-enableUser-22
  ['enableUser', "userId odd value 'café-中文'", { userId: 'café-中文' }, false],
  // B-unlockUser-2
  ['unlockUser', 'required input userId missing', {}, false],
  // B-unlockUser-3
  ['unlockUser', 'userId empty', { userId: '' }, false],
  // B-unlockUser-4
  ['unlockUser', 'userId whitespace only', { userId: '   ' }, false],
  // B-unlockUser-5
  [
    'unlockUser',
    'userId at maximum length',
    { userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f' },
    true,
  ],
  // B-unlockUser-6
  [
    'unlockUser',
    'userId over maximum length',
    { userId: 'xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx' },
    false,
  ],
  // B-unlockUser-7
  [
    'unlockUser',
    "userId is a dot segment '.': one encoded segment or rejected, never another route",
    { userId: '.' },
    false,
  ],
  // B-unlockUser-8
  [
    'unlockUser',
    "userId is a dot segment '..': one encoded segment or rejected, never another route",
    { userId: '..' },
    false,
  ],
  // B-unlockUser-9
  [
    'unlockUser',
    "userId is a dot segment '%2e': one encoded segment or rejected, never another route",
    { userId: '%2e' },
    false,
  ],
  // B-unlockUser-10
  [
    'unlockUser',
    "userId is a dot segment '%2e%2e': one encoded segment or rejected, never another route",
    { userId: '%2e%2e' },
    false,
  ],
  // B-unlockUser-11
  [
    'unlockUser',
    "userId is a dot segment 'a/..': one encoded segment or rejected, never another route",
    { userId: 'a/..' },
    false,
  ],
  // B-unlockUser-12
  [
    'unlockUser',
    "userId is a dot segment '../x': one encoded segment or rejected, never another route",
    { userId: '../x' },
    false,
  ],
  // B-unlockUser-13
  ['unlockUser', "userId holds a path separator 'a%2fb'", { userId: 'a%2fb' }, false],
  // B-unlockUser-14
  ['unlockUser', "userId holds a path separator 'a%5cb'", { userId: 'a%5cb' }, false],
  // B-unlockUser-15
  ['unlockUser', "userId holds a path separator 'a/b'", { userId: 'a/b' }, false],
  // B-unlockUser-16
  ['unlockUser', "userId holds a path separator 'a\\\\b'", { userId: 'a\\b' }, false],
  // B-unlockUser-17
  ['unlockUser', "userId odd value ''", { userId: '' }, false],
  // B-unlockUser-18
  ['unlockUser', "userId odd value 'x/'", { userId: 'x/' }, false],
  // B-unlockUser-19
  ['unlockUser', "userId odd value 'x?y=1'", { userId: 'x?y=1' }, false],
  // B-unlockUser-20
  ['unlockUser', "userId odd value 'x#frag'", { userId: 'x#frag' }, false],
  // B-unlockUser-21
  ['unlockUser', "userId odd value 'xxxxxxxxxxxxxxxxxxxx'", { userId: 'x'.repeat(2049) }, false],
  // B-unlockUser-22
  ['unlockUser', "userId odd value 'café-中文'", { userId: 'café-中文' }, false],
  // B-unlockUser-23
  [
    'unlockUser',
    'unlockType = password',
    { userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f', unlockType: 'password' },
    true,
  ],
  // B-unlockUser-24
  [
    'unlockUser',
    'unlockType = account',
    { userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f', unlockType: 'account' },
    true,
  ],
  // B-unlockUser-25
  [
    'unlockUser',
    'unlockType = both',
    { userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f', unlockType: 'both' },
    true,
  ],
  // B-unlockUser-26
  [
    'unlockUser',
    'unlockType outside the enum',
    { userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f', unlockType: '__not_in_enum__' },
    false,
  ],
];

describe('user action input boundaries', () => {
  it.each(CASES)('%s: %s', (action, _title, input, accepted) => {
    expect(parseInput(action, input).success).toBe(accepted);
  });
});
