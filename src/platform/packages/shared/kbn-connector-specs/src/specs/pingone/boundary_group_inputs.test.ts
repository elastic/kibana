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
  // B-addUserToGroup-2
  [
    'addUserToGroup',
    'required input userId missing',
    { groupId: '7a6b5c4d-3e2f-4a1b-9c8d-7e6f5a4b3c2d' },
    false,
  ],
  // B-addUserToGroup-3
  [
    'addUserToGroup',
    'userId empty',
    { userId: '', groupId: '8b62a826-686a-4dc1-a08d-df5559ea71f2' },
    false,
  ],
  // B-addUserToGroup-4
  [
    'addUserToGroup',
    'userId whitespace only',
    { userId: '   ', groupId: '8b62a826-686a-4dc1-a08d-df5559ea71f2' },
    false,
  ],
  // B-addUserToGroup-5
  [
    'addUserToGroup',
    'userId at maximum length',
    {
      userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f',
      groupId: '7a6b5c4d-3e2f-4a1b-9c8d-7e6f5a4b3c2d',
    },
    true,
  ],
  // B-addUserToGroup-6
  [
    'addUserToGroup',
    'userId over maximum length',
    {
      userId: 'xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
      groupId: '7a6b5c4d-3e2f-4a1b-9c8d-7e6f5a4b3c2d',
    },
    false,
  ],
  // B-addUserToGroup-7
  [
    'addUserToGroup',
    "userId is a dot segment '.': one encoded segment or rejected, never another route",
    { userId: '.', groupId: '8b62a826-686a-4dc1-a08d-df5559ea71f2' },
    false,
  ],
  // B-addUserToGroup-8
  [
    'addUserToGroup',
    "userId is a dot segment '..': one encoded segment or rejected, never another route",
    { userId: '..', groupId: '8b62a826-686a-4dc1-a08d-df5559ea71f2' },
    false,
  ],
  // B-addUserToGroup-9
  [
    'addUserToGroup',
    "userId is a dot segment '%2e': one encoded segment or rejected, never another route",
    { userId: '%2e', groupId: '8b62a826-686a-4dc1-a08d-df5559ea71f2' },
    false,
  ],
  // B-addUserToGroup-10
  [
    'addUserToGroup',
    "userId is a dot segment '%2e%2e': one encoded segment or rejected, never another route",
    { userId: '%2e%2e', groupId: '8b62a826-686a-4dc1-a08d-df5559ea71f2' },
    false,
  ],
  // B-addUserToGroup-11
  [
    'addUserToGroup',
    "userId is a dot segment 'a/..': one encoded segment or rejected, never another route",
    { userId: 'a/..', groupId: '8b62a826-686a-4dc1-a08d-df5559ea71f2' },
    false,
  ],
  // B-addUserToGroup-12
  [
    'addUserToGroup',
    "userId is a dot segment '../x': one encoded segment or rejected, never another route",
    { userId: '../x', groupId: '8b62a826-686a-4dc1-a08d-df5559ea71f2' },
    false,
  ],
  // B-addUserToGroup-13
  [
    'addUserToGroup',
    "userId holds a path separator 'a%2fb'",
    { userId: 'a%2fb', groupId: '8b62a826-686a-4dc1-a08d-df5559ea71f2' },
    false,
  ],
  // B-addUserToGroup-14
  [
    'addUserToGroup',
    "userId holds a path separator 'a%5cb'",
    { userId: 'a%5cb', groupId: '8b62a826-686a-4dc1-a08d-df5559ea71f2' },
    false,
  ],
  // B-addUserToGroup-15
  [
    'addUserToGroup',
    "userId holds a path separator 'a/b'",
    { userId: 'a/b', groupId: '8b62a826-686a-4dc1-a08d-df5559ea71f2' },
    false,
  ],
  // B-addUserToGroup-16
  [
    'addUserToGroup',
    "userId holds a path separator 'a\\\\b'",
    { userId: 'a\\b', groupId: '8b62a826-686a-4dc1-a08d-df5559ea71f2' },
    false,
  ],
  // B-addUserToGroup-17
  [
    'addUserToGroup',
    "userId odd value ''",
    { userId: '', groupId: '8b62a826-686a-4dc1-a08d-df5559ea71f2' },
    false,
  ],
  // B-addUserToGroup-18
  [
    'addUserToGroup',
    "userId odd value 'x/'",
    { userId: 'x/', groupId: '8b62a826-686a-4dc1-a08d-df5559ea71f2' },
    false,
  ],
  // B-addUserToGroup-19
  [
    'addUserToGroup',
    "userId odd value 'x?y=1'",
    { userId: 'x?y=1', groupId: '8b62a826-686a-4dc1-a08d-df5559ea71f2' },
    false,
  ],
  // B-addUserToGroup-20
  [
    'addUserToGroup',
    "userId odd value 'x#frag'",
    { userId: 'x#frag', groupId: '8b62a826-686a-4dc1-a08d-df5559ea71f2' },
    false,
  ],
  // B-addUserToGroup-21
  [
    'addUserToGroup',
    "userId odd value 'xxxxxxxxxxxxxxxxxxxx'",
    { userId: 'x'.repeat(2049), groupId: '8b62a826-686a-4dc1-a08d-df5559ea71f2' },
    false,
  ],
  // B-addUserToGroup-22
  [
    'addUserToGroup',
    "userId odd value 'café-中文'",
    { userId: 'café-中文', groupId: '8b62a826-686a-4dc1-a08d-df5559ea71f2' },
    false,
  ],
  // B-addUserToGroup-23
  [
    'addUserToGroup',
    'required input groupId missing',
    { userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f' },
    false,
  ],
  // B-addUserToGroup-24
  [
    'addUserToGroup',
    'groupId empty',
    { userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f', groupId: '' },
    false,
  ],
  // B-addUserToGroup-25
  [
    'addUserToGroup',
    'groupId whitespace only',
    { userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f', groupId: '   ' },
    false,
  ],
  // B-addUserToGroup-26
  [
    'addUserToGroup',
    'groupId at maximum length',
    {
      userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f',
      groupId: '7a6b5c4d-3e2f-4a1b-9c8d-7e6f5a4b3c2d',
    },
    true,
  ],
  // B-addUserToGroup-27
  [
    'addUserToGroup',
    'groupId over maximum length',
    {
      userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f',
      groupId: 'xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
    },
    false,
  ],
  // B-removeUserFromGroup-2
  [
    'removeUserFromGroup',
    'required input userId missing',
    { groupId: '7a6b5c4d-3e2f-4a1b-9c8d-7e6f5a4b3c2d' },
    false,
  ],
  // B-removeUserFromGroup-3
  [
    'removeUserFromGroup',
    'userId empty',
    { userId: '', groupId: '8b62a826-686a-4dc1-a08d-df5559ea71f2' },
    false,
  ],
  // B-removeUserFromGroup-4
  [
    'removeUserFromGroup',
    'userId whitespace only',
    { userId: '   ', groupId: '8b62a826-686a-4dc1-a08d-df5559ea71f2' },
    false,
  ],
  // B-removeUserFromGroup-5
  [
    'removeUserFromGroup',
    'userId at maximum length',
    {
      userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f',
      groupId: '7a6b5c4d-3e2f-4a1b-9c8d-7e6f5a4b3c2d',
    },
    true,
  ],
  // B-removeUserFromGroup-6
  [
    'removeUserFromGroup',
    'userId over maximum length',
    {
      userId: 'xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
      groupId: '7a6b5c4d-3e2f-4a1b-9c8d-7e6f5a4b3c2d',
    },
    false,
  ],
  // B-removeUserFromGroup-7
  [
    'removeUserFromGroup',
    "userId is a dot segment '.': one encoded segment or rejected, never another route",
    { userId: '.', groupId: '8b62a826-686a-4dc1-a08d-df5559ea71f2' },
    false,
  ],
  // B-removeUserFromGroup-8
  [
    'removeUserFromGroup',
    "userId is a dot segment '..': one encoded segment or rejected, never another route",
    { userId: '..', groupId: '8b62a826-686a-4dc1-a08d-df5559ea71f2' },
    false,
  ],
  // B-removeUserFromGroup-9
  [
    'removeUserFromGroup',
    "userId is a dot segment '%2e': one encoded segment or rejected, never another route",
    { userId: '%2e', groupId: '8b62a826-686a-4dc1-a08d-df5559ea71f2' },
    false,
  ],
  // B-removeUserFromGroup-10
  [
    'removeUserFromGroup',
    "userId is a dot segment '%2e%2e': one encoded segment or rejected, never another route",
    { userId: '%2e%2e', groupId: '8b62a826-686a-4dc1-a08d-df5559ea71f2' },
    false,
  ],
  // B-removeUserFromGroup-11
  [
    'removeUserFromGroup',
    "userId is a dot segment 'a/..': one encoded segment or rejected, never another route",
    { userId: 'a/..', groupId: '8b62a826-686a-4dc1-a08d-df5559ea71f2' },
    false,
  ],
  // B-removeUserFromGroup-12
  [
    'removeUserFromGroup',
    "userId is a dot segment '../x': one encoded segment or rejected, never another route",
    { userId: '../x', groupId: '8b62a826-686a-4dc1-a08d-df5559ea71f2' },
    false,
  ],
  // B-removeUserFromGroup-13
  [
    'removeUserFromGroup',
    "userId holds a path separator 'a%2fb'",
    { userId: 'a%2fb', groupId: '8b62a826-686a-4dc1-a08d-df5559ea71f2' },
    false,
  ],
  // B-removeUserFromGroup-14
  [
    'removeUserFromGroup',
    "userId holds a path separator 'a%5cb'",
    { userId: 'a%5cb', groupId: '8b62a826-686a-4dc1-a08d-df5559ea71f2' },
    false,
  ],
  // B-removeUserFromGroup-15
  [
    'removeUserFromGroup',
    "userId holds a path separator 'a/b'",
    { userId: 'a/b', groupId: '8b62a826-686a-4dc1-a08d-df5559ea71f2' },
    false,
  ],
  // B-removeUserFromGroup-16
  [
    'removeUserFromGroup',
    "userId holds a path separator 'a\\\\b'",
    { userId: 'a\\b', groupId: '8b62a826-686a-4dc1-a08d-df5559ea71f2' },
    false,
  ],
  // B-removeUserFromGroup-17
  [
    'removeUserFromGroup',
    "userId odd value ''",
    { userId: '', groupId: '8b62a826-686a-4dc1-a08d-df5559ea71f2' },
    false,
  ],
  // B-removeUserFromGroup-18
  [
    'removeUserFromGroup',
    "userId odd value 'x/'",
    { userId: 'x/', groupId: '8b62a826-686a-4dc1-a08d-df5559ea71f2' },
    false,
  ],
  // B-removeUserFromGroup-19
  [
    'removeUserFromGroup',
    "userId odd value 'x?y=1'",
    { userId: 'x?y=1', groupId: '8b62a826-686a-4dc1-a08d-df5559ea71f2' },
    false,
  ],
  // B-removeUserFromGroup-20
  [
    'removeUserFromGroup',
    "userId odd value 'x#frag'",
    { userId: 'x#frag', groupId: '8b62a826-686a-4dc1-a08d-df5559ea71f2' },
    false,
  ],
  // B-removeUserFromGroup-21
  [
    'removeUserFromGroup',
    "userId odd value 'xxxxxxxxxxxxxxxxxxxx'",
    { userId: 'x'.repeat(2049), groupId: '8b62a826-686a-4dc1-a08d-df5559ea71f2' },
    false,
  ],
  // B-removeUserFromGroup-22
  [
    'removeUserFromGroup',
    "userId odd value 'café-中文'",
    { userId: 'café-中文', groupId: '8b62a826-686a-4dc1-a08d-df5559ea71f2' },
    false,
  ],
  // B-removeUserFromGroup-23
  [
    'removeUserFromGroup',
    'required input groupId missing',
    { userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f' },
    false,
  ],
  // B-removeUserFromGroup-24
  [
    'removeUserFromGroup',
    'groupId empty',
    { userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f', groupId: '' },
    false,
  ],
  // B-removeUserFromGroup-25
  [
    'removeUserFromGroup',
    'groupId whitespace only',
    { userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f', groupId: '   ' },
    false,
  ],
  // B-removeUserFromGroup-26
  [
    'removeUserFromGroup',
    'groupId at maximum length',
    {
      userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f',
      groupId: '7a6b5c4d-3e2f-4a1b-9c8d-7e6f5a4b3c2d',
    },
    true,
  ],
  // B-removeUserFromGroup-27
  [
    'removeUserFromGroup',
    'groupId over maximum length',
    {
      userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f',
      groupId: 'xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
    },
    false,
  ],
  // B-removeUserFromGroup-28
  [
    'removeUserFromGroup',
    "groupId is a dot segment '.': one encoded segment or rejected, never another route",
    { userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f', groupId: '.' },
    false,
  ],
  // B-removeUserFromGroup-29
  [
    'removeUserFromGroup',
    "groupId is a dot segment '..': one encoded segment or rejected, never another route",
    { userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f', groupId: '..' },
    false,
  ],
  // B-removeUserFromGroup-30
  [
    'removeUserFromGroup',
    "groupId is a dot segment '%2e': one encoded segment or rejected, never another route",
    { userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f', groupId: '%2e' },
    false,
  ],
  // B-removeUserFromGroup-31
  [
    'removeUserFromGroup',
    "groupId is a dot segment '%2e%2e': one encoded segment or rejected, never another route",
    { userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f', groupId: '%2e%2e' },
    false,
  ],
  // B-removeUserFromGroup-32
  [
    'removeUserFromGroup',
    "groupId is a dot segment 'a/..': one encoded segment or rejected, never another route",
    { userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f', groupId: 'a/..' },
    false,
  ],
  // B-removeUserFromGroup-33
  [
    'removeUserFromGroup',
    "groupId is a dot segment '../x': one encoded segment or rejected, never another route",
    { userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f', groupId: '../x' },
    false,
  ],
  // B-removeUserFromGroup-34
  [
    'removeUserFromGroup',
    "groupId holds a path separator 'a%2fb'",
    { userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f', groupId: 'a%2fb' },
    false,
  ],
  // B-removeUserFromGroup-35
  [
    'removeUserFromGroup',
    "groupId holds a path separator 'a%5cb'",
    { userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f', groupId: 'a%5cb' },
    false,
  ],
  // B-removeUserFromGroup-36
  [
    'removeUserFromGroup',
    "groupId holds a path separator 'a/b'",
    { userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f', groupId: 'a/b' },
    false,
  ],
  // B-removeUserFromGroup-37
  [
    'removeUserFromGroup',
    "groupId holds a path separator 'a\\\\b'",
    { userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f', groupId: 'a\\b' },
    false,
  ],
  // B-removeUserFromGroup-38
  [
    'removeUserFromGroup',
    "groupId odd value ''",
    { userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f', groupId: '' },
    false,
  ],
  // B-removeUserFromGroup-39
  [
    'removeUserFromGroup',
    "groupId odd value 'x/'",
    { userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f', groupId: 'x/' },
    false,
  ],
  // B-removeUserFromGroup-40
  [
    'removeUserFromGroup',
    "groupId odd value 'x?y=1'",
    { userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f', groupId: 'x?y=1' },
    false,
  ],
  // B-removeUserFromGroup-41
  [
    'removeUserFromGroup',
    "groupId odd value 'x#frag'",
    { userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f', groupId: 'x#frag' },
    false,
  ],
  // B-removeUserFromGroup-42
  [
    'removeUserFromGroup',
    "groupId odd value 'xxxxxxxxxxxxxxxxxxxx'",
    { userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f', groupId: 'x'.repeat(2049) },
    false,
  ],
  // B-removeUserFromGroup-43
  [
    'removeUserFromGroup',
    "groupId odd value 'café-中文'",
    { userId: '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f', groupId: 'café-中文' },
    false,
  ],
];

describe('group action input boundaries', () => {
  it.each(CASES)('%s: %s', (action, _title, input, accepted) => {
    expect(parseInput(action, input).success).toBe(accepted);
  });
});
