/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { z } from '@kbn/zod/v4';
import {
  CreateRoomInputSchema,
  ListMembersInputSchema,
  ListMessagesInputSchema,
  ListRoomsInputSchema,
  MatrixConfigSchema,
  RoomInputSchema,
  RoomUserInputSchema,
  SearchUsersInputSchema,
  SendMessageInputSchema,
} from './types';

const messages = (schema: z.ZodType, value: unknown) =>
  schema.safeParse(value).error?.issues.map(({ message }) => message) ?? [];
const ok = (schema: z.ZodType, value: unknown) => schema.safeParse(value).success;

const roomId = '!O9r8OhMw95K7zgj64oxLDfMW0UENqis5K6nvIsyhv-A';
const userId = '@alice:example.com';
const eventId = '$IQh36ZlXMNa3Di18_vvBNFhIG3kE5lmrDjyhQ1cgFUs';
const message = { roomId, message: 'High alert on host-1' };

const NOT_A_ROOM_ID = 'Must be a room ID, which starts with !. An alias does not work here.';
const NOT_A_ROOM = 'Must be a room ID, which starts with !, or an alias, which starts with #.';
const NOT_A_USER = 'Must be a full user ID, which starts with @.';
const NOT_AN_EVENT = 'Must be an event ID, which starts with $.';

describe('Matrix configuration', () => {
  it.each([
    'https://matrix.example.com',
    'https://matrix.example.com/',
    'https://matrix.example.com:8448',
    'https://example.com/matrix/',
  ])('accepts the homeserver URL %s', (homeserverUrl) => {
    expect(messages(MatrixConfigSchema, { homeserverUrl })).toEqual([]);
  });

  it.each([
    'http://matrix.example.com',
    'https://user:password@matrix.example.com',
    'https://matrix.example.com?x=1',
    'https://matrix.example.com/?',
    'https://app.element.io/#/room/!abc:example.com',
    'https://matrix.example.com/_matrix',
    'https://matrix.example.com/_matrix/client/v3',
  ])('refuses the homeserver URL %s', (homeserverUrl) => {
    expect(messages(MatrixConfigSchema, { homeserverUrl })).toEqual([
      'Enter the https address of the homeserver, without credentials, /_matrix, a query string, or a fragment.',
    ]);
  });

  it('refuses a text that is not a URL, a URL that is too long and an unknown field', () => {
    const homeserverUrl = 'https://matrix.example.com';
    expect(ok(MatrixConfigSchema, { homeserverUrl: 'matrix.example.com' })).toBe(false);
    expect(ok(MatrixConfigSchema, { homeserverUrl: `${homeserverUrl}/${'a'.repeat(2048)}` })).toBe(
      false
    );
    expect(ok(MatrixConfigSchema, { homeserverUrl, room: roomId })).toBe(false);
  });
});

describe('Matrix input schemas', () => {
  it.each([
    [ListRoomsInputSchema, {}],
    [RoomInputSchema, { roomIdOrAlias: roomId }],
    [RoomInputSchema, { roomIdOrAlias: '#incident-42:example.com' }],
    [RoomInputSchema, { roomIdOrAlias: '!LdESgkQBjHeHtqjKsw:example.com' }],
    [ListMessagesInputSchema, { roomId }],
    [ListMessagesInputSchema, { roomId, limit: 100, from: 't17-65_0_0_0_0_0_0_0_0_0_0_0_0_0' }],
    [ListMembersInputSchema, { roomId }],
    [ListMembersInputSchema, { roomId, membership: 'leave' }],
    [SearchUsersInputSchema, { searchTerm: 'ali' }],
    [SearchUsersInputSchema, { searchTerm: 'a'.repeat(255), limit: 50 }],
    [CreateRoomInputSchema, { name: 'Incident 42' }],
    [
      CreateRoomInputSchema,
      {
        name: 'n'.repeat(255),
        topic: 't'.repeat(1000),
        inviteUserIds: Array(50).fill(userId),
        alias: 'incident-42',
      },
    ],
    [RoomUserInputSchema, { roomId, userId }],
    [RoomUserInputSchema, { roomId, userId, reason: 'r'.repeat(1000) }],
    [SendMessageInputSchema, message],
    [
      SendMessageInputSchema,
      {
        roomId,
        message: 'm'.repeat(65_536),
        html: 'h'.repeat(65_536),
        mentionUserIds: Array(50).fill(userId),
        mentionRoom: true,
        threadId: eventId,
        transactionId: 't'.repeat(255),
      },
    ],
  ])('accepts a valid input', (schema, input) => {
    expect(messages(schema, input)).toEqual([]);
  });

  it.each([
    [ListMessagesInputSchema, {}],
    [ListMembersInputSchema, {}],
    [RoomUserInputSchema, { userId }],
    [SendMessageInputSchema, { message: 'x' }],
  ])('asks for a room ID and not for an alias', (schema, input) => {
    expect(messages(schema, { ...input, roomId: '#incident-42:example.com' })).toEqual([
      NOT_A_ROOM_ID,
    ]);
    expect(ok(schema, { ...input, roomId: `!${'a'.repeat(255)}` })).toBe(false);
  });

  it('asks for a room ID or an alias', () => {
    expect(messages(RoomInputSchema, { roomIdOrAlias: 'Incident 42' })).toEqual([NOT_A_ROOM]);
    expect(ok(RoomInputSchema, { roomIdOrAlias: `#${'a'.repeat(255)}` })).toBe(false);
  });

  it.each([
    [CreateRoomInputSchema, (id: string) => ({ name: 'Incident 42', inviteUserIds: [id] })],
    [RoomUserInputSchema, (id: string) => ({ roomId, userId: id })],
    [SendMessageInputSchema, (id: string) => ({ ...message, mentionUserIds: [id] })],
  ])('asks for a full user ID', (schema, input) => {
    expect(messages(schema, input('alice@example.com'))).toEqual([NOT_A_USER]);
    expect(ok(schema, input(`@${'a'.repeat(255)}`))).toBe(false);
  });

  it.each([
    [ListMessagesInputSchema, { roomId, limit: 0 }],
    [ListMessagesInputSchema, { roomId, limit: 101 }],
    [ListMessagesInputSchema, { roomId, limit: 1.5 }],
    [ListMessagesInputSchema, { roomId, from: '' }],
    [ListMessagesInputSchema, { roomId, from: 'f'.repeat(1025) }],
    [ListMembersInputSchema, { roomId, membership: 'joined' }],
    [SearchUsersInputSchema, { searchTerm: '' }],
    [SearchUsersInputSchema, { searchTerm: 'a'.repeat(256) }],
    [SearchUsersInputSchema, { searchTerm: 'ali', limit: 0 }],
    [SearchUsersInputSchema, { searchTerm: 'ali', limit: 51 }],
    [CreateRoomInputSchema, {}],
    [CreateRoomInputSchema, { name: '' }],
    [CreateRoomInputSchema, { name: 'n'.repeat(256) }],
    [CreateRoomInputSchema, { name: 'x', topic: 't'.repeat(1001) }],
    [CreateRoomInputSchema, { name: 'x', inviteUserIds: Array(51).fill(userId) }],
    [CreateRoomInputSchema, { name: 'x', alias: '' }],
    [CreateRoomInputSchema, { name: 'x', alias: 'a'.repeat(256) }],
    [RoomUserInputSchema, { roomId, userId, reason: 'r'.repeat(1001) }],
    [SendMessageInputSchema, { ...message, message: '' }],
    [SendMessageInputSchema, { ...message, message: 'm'.repeat(65_537) }],
    [SendMessageInputSchema, { ...message, html: '' }],
    [SendMessageInputSchema, { ...message, html: 'h'.repeat(65_537) }],
    [SendMessageInputSchema, { ...message, mentionUserIds: Array(51).fill(userId) }],
    [SendMessageInputSchema, { ...message, threadId: `$${'a'.repeat(255)}` }],
    [SendMessageInputSchema, { ...message, transactionId: '' }],
    [SendMessageInputSchema, { ...message, transactionId: 't'.repeat(256) }],
  ])('refuses a value outside the limits', (schema, input) => {
    expect(messages(schema, input)).toHaveLength(1);
  });

  // Synapse would create the alias ##incident-42 from it, without an error.
  it('asks for an alias without its first character', () => {
    expect(messages(CreateRoomInputSchema, { name: 'x', alias: '#incident-42' })).toEqual([
      'Must be only the first part of the alias, without # and without the server name.',
    ]);
  });

  it('asks for the event ID of a thread', () => {
    expect(messages(SendMessageInputSchema, { ...message, threadId: 'run-1' })).toEqual([
      NOT_AN_EVENT,
    ]);
  });

  it.each(['.', '..'])('refuses the transaction ID %s, which changes the path', (transactionId) => {
    expect(messages(SendMessageInputSchema, { ...message, transactionId })).toEqual([
      'Must not be . or ..',
    ]);
  });

  it.each([
    [ListRoomsInputSchema, {}],
    [RoomInputSchema, { roomIdOrAlias: roomId }],
    [ListMessagesInputSchema, { roomId }],
    [ListMembersInputSchema, { roomId }],
    [SearchUsersInputSchema, { searchTerm: 'ali' }],
    [CreateRoomInputSchema, { name: 'Incident 42' }],
    [RoomUserInputSchema, { roomId, userId }],
    [SendMessageInputSchema, message],
  ])('refuses an unknown field', (schema, input) => {
    expect(ok(schema, input)).toBe(true);
    expect(ok(schema, { ...input, encrypted: true })).toBe(false);
  });
});
