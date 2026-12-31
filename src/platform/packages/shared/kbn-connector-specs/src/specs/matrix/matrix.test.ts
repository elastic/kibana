/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { Matrix } from './matrix';
import { API_URL, httpError, mockCtx } from './test_helpers';

/** Runs an action the way the framework does: input through the schema, then the handler. */
const run = async (name: string, request: jest.Mock, input: unknown = {}): Promise<unknown> => {
  const action = Matrix.actions[name];
  return action.handler(mockCtx(request), action.input.parse(input));
};

// The answers below were recorded on Synapse 1.167.1, and shortened.
const answer = (data: unknown) => jest.fn().mockResolvedValue({ status: 200, data });

const ROOM_ID = '!O9r8OhMw95K7zgj64oxLDfMW0UENqis5K6nvIsyhv-A';
const ROOM_PATH = '/v3/rooms/!O9r8OhMw95K7zgj64oxLDfMW0UENqis5K6nvIsyhv-A';
const EVENT_ID = '$IQh36ZlXMNa3Di18_vvBNFhIG3kE5lmrDjyhQ1cgFUs';
const ENCRYPTED_ROOM_ID = '!PWnWVybKoJirKi9yzP8qMkwI6jvU8mnOyuFbmqF2y84';
const INVITED_ROOM_ID = '!PRSf1ARCBMf_f_8elIaD_GTF7nqfPJGQkWx8G7xjjus';

const SIGN_IN_PAGE = '<html><body>Sign in</body></html>';

/** The body as it is sent: undefined fields must not reach the server. */
const sentBody = (request: jest.Mock) => JSON.parse(JSON.stringify(request.mock.calls[0][0].data));

describe('Matrix connector', () => {
  it('lets agents read and keeps every change for workflows', () => {
    expect(
      Object.entries(Matrix.actions).map(([name, { isTool, scope }]) => [name, isTool, scope])
    ).toEqual([
      ['listRooms', true, 'read'],
      ['getRoom', true, 'read'],
      ['listMessages', true, 'read'],
      ['listMembers', true, 'read'],
      ['searchUsers', true, 'read'],
      ['createRoom', false, 'write'],
      ['inviteUser', false, 'write'],
      ['joinRoom', false, 'write'],
      ['sendMessage', false, 'write'],
      ['removeUser', false, 'destroy'],
    ]);
    expect(Matrix.metadata).toMatchObject({
      id: '.matrix',
      displayName: 'Matrix',
      minimumLicense: 'enterprise',
      isTechnicalPreview: true,
      supportedFeatureIds: ['agentBuilder', 'workflows'],
    });
  });

  // The search box of the connector list reads the name and the description.
  it.each(['Element', 'Tchap'])('is found with the word %s', (word) => {
    expect(Matrix.metadata.description).toContain(word);
  });

  it('takes a token and a private certificate authority', () => {
    expect(Matrix.auth?.types).toEqual([expect.objectContaining({ type: 'bearer_with_tls' })]);
    expect(Matrix.validateUrls).toEqual({ fields: ['homeserverUrl'] });
  });

  describe('listRooms', () => {
    const name = (value: string) => ({ type: 'm.room.name', content: { name: value } });

    it('lists the joined rooms and the invitations', async () => {
      const request = answer({
        next_batch: 's73_1_0_1_1_1_1_9_0_1_1_1_1_1',
        rooms: {
          join: {
            [ROOM_ID]: {
              state: {
                events: [
                  name('Incident 42'),
                  {
                    type: 'm.room.canonical_alias',
                    content: { alias: '#incident-42:matrix.test' },
                  },
                ],
              },
            },
            [ENCRYPTED_ROOM_ID]: {
              state: {
                events: [
                  name('Encrypted'),
                  { type: 'm.room.encryption', content: { algorithm: 'm.megolm.v1.aes-sha2' } },
                ],
              },
            },
            '!TdcG-OuXsQV6eItxoj-CtKu8Vva7Wt5c4EbvjaLAeZw': { state: { events: [] } },
          },
          invite: {
            [INVITED_ROOM_ID]: {
              invite_state: {
                events: [
                  { type: 'm.room.create', content: { room_version: '12' } },
                  { type: 'm.room.join_rules', content: { join_rule: 'invite' } },
                  name('Room of alice'),
                ],
              },
            },
          },
        },
      });
      expect(JSON.parse(JSON.stringify(await run('listRooms', request)))).toStrictEqual({
        rooms: [
          {
            room_id: ROOM_ID,
            name: 'Incident 42',
            canonical_alias: '#incident-42:matrix.test',
            membership: 'join',
          },
          {
            room_id: ENCRYPTED_ROOM_ID,
            name: 'Encrypted',
            encryption: 'm.megolm.v1.aes-sha2',
            membership: 'join',
          },
          { room_id: '!TdcG-OuXsQV6eItxoj-CtKu8Vva7Wt5c4EbvjaLAeZw', membership: 'join' },
          { room_id: INVITED_ROOM_ID, name: 'Room of alice', membership: 'invite' },
        ],
      });
    });

    it('asks only for the name, the alias and the encryption of each room', async () => {
      const request = answer({ next_batch: 's1' });
      await expect(run('listRooms', request)).resolves.toEqual({ rooms: [] });
      expect(request).toHaveBeenCalledTimes(1);
      const [{ params, ...rest }] = request.mock.calls[0];
      expect(rest).toEqual({ method: 'GET', url: `${API_URL}/v3/sync` });
      expect({ ...params, filter: JSON.parse(params.filter) }).toEqual({
        set_presence: 'offline',
        timeout: 0,
        filter: {
          presence: { types: [], not_types: [expect.any(String)] },
          account_data: { types: [] },
          room: {
            timeline: { types: [] },
            ephemeral: { types: [] },
            account_data: { types: [] },
            state: { types: ['m.room.name', 'm.room.canonical_alias', 'm.room.encryption'] },
          },
        },
      });
    });

    // An empty list would say that the account has no room.
    it.each([[{}], [{ message: 'Sign in' }]])(
      'fails when the answer does not come from a sync: %j',
      async (body) => {
        await expect(run('listRooms', answer(body))).rejects.toThrow(
          'Matrix did not say which rooms the account has.'
        );
      }
    );

    // Synapse would repeat its answer to the same request.
    it('sends another filter for every call', async () => {
      const request = answer({ next_batch: 's1' });
      await run('listRooms', request);
      await run('listRooms', request);
      const [first, second] = request.mock.calls.map(([{ params }]) => params.filter);
      expect(second).not.toBe(first);
    });
  });

  it('gets a room by its alias, in one path segment', async () => {
    const room = {
      room_id: ENCRYPTED_ROOM_ID,
      room_version: '12',
      name: 'Encrypted',
      num_joined_members: 1,
      world_readable: false,
      guest_can_join: true,
      encryption: 'm.megolm.v1.aes-sha2',
      join_rule: 'invite',
      membership: 'join',
    };
    const request = answer(room);
    await expect(
      run('getRoom', request, { roomIdOrAlias: '#incident/42:matrix.test' })
    ).resolves.toEqual(room);
    expect(request.mock.calls).toEqual([
      [
        {
          method: 'GET',
          url: `${API_URL}/v1/room_summary/%23incident%2F42%3Amatrix.test`,
        },
      ],
    ]);
  });

  describe('listMessages', () => {
    const encrypted = {
      event_id: '$U0zD8G7vdr7ujwbBzBrCcnzlcmqOqRCsFGS6fdmIt2o',
      sender: '@soc-bot:matrix.test',
      origin_server_ts: 1798404461933,
      type: 'm.room.encrypted',
      content: { algorithm: 'm.megolm.v1.aes-sha2', ciphertext: 'AwgA' },
    };
    const clear = {
      event_id: '$nmJFnKK1-qYgknSmaoRVb0wRziOnuISApvP9h53TRVc',
      sender: '@soc-bot:matrix.test',
      origin_server_ts: 1798404390681,
      type: 'm.room.message',
      content: { body: 'clear text', msgtype: 'm.text' },
    };
    const extra = { age: 100, room_id: ROOM_ID, unsigned: { membership: 'join' } };

    it('returns the messages, the encrypted ones too, and where to continue', async () => {
      const request = answer({
        chunk: [
          { ...encrypted, ...extra },
          { ...clear, ...extra },
        ],
        start: 't11-95_0_0_0_0_0_0_0_0_0_0_0_0_0',
        end: 't10-67_0_0_0_0_0_0_0_0_0_0_0_0_0',
      });
      await expect(run('listMessages', request, { roomId: ROOM_ID })).resolves.toEqual({
        messages: [encrypted, clear],
        end: 't10-67_0_0_0_0_0_0_0_0_0_0_0_0_0',
      });
      expect(request.mock.calls).toEqual([
        [
          {
            method: 'GET',
            url: `${API_URL}${ROOM_PATH}/messages`,
            params: {
              dir: 'b',
              limit: 20,
              filter: '{"types":["m.room.message","m.room.encrypted"]}',
            },
          },
        ],
      ]);
    });

    it('reads the next page', async () => {
      const request = answer({ chunk: [], start: 't10-67' });
      await expect(
        run('listMessages', request, { roomId: ROOM_ID, limit: 100, from: 't10-67' })
      ).resolves.toEqual({ messages: [] });
      expect(request.mock.calls[0][0].params).toMatchObject({ limit: 100, from: 't10-67' });
    });
  });

  it.each([
    [{}, undefined],
    [{ membership: 'leave' }, 'leave'],
  ])('lists the members of a room with %j', async (filter, membership) => {
    const request = answer({
      chunk: [
        {
          type: 'm.room.member',
          sender: '@alice:matrix.test',
          state_key: '@alice:matrix.test',
          content: { displayname: 'alice', membership: 'join' },
        },
        {
          type: 'm.room.member',
          sender: '@soc-bot:matrix.test',
          state_key: '@bob:matrix.test',
          content: { membership: 'leave', reason: 'Compromised account' },
        },
      ],
    });
    await expect(run('listMembers', request, { roomId: ROOM_ID, ...filter })).resolves.toEqual({
      members: [
        { user_id: '@alice:matrix.test', display_name: 'alice', membership: 'join' },
        { user_id: '@bob:matrix.test', membership: 'leave', reason: 'Compromised account' },
      ],
    });
    expect(request.mock.calls).toEqual([
      [
        {
          method: 'GET',
          url: `${API_URL}${ROOM_PATH}/members`,
          params: { membership },
        },
      ],
    ]);
  });

  it('searches people', async () => {
    const found = {
      limited: false,
      results: [{ user_id: '@alice:matrix.test', display_name: 'alice', avatar_url: null }],
    };
    const request = answer(found);
    await expect(run('searchUsers', request, { searchTerm: 'ali', limit: 5 })).resolves.toEqual(
      found
    );
    expect(request.mock.calls).toEqual([
      [
        {
          method: 'POST',
          url: `${API_URL}/v3/user_directory/search`,
          data: { search_term: 'ali', limit: 5 },
        },
      ],
    ]);
  });

  describe('createRoom', () => {
    // On Tchap, a room is encrypted unless this event asks for the contrary.
    const accessRules = {
      type: 'im.vector.room.access_rules',
      state_key: '',
      content: { rule: 'restricted', force_unencrypted_at_creation: true },
    };

    it.each([
      [
        { name: 'Incident 42' },
        { name: 'Incident 42', preset: 'private_chat', initial_state: [accessRules] },
      ],
      [
        {
          name: 'Incident 42',
          topic: 'Alert on host-1',
          inviteUserIds: ['@alice:matrix.test'],
          alias: 'incident-42',
        },
        {
          name: 'Incident 42',
          topic: 'Alert on host-1',
          invite: ['@alice:matrix.test'],
          room_alias_name: 'incident-42',
          preset: 'private_chat',
          initial_state: [accessRules],
        },
      ],
    ])('creates a private room from %j', async (input, body) => {
      const request = answer({ room_id: ROOM_ID });
      await expect(run('createRoom', request, input)).resolves.toEqual({ room_id: ROOM_ID });
      expect(request).toHaveBeenCalledTimes(1);
      expect(request.mock.calls[0][0]).toMatchObject({
        method: 'POST',
        url: `${API_URL}/v3/createRoom`,
      });
      expect(sentBody(request)).toStrictEqual(body);
    });
  });

  it('joins a room by its ID', async () => {
    const request = answer({ room_id: INVITED_ROOM_ID });
    await expect(run('joinRoom', request, { roomIdOrAlias: INVITED_ROOM_ID })).resolves.toEqual({
      room_id: INVITED_ROOM_ID,
    });
    expect(request.mock.calls).toEqual([
      [
        {
          method: 'POST',
          url: `${API_URL}/v3/join/${encodeURIComponent(INVITED_ROOM_ID)}`,
          data: {},
        },
      ],
    ]);
  });

  it.each([
    ['inviteUser', 'invite'],
    ['removeUser', 'kick'],
  ])('%s sends the person and the reason', async (name, route) => {
    const request = answer({});
    const input = { roomId: ROOM_ID, userId: '@bob:matrix.test', reason: 'On call' };
    await expect(run(name, request, input)).resolves.toEqual({});
    expect(request.mock.calls).toEqual([
      [
        {
          method: 'POST',
          url: `${API_URL}${ROOM_PATH}/${route}`,
          data: { user_id: '@bob:matrix.test', reason: 'On call' },
        },
      ],
    ]);
  });

  describe('sendMessage', () => {
    const SEND_URL = `${API_URL}${ROOM_PATH}/send/m.room.message`;
    const input = { roomId: ROOM_ID, message: 'Host "@room" is down' };

    it.each([
      // Without m.mentions, the word @room in an alert could notify everyone.
      [{}, { 'm.mentions': {} }],
      [{ mentionRoom: false }, { 'm.mentions': {} }],
      [
        { mentionRoom: true, mentionUserIds: ['@alice:matrix.test'] },
        { 'm.mentions': { room: true, user_ids: ['@alice:matrix.test'] } },
      ],
      [
        { html: '<strong>High</strong>' },
        {
          format: 'org.matrix.custom.html',
          formatted_body: '<strong>High</strong>',
          'm.mentions': {},
        },
      ],
      [
        { threadId: EVENT_ID },
        { 'm.mentions': {}, 'm.relates_to': { rel_type: 'm.thread', event_id: EVENT_ID } },
      ],
    ])('sends a text with %j', async (options, fields) => {
      const request = answer({ event_id: EVENT_ID });
      await expect(run('sendMessage', request, { ...input, ...options })).resolves.toEqual({
        event_id: EVENT_ID,
      });
      expect(request).toHaveBeenCalledTimes(1);
      expect(sentBody(request)).toStrictEqual({
        msgtype: 'm.text',
        body: 'Host "@room" is down',
        ...fields,
      });
    });

    it('sends the given transaction ID, in one path segment', async () => {
      const request = answer({ event_id: EVENT_ID });
      await run('sendMessage', request, { ...input, transactionId: 'rule/7f:été 1#?%' });
      expect(request.mock.calls[0][0]).toMatchObject({
        method: 'PUT',
        url: `${SEND_URL}/rule%2F7f%3A%C3%A9t%C3%A9%201%23%3F%25`,
      });
    });

    it('uses another transaction ID for every call that has none', async () => {
      const request = answer({ event_id: EVENT_ID });
      await run('sendMessage', request, input);
      await run('sendMessage', request, input);
      const [first, second] = request.mock.calls.map(([{ url }]) => url);
      expect(first).toMatch(new RegExp(`^${SEND_URL}/[0-9a-f-]{36}$`));
      expect(second).not.toBe(first);
    });
  });

  it.each([
    ['listRooms', {}],
    ['getRoom', { roomIdOrAlias: ROOM_ID }],
    ['listMessages', { roomId: ROOM_ID }],
    ['listMembers', { roomId: ROOM_ID }],
    ['searchUsers', { searchTerm: 'ali' }],
    ['createRoom', { name: 'Incident 42' }],
    ['inviteUser', { roomId: ROOM_ID, userId: '@bob:matrix.test' }],
    ['joinRoom', { roomIdOrAlias: ROOM_ID }],
    ['sendMessage', { roomId: ROOM_ID, message: 'x' }],
    ['removeUser', { roomId: ROOM_ID, userId: '@bob:matrix.test' }],
  ])('%s fails when a page answers 200 in place of the server', async (name, input) => {
    await expect(run(name, answer(SIGN_IN_PAGE), input)).rejects.toThrow(
      'The answer does not come from a Matrix server.'
    );
  });

  it.each([
    ['createRoom', { name: 'Incident 42' }],
    ['joinRoom', { roomIdOrAlias: ROOM_ID }],
    ['sendMessage', { roomId: ROOM_ID, message: 'x' }],
  ])('%s fails when the answer has no ID', async (name, input) => {
    await expect(run(name, answer({}), input)).rejects.toThrow(
      'Matrix returned no ID, so the change is not confirmed.'
    );
  });

  it.each(['listMessages', 'listMembers'])('%s fails when the answer has no list', async (name) => {
    await expect(run(name, answer({}), { roomId: ROOM_ID })).rejects.toThrow(
      'Matrix did not return the list. Check whether a proxy or a portal answered instead.'
    );
  });

  it('keeps the error of the server', async () => {
    const error = httpError(400, { errcode: 'M_ROOM_IN_USE', error: 'Room alias already taken' });
    const request = jest.fn().mockRejectedValue(error);
    await expect(
      run('createRoom', request, { name: 'Incident 42', alias: 'incident-42' })
    ).rejects.toBe(error);
    expect(error.message).toBe(
      'Request failed with status code 400: Room alias already taken (M_ROOM_IN_USE)'
    );
    expect(request).toHaveBeenCalledTimes(1);
  });

  describe('test', () => {
    it('names the account of the token', async () => {
      const request = answer({
        user_id: '@soc-bot:matrix.test',
        is_guest: false,
        device_id: 'KIBANA',
      });
      await expect(Matrix.test.handler(mockCtx(request))).resolves.toEqual({
        message: 'Connected to Matrix as @soc-bot:matrix.test.',
      });
      expect(request.mock.calls).toEqual([
        [{ method: 'GET', url: `${API_URL}/v3/account/whoami` }],
      ]);
      expect(Matrix.test.enabled).toBe(true);
    });

    it('names no account when the answer does not give one', async () => {
      await expect(Matrix.test.handler(mockCtx(answer({})))).resolves.toEqual({
        message: 'Connected to Matrix.',
      });
    });

    it('fails when the server refuses the token', async () => {
      const refused = httpError(401, {
        errcode: 'M_UNKNOWN_TOKEN',
        error: 'Invalid access token passed.',
        soft_logout: false,
      });
      await expect(
        Matrix.test.handler(mockCtx(jest.fn().mockRejectedValue(refused)))
      ).rejects.toThrow(/Invalid access token passed/);
    });
  });
});
