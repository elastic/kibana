/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Logger } from '@kbn/logging';
import type { ActionContext } from '../../connector_spec';
import {
  getRelayConnection,
  relayGetConversationHistory,
  relayGetConversationReplies,
  relayListChannels,
  relayResolveChannelId,
  relaySearchMessages,
  relaySendMessage,
  relayTest,
  relayUpdateMessage,
  slackRelay,
} from './relay';

const createLogger = () =>
  ({ debug: jest.fn(), error: jest.fn() }) as unknown as jest.Mocked<Logger>;

const createContext = (
  secrets: Record<string, unknown>,
  relay?: Record<string, jest.Mock | undefined>
): ActionContext =>
  ({
    log: createLogger(),
    secrets,
    ...(relay ? { relay } : {}),
  }) as unknown as ActionContext;

const relaySecrets = { authType: 'relay', tenantKey: 'team-A' };

/** What a `RelayRequestError` looks like to this package, which cannot import it. */
const relayError = (
  statusCode: number,
  details: { reason?: string; relayMessage?: string; retryAfterSeconds?: number } = {}
) =>
  Object.assign(new Error(`Relay request failed with status ${statusCode}`), {
    statusCode,
    ...details,
  });

describe('getRelayConnection', () => {
  it('returns null for a connector holding its own Slack token', () => {
    expect(getRelayConnection(createContext({ authType: 'bearer' }))).toBeNull();
    expect(getRelayConnection(createContext({}))).toBeNull();
  });

  it('returns the client and tenant key under relay auth', () => {
    const relay = { trigger: jest.fn() };

    expect(getRelayConnection(createContext(relaySecrets, relay))).toEqual({
      client: relay,
      tenantKey: 'team-A',
    });
  });

  it('throws when there is no Relay configured', () => {
    expect(() => getRelayConnection(createContext(relaySecrets))).toThrow(
      /Elastic Slack app, which is not configured/
    );
  });

  it('throws when the connector is no longer linked to a workspace', () => {
    expect(() =>
      getRelayConnection(createContext({ authType: 'relay' }, { trigger: jest.fn() }))
    ).toThrow(/not linked to a Slack workspace/);
  });
});

describe('relaySendMessage', () => {
  const CHANNEL_ID = 'C0123456789';

  const send = async (
    input: Record<string, unknown>,
    deps: { trigger: jest.Mock; listBindings?: jest.Mock }
  ) => {
    const relay = { trigger: deps.trigger, listBindings: deps.listBindings };
    const ctx = createContext(relaySecrets, relay);
    return relaySendMessage(
      { client: relay as never, tenantKey: 'team-A' },
      ctx,
      input as Parameters<typeof relaySendMessage>[2]
    );
  };

  it("forwards a channel id and returns Relay's resolved channel", async () => {
    const trigger = jest.fn().mockResolvedValue({
      ref: '1700.0001',
      channel: CHANNEL_ID,
    });
    const listBindings = jest.fn();

    await expect(
      send({ channel: CHANNEL_ID, text: 'hello' }, { trigger, listBindings })
    ).resolves.toEqual({
      ok: true,
      channel: CHANNEL_ID,
      ts: '1700.0001',
      timestamp: '1700.0001',
      workspace: 'team-A',
    });
    expect(trigger).toHaveBeenCalledWith({
      tenantKey: 'team-A',
      channel: CHANNEL_ID,
      message: 'hello',
    });
    expect(listBindings).not.toHaveBeenCalled();
  });

  it("forwards a channel name and returns Relay's resolved channel id", async () => {
    const trigger = jest.fn().mockResolvedValue({
      ref: '1700.0003',
      channel: CHANNEL_ID,
    });
    const listBindings = jest.fn();

    await expect(
      send({ channel: '#general', text: 'hello' }, { trigger, listBindings })
    ).resolves.toEqual({
      ok: true,
      channel: CHANNEL_ID,
      ts: '1700.0003',
      timestamp: '1700.0003',
      workspace: 'team-A',
    });
    expect(trigger).toHaveBeenCalledWith({
      tenantKey: 'team-A',
      channel: '#general',
      message: 'hello',
    });
    expect(listBindings).not.toHaveBeenCalled();
  });

  it("returns the Relay's conversation key for the posted thread", async () => {
    const trigger = jest.fn().mockResolvedValue({
      ref: '1700.0001',
      channel: CHANNEL_ID,
      externalConversationId: `slack:team-A:${CHANNEL_ID}:1700.0001`,
    });

    await expect(send({ channel: CHANNEL_ID, text: 'hello' }, { trigger })).resolves.toEqual({
      ok: true,
      channel: CHANNEL_ID,
      ts: '1700.0001',
      timestamp: '1700.0001',
      workspace: 'team-A',
      externalConversationId: `slack:team-A:${CHANNEL_ID}:1700.0001`,
    });
  });

  it('forwards threadTs when replying in a thread', async () => {
    const trigger = jest.fn().mockResolvedValue({
      ref: '1700.0002',
      channel: CHANNEL_ID,
    });

    await send({ channel: CHANNEL_ID, text: 'reply', threadTs: '1700.0001' }, { trigger });

    expect(trigger).toHaveBeenCalledWith(expect.objectContaining({ threadTs: '1700.0001' }));
  });

  it('forwards Block Kit blocks', async () => {
    const trigger = jest.fn().mockResolvedValue({
      ref: '1700.0002',
      tenantKey: 'team-A',
      channel: CHANNEL_ID,
    });
    const blocks = [{ type: 'section', text: { type: 'mrkdwn', text: 'hi' } }];

    await send({ channel: CHANNEL_ID, text: 'hi', blocks }, { trigger });

    expect(trigger).toHaveBeenCalledWith(expect.objectContaining({ message: 'hi', blocks }));
  });

  it('rejects a blank channel before calling Relay', async () => {
    const trigger = jest.fn();

    await expect(send({ channel: '   ', text: 'hello' }, { trigger })).rejects.toThrow(
      'Channel is required.'
    );
    await expect(send({ channel: '#', text: 'hello' }, { trigger })).rejects.toThrow(
      'Channel is required.'
    );
    expect(trigger).not.toHaveBeenCalled();
  });

  it('trims the channel before forwarding it', async () => {
    const trigger = jest.fn().mockResolvedValue({
      ref: '1700.0004',
      channel: CHANNEL_ID,
    });

    await send({ channel: '  #general  ', text: 'hello' }, { trigger });

    expect(trigger).toHaveBeenCalledWith({
      tenantKey: 'team-A',
      channel: '#general',
      message: 'hello',
    });
  });

  it.each([CHANNEL_ID, '#alerts'])(
    'restates a 403 without including the requested channel (%s)',
    async (channel) => {
      const trigger = jest.fn().mockRejectedValue(relayError(403));

      await expect(send({ channel, text: 'hello' }, { trigger })).rejects.toThrow(
        new Error('This channel is not connected. Connect it in the Elastic Slack app settings.')
      );
    }
  );

  it('restates a 409 as an uninstalled app', async () => {
    const trigger = jest.fn().mockRejectedValue(relayError(409));

    await expect(send({ channel: CHANNEL_ID, text: 'hello' }, { trigger })).rejects.toThrow(
      /no longer installed/
    );
  });

  it('restates a 429 as a rate limit', async () => {
    const trigger = jest.fn().mockRejectedValue(relayError(429));

    await expect(send({ channel: '#alerts', text: 'hello' }, { trigger })).rejects.toThrow(
      'Slack rate-limited this request. Try again shortly.'
    );
  });

  it('passes other failures through untouched', async () => {
    const cause = relayError(502);
    const trigger = jest.fn().mockRejectedValue(cause);

    await expect(send({ channel: CHANNEL_ID, text: 'hello' }, { trigger })).rejects.toBe(cause);
  });
});

describe('relayUpdateMessage', () => {
  const CHANNEL_ID = 'C0123456789';

  const update = async (input: Record<string, unknown>, trigger: jest.Mock) => {
    const relay = { trigger };
    return relayUpdateMessage(
      { client: relay as never, tenantKey: 'team-A' },
      createContext(relaySecrets, relay),
      input as Parameters<typeof relayUpdateMessage>[2]
    );
  };

  it('forwards messageTs and no threadTs, returning the edited message ts', async () => {
    const trigger = jest.fn().mockResolvedValue({
      ref: '1700.0002',
      channel: CHANNEL_ID,
    });

    await expect(
      update({ channel: '#general', messageTs: '1700.0002', text: 'edited' }, trigger)
    ).resolves.toEqual({ ok: true, channel: CHANNEL_ID, ts: '1700.0002' });
    expect(trigger).toHaveBeenCalledWith({
      tenantKey: 'team-A',
      channel: '#general',
      message: 'edited',
      messageTs: '1700.0002',
    });
  });

  it('forwards Block Kit blocks so the edit keeps its layout', async () => {
    const trigger = jest.fn().mockResolvedValue({
      ref: '1700.0002',
      tenantKey: 'team-A',
      channel: CHANNEL_ID,
    });
    const blocks = [{ type: 'header', text: { type: 'plain_text', text: 'Done' } }];

    await update({ channel: CHANNEL_ID, messageTs: '1700.0002', text: 'Done', blocks }, trigger);

    expect(trigger).toHaveBeenCalledWith(expect.objectContaining({ blocks }));
  });

  it('rejects a blank channel before calling Relay', async () => {
    const trigger = jest.fn();

    await expect(
      update({ channel: ' # ', messageTs: '1700.0002', text: 'x' }, trigger)
    ).rejects.toThrow('Channel is required.');
    expect(trigger).not.toHaveBeenCalled();
  });

  it('restates a 403 as an unconnected channel', async () => {
    const trigger = jest.fn().mockRejectedValue(relayError(403));

    await expect(
      update({ channel: CHANNEL_ID, messageTs: '1700.0002', text: 'edited' }, trigger)
    ).rejects.toThrow(
      new Error('This channel is not connected. Connect it in the Elastic Slack app settings.')
    );
  });
});

describe('relayListChannels', () => {
  const list = async (input: Record<string, unknown>, listBindings: jest.Mock) =>
    relayListChannels(
      { client: { listBindings } as never, tenantKey: 'team-A' },
      createContext(relaySecrets, { listBindings }),
      { limit: 100, ...input } as Parameters<typeof relayListChannels>[2]
    );

  it('maps connected bindings onto conversations.list-shaped channels', async () => {
    const listBindings = jest.fn().mockResolvedValue({
      bindings: [
        { scope_id: 'C123', display_name: 'general', visibility: 'public' },
        { scope_id: 'C456', display_name: 'secrets', visibility: 'private' },
      ],
    });

    await expect(list({}, listBindings)).resolves.toEqual({
      ok: true,
      source: 'relay-bindings',
      channels: [
        { id: 'C123', name: 'general', is_private: false },
        { id: 'C456', name: 'secrets', is_private: true },
      ],
      nextCursor: undefined,
      hasMore: false,
    });
  });

  it('falls back to the channel id when a binding has no display snapshot', async () => {
    const listBindings = jest.fn().mockResolvedValue({ bindings: [{ scope_id: 'C123' }] });

    await expect(list({}, listBindings)).resolves.toMatchObject({
      channels: [{ id: 'C123', name: 'C123', is_private: false }],
    });
  });

  it('drops a binding carrying no channel id', async () => {
    const listBindings = jest
      .fn()
      .mockResolvedValue({ bindings: [{ display_name: 'orphan' }, { scope_id: 'C123' }] });

    await expect(list({}, listBindings)).resolves.toMatchObject({
      channels: [{ id: 'C123' }],
    });
  });

  it('keeps a private channel even when types asks for public only', async () => {
    const listBindings = jest
      .fn()
      .mockResolvedValue({ bindings: [{ scope_id: 'C456', visibility: 'private' }] });

    await expect(
      list({ types: ['public_channel'], excludeArchived: true }, listBindings)
    ).resolves.toMatchObject({ channels: [{ id: 'C456', is_private: true }] });
  });

  it('reports more pages and forwards the cursor back', async () => {
    const listBindings = jest
      .fn()
      .mockResolvedValue({ bindings: [{ scope_id: 'C123' }], nextCursor: 'page-2' });

    await expect(list({ cursor: 'page-1' }, listBindings)).resolves.toMatchObject({
      nextCursor: 'page-2',
      hasMore: true,
    });
    expect(listBindings).toHaveBeenCalledWith('team-A', { limit: 100, cursor: 'page-1' });
  });

  it('clamps a limit above the Relay page maximum', async () => {
    const listBindings = jest.fn().mockResolvedValue({ bindings: [] });

    await list({ limit: 1000 }, listBindings);

    expect(listBindings).toHaveBeenCalledWith('team-A', { limit: 200 });
  });

  it('ignores raw and still returns the compact channel shape', async () => {
    const listBindings = jest.fn().mockResolvedValue({
      bindings: [{ scope_id: 'C123', display_name: 'general', visibility: 'public' }],
      nextCursor: 'page-2',
    });

    await expect(list({ raw: true }, listBindings)).resolves.toEqual({
      ok: true,
      source: 'relay-bindings',
      channels: [{ id: 'C123', name: 'general', is_private: false }],
      nextCursor: 'page-2',
      hasMore: true,
    });
  });

  it('recommends reconnecting the app when the bindings lookup returns 403', async () => {
    const listBindings = jest.fn().mockRejectedValue(relayError(403));

    await expect(list({}, listBindings)).rejects.toThrow(
      new Error('Not allowed to read the connected channels. Reconnect the Elastic Slack app.')
    );
  });

  it('restates a 409 as an uninstalled app', async () => {
    const listBindings = jest.fn().mockRejectedValue(relayError(409));

    await expect(list({}, listBindings)).rejects.toThrow(/no longer installed/);
  });

  it('passes other failures through untouched', async () => {
    const cause = relayError(502);
    const listBindings = jest.fn().mockRejectedValue(cause);

    await expect(list({}, listBindings)).rejects.toBe(cause);
  });
});

describe('relayResolveChannelId', () => {
  const resolve = async (input: Record<string, unknown>, listBindings: jest.Mock) =>
    relayResolveChannelId(
      { client: { listBindings } as never, tenantKey: 'team-A' },
      createContext(relaySecrets, { listBindings }),
      { match: 'exact', limit: 100, maxPages: 3, ...input } as Parameters<
        typeof relayResolveChannelId
      >[2]
    );

  it('resolves an exact name, ignoring a leading hash and case', async () => {
    const listBindings = jest
      .fn()
      .mockResolvedValue({ bindings: [{ scope_id: 'C123', display_name: 'General' }] });

    await expect(resolve({ name: '#general' }, listBindings)).resolves.toEqual({
      ok: true,
      found: true,
      id: 'C123',
      name: 'General',
      source: 'relay-bindings',
      pagesFetched: 1,
      nextCursor: undefined,
    });
  });

  it('does not match a partial name under exact', async () => {
    const listBindings = jest
      .fn()
      .mockResolvedValue({ bindings: [{ scope_id: 'C123', display_name: 'general-alerts' }] });

    await expect(resolve({ name: 'general' }, listBindings)).resolves.toMatchObject({
      found: false,
    });
  });

  it('matches a partial name under contains', async () => {
    const listBindings = jest
      .fn()
      .mockResolvedValue({ bindings: [{ scope_id: 'C123', display_name: 'general-alerts' }] });

    await expect(
      resolve({ name: 'general', match: 'contains' }, listBindings)
    ).resolves.toMatchObject({ found: true, id: 'C123' });
  });

  it('walks to a later page to find the channel', async () => {
    const listBindings = jest
      .fn()
      .mockResolvedValueOnce({
        bindings: [{ scope_id: 'C111', display_name: 'other' }],
        nextCursor: 'page-2',
      })
      .mockResolvedValueOnce({ bindings: [{ scope_id: 'C123', display_name: 'general' }] });

    await expect(resolve({ name: 'general' }, listBindings)).resolves.toMatchObject({
      found: true,
      id: 'C123',
      pagesFetched: 2,
    });
    expect(listBindings).toHaveBeenLastCalledWith('team-A', { limit: 100, cursor: 'page-2' });
  });

  it('stops at maxPages and reports where it got to', async () => {
    const listBindings = jest.fn().mockResolvedValue({
      bindings: [{ scope_id: 'C111', display_name: 'other' }],
      nextCursor: 'next',
    });

    await expect(resolve({ name: 'general', maxPages: 2 }, listBindings)).resolves.toMatchObject({
      found: false,
      id: undefined,
      name: 'general',
      pagesFetched: 2,
      nextCursor: 'next',
    });
    expect(listBindings).toHaveBeenCalledTimes(2);
  });

  it('reports not found without a cursor once the pages run out', async () => {
    const listBindings = jest.fn().mockResolvedValue({ bindings: [] });

    await expect(resolve({ name: 'general' }, listBindings)).resolves.toMatchObject({
      found: false,
      nextCursor: undefined,
      pagesFetched: 1,
    });
  });
});

describe('relayGetConversationHistory', () => {
  const NOW_SECONDS = 1_700_000_000;

  const read = async (
    input: Record<string, unknown>,
    deps: { readMessages: jest.Mock; listBindings?: jest.Mock }
  ) =>
    relayGetConversationHistory(
      { client: deps as never, tenantKey: 'team-A' },
      createContext(relaySecrets, deps),
      { limit: 100, ...input } as Parameters<typeof relayGetConversationHistory>[2]
    );

  const page = (overrides: Record<string, unknown> = {}) => ({
    channel: { id: 'C123', name: 'alerts' },
    messages: [
      {
        ts: '1699999990.000200',
        threadTs: '1699999990.000200',
        replyCount: 3,
        author: { id: 'U1', isBot: false },
        text: 'checkout is down',
      },
      { ts: '1699999000.000100', author: { name: 'Elastic', isBot: true }, text: 'alert fired' },
    ],
    truncated: false,
    ...overrides,
  });

  beforeEach(() => {
    jest.useFakeTimers({ now: NOW_SECONDS * 1000 });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('reads the last two hours by default, clamping the limit, and maps the messages', async () => {
    const readMessages = jest.fn().mockResolvedValue(page());

    await expect(read({ channel: 'C123', limit: 1000 }, { readMessages })).resolves.toEqual({
      ok: true,
      channel: 'C123',
      channelName: 'alerts',
      messages: [
        {
          ts: '1699999990.000200',
          user: 'U1',
          username: undefined,
          is_bot: false,
          text: 'checkout is down',
          thread_ts: '1699999990.000200',
          reply_count: 3,
        },
        {
          ts: '1699999000.000100',
          user: undefined,
          username: 'Elastic',
          is_bot: true,
          text: 'alert fired',
          thread_ts: undefined,
          reply_count: undefined,
        },
      ],
      nextCursor: undefined,
      hasMore: false,
    });
    expect(readMessages).toHaveBeenCalledWith({
      tenantKey: 'team-A',
      channelId: 'C123',
      oldest: String(NOW_SECONDS - 7200),
      limit: 200,
    });
  });

  it('pages back from the oldest message returned, keeping the floor', async () => {
    const readMessages = jest.fn().mockResolvedValue(page({ truncated: true }));

    const first = await read(
      { channel: 'C123', oldest: '1699000000', latest: '1700000000' },
      { readMessages }
    );
    expect(first).toMatchObject({ hasMore: true, nextCursor: '1699000000:1699999000.000100' });

    await read({ channel: 'C123', cursor: '1699000000:1699999000.000100' }, { readMessages });
    expect(readMessages).toHaveBeenLastCalledWith(
      expect.objectContaining({ oldest: '1699000000', latest: '1699999000.000100' })
    );
  });

  it.each([
    { input: { channel: 'C123', cursor: 'abc:1700000000' }, message: /Invalid cursor/ },
    { input: { channel: 'C123', latest: 'yesterday' }, message: /Slack timestamps/ },
    { input: { channel: '#alerts' }, message: /Pass the channel ID/ },
  ])('rejects $input before calling Relay', async ({ input, message }) => {
    const readMessages = jest.fn();

    await expect(read(input, { readMessages })).rejects.toThrow(message);
    expect(readMessages).not.toHaveBeenCalled();
  });

  it.each([
    {
      error: relayError(403, {
        reason: 'not_readable',
        relayMessage: 'private channels cannot be read',
      }),
      expected: {
        ok: false,
        reason: 'not_readable',
        channel: 'C123',
        message: 'private channels cannot be read',
      },
    },
    {
      error: relayError(403, { reason: 'not_readable' }),
      expected: { ok: false, reason: 'not_readable', channel: 'C123' },
    },
    {
      error: relayError(429, { reason: 'throttled', retryAfterSeconds: 30 }),
      expected: { ok: false, reason: 'throttled', retry_after_seconds: 30 },
    },
  ])('returns $expected.reason as a result, not an error', async ({ error, expected }) => {
    const readMessages = jest.fn().mockRejectedValue(error);

    await expect(read({ channel: 'C123' }, { readMessages })).resolves.toEqual(expected);
  });

  it('restates a rejected window as the 7-day limit', async () => {
    const readMessages = jest.fn().mockRejectedValue(relayError(400, { reason: 'bad_request' }));

    await expect(read({ channel: 'C123' }, { readMessages })).rejects.toThrow(/at most 7 days/);
  });
});

describe('relayGetConversationReplies', () => {
  const PARENT_TS = '1699999000.000100';

  const read = async (input: Record<string, unknown>, readThread: jest.Mock) =>
    relayGetConversationReplies(
      { client: { readThread } as never, tenantKey: 'team-A' },
      createContext(relaySecrets, { readThread }),
      { limit: 100, ts: PARENT_TS, ...input } as Parameters<typeof relayGetConversationReplies>[2]
    );

  const page = (truncated: boolean, ...tss: string[]) => ({
    channel: { id: 'C123', name: 'alerts' },
    messages: tss.map((ts) => ({ ts, author: { id: 'U1', isBot: false }, text: 'reply' })),
    truncated,
  });

  it('reads the whole thread and pages forward from the newest message returned', async () => {
    const readThread = jest
      .fn()
      .mockResolvedValue(page(true, PARENT_TS, '1699999100.000100', '1699999200.000100'));

    await expect(read({ channel: 'C123', limit: 1000 }, readThread)).resolves.toMatchObject({
      ok: true,
      ts: PARENT_TS,
      channelName: 'alerts',
      nextCursor: '1699999200.000100:',
      hasMore: true,
    });
    expect(readThread).toHaveBeenCalledWith({
      tenantKey: 'team-A',
      channelId: 'C123',
      threadTs: PARENT_TS,
      limit: 200,
    });

    await read({ channel: 'C123', cursor: '1699999200.000100:' }, readThread);
    expect(readThread).toHaveBeenLastCalledWith(
      expect.objectContaining({ oldest: '1699999200.000100' })
    );
  });

  it.each([
    ['ends where it began', [PARENT_TS, '1699999200.000100']],
    ['holds only the parent', [PARENT_TS]],
  ])('stops paging when a truncated page %s', async (_, tss) => {
    const readThread = jest.fn().mockResolvedValue(page(true, ...tss));

    await expect(
      read({ channel: 'C123', cursor: '1699999200.000100:' }, readThread)
    ).resolves.toMatchObject({ nextCursor: undefined, hasMore: false });
  });

  it('rejects a ts that is not a message timestamp before calling Relay', async () => {
    const readThread = jest.fn();

    await expect(read({ channel: 'C123', ts: '1699999000' }, readThread)).rejects.toThrow(
      /parent message timestamp/
    );
    expect(readThread).not.toHaveBeenCalled();
  });
});

describe('relaySearchMessages', () => {
  const search = async (input: Record<string, unknown>, searchMessages: jest.Mock) =>
    relaySearchMessages(
      { client: { searchMessages } as never, tenantKey: 'team-A' },
      createContext(relaySecrets, { searchMessages }),
      input as Parameters<typeof relaySearchMessages>[2]
    );

  it('sends the query with its filters and maps the matches like the direct path', async () => {
    const searchMessages = jest.fn().mockResolvedValue({
      matches: [
        {
          ts: '1700000000.000100',
          channel: { id: 'C9', name: 'incident-42' },
          author: { id: 'U1', name: 'ana', isBot: false },
          text: 'rolled back checkout',
          permalink: 'https://example.slack.com/archives/C9/p1700000000000100',
        },
      ],
      nextCursor: 'next',
      truncated: false,
    });

    await expect(
      search({ query: 'rollback', inChannel: 'incident-42', after: '2026-12-01' }, searchMessages)
    ).resolves.toEqual({
      ok: true,
      query: 'rollback in:incident-42 after:2026-12-01',
      total: 1,
      response_metadata: { next_cursor: 'next' },
      truncated: false,
      matches: [
        {
          ts: '1700000000.000100',
          text: 'rolled back checkout',
          permalink: 'https://example.slack.com/archives/C9/p1700000000000100',
          channel: { id: 'C9', name: 'incident-42' },
          sender: { userId: 'U1', username: 'ana', is_bot: false },
        },
      ],
    });
    expect(searchMessages).toHaveBeenCalledWith({
      tenantKey: 'team-A',
      query: 'rollback in:incident-42 after:2026-12-01',
      limit: 20,
    });
  });

  it.each([
    {
      error: relayError(403, { reason: 'not_readable', relayMessage: 'the mention token expired' }),
      expected: { ok: false, reason: 'not_readable', message: 'the mention token expired' },
    },
    {
      error: relayError(403, {
        reason: 'search_unavailable',
        relayMessage: 'Slack does not offer search to this app in this workspace',
      }),
      expected: {
        ok: false,
        reason: 'search_unavailable',
        message: 'Slack does not offer search to this app in this workspace',
      },
    },
    {
      error: relayError(503, { reason: 'not_ready', retryAfterSeconds: 1 }),
      expected: { ok: false, reason: 'not_ready', retry_after_seconds: 1 },
    },
    {
      error: relayError(429, { reason: 'throttled', retryAfterSeconds: 30 }),
      expected: { ok: false, reason: 'throttled', retry_after_seconds: 30 },
    },
    {
      error: relayError(429, { reason: 'budget_exhausted', relayMessage: 'read budget exhausted' }),
      expected: { ok: false, reason: 'budget_exhausted', message: 'read budget exhausted' },
    },
  ])('returns $expected.reason as a result, not an error', async ({ error, expected }) => {
    const searchMessages = jest.fn().mockRejectedValue(error);

    await expect(search({ query: 'rollback' }, searchMessages)).resolves.toEqual(expected);
  });

  it.each([
    { status: 400, relayMessage: 'search cursor is not valid; search again without it' },
    { status: 403, relayMessage: 'caller is not allowed to search' },
  ])('passes on the Relay message for a $status', async ({ status, relayMessage }) => {
    const searchMessages = jest.fn().mockRejectedValue(relayError(status, { relayMessage }));

    await expect(search({ query: 'rollback', cursor: 'stale' }, searchMessages)).rejects.toThrow(
      relayMessage
    );
  });

  it.each([
    { input: { query: 'x'.repeat(1001) }, error: /at most 1000 characters/ },
    {
      input: { query: 'rollback', sort: 'timestamp', sortDir: 'desc' },
      error: /cannot sort them by time/,
    },
  ])('refuses $error before calling the Relay', async ({ input, error }) => {
    const searchMessages = jest.fn();

    await expect(search(input, searchMessages)).rejects.toThrow(error);
    expect(searchMessages).not.toHaveBeenCalled();
  });
});

describe('relayTest', () => {
  it('proves the Relay path by reading a single binding', async () => {
    const listBindings = jest.fn().mockResolvedValue({ bindings: [{ scope_id: 'C123' }] });

    await expect(
      relayTest(
        { client: { listBindings } as never, tenantKey: 'team-A' },
        createContext(relaySecrets, { listBindings })
      )
    ).resolves.toEqual({});
    expect(listBindings).toHaveBeenCalledWith('team-A', { limit: 1 });
  });

  it('fails with the restated reason when the workspace is gone', async () => {
    const listBindings = jest.fn().mockRejectedValue(relayError(409));

    await expect(
      relayTest(
        { client: { listBindings } as never, tenantKey: 'team-A' },
        createContext(relaySecrets, { listBindings })
      )
    ).rejects.toThrow(/no longer installed/);
  });
});

describe('slackRelay.assertNotSupported', () => {
  it('returns without throwing for a connector holding its own Slack token', () => {
    expect(() =>
      slackRelay.assertNotSupported(createContext({ authType: 'bearer' }), 'whoAmI')
    ).not.toThrow();
    expect(() => slackRelay.assertNotSupported(createContext({}), 'whoAmI')).not.toThrow();
  });

  it('throws naming the action and the supported list under relay auth', () => {
    expect(() =>
      slackRelay.assertNotSupported(createContext(relaySecrets, { trigger: jest.fn() }), 'whoAmI')
    ).toThrow(
      'whoAmI is not available through the Elastic Slack app. Supported actions: sendMessage, updateMessage, listChannels, resolveChannelId, getConversationHistory, getConversationReplies, searchMessages.'
    );
  });
});
