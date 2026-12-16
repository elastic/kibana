/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { RELAY_AUTH_ID } from '../../auth_types/relay';
import type { ActionContext } from '../../connector_spec';
import type { RelayActionClient } from '../../relay_action_client';
import type {
  SlackGetConversationHistoryInput,
  SlackGetConversationRepliesInput,
  SlackListChannelsInput,
  SlackResolveChannelIdInput,
  SlackSearchMessagesInput,
  SlackSendMessageInput,
  SlackUpdateMessageInput,
} from './types';
import { SLACK_SEARCH_DEFAULT_COUNT } from './types';
import { buildSearchQuery } from './search_query';

const getRelaySupportedActions = () => Object.keys(slackRelay.actions);

/** The Relay's own max page size; the Slack schemas allow far larger limits. */
const RELAY_MAX_BINDINGS_PAGE = 200;

/** Marks results as coming from the connected bindings rather than a `conversations.list` call. */
const RELAY_CHANNEL_SOURCE = 'relay-bindings' as const;

export type SlackRelayClient = Omit<RelayActionClient, 'trigger'> & {
  trigger(
    input: Parameters<RelayActionClient['trigger']>[0] & {
      blocks?: Array<Record<string, unknown>>;
    }
  ): ReturnType<RelayActionClient['trigger']>;
};

export interface SlackRelayConnection {
  client: SlackRelayClient;
  tenantKey: string;
}

const isRelayAuth = (ctx: ActionContext): boolean =>
  (ctx.secrets as { authType?: string } | undefined)?.authType === RELAY_AUTH_ID;

/**
 * The Relay connection for this execution, or `null` when the connector holds its own Slack token.
 *
 * Throws rather than falling back to `ctx.client`: a relay connector has no token, so a direct call
 * would fail with an opaque `invalid_auth` well after the reason was knowable.
 */
export function getRelayConnection(ctx: ActionContext): SlackRelayConnection | null {
  if (!isRelayAuth(ctx)) {
    return null;
  }

  if (!ctx.relay) {
    throw new Error('This connector uses the Elastic Slack app, which is not configured.');
  }

  const tenantKey = (ctx.secrets as { tenantKey?: string } | undefined)?.tenantKey;
  if (!tenantKey) {
    throw new Error(
      'This connector is not linked to a Slack workspace. Reconnect the Elastic Slack app.'
    );
  }

  return { client: ctx.relay, tenantKey };
}

const getStatusCode = (error: unknown): number | undefined => {
  const statusCode = (error as { statusCode?: unknown } | null)?.statusCode;
  return typeof statusCode === 'number' ? statusCode : undefined;
};

function toUserFacingError(error: unknown): unknown {
  switch (getStatusCode(error)) {
    case 403:
      return new Error(
        'This channel is not connected. Connect it in the Elastic Slack app settings.'
      );
    case 409:
      return new Error(
        'The Elastic Slack app is no longer installed in this workspace. Reconnect it.'
      );
    case 429:
      return new Error('Slack rate-limited this request. Try again shortly.');
    default:
      return error;
  }
}

/** Posts through the Relay, returning the timestamp as `ts` and `timestamp` so callers can thread on either. */
export async function relaySendMessage(
  connection: SlackRelayConnection,
  ctx: ActionContext,
  input: SlackSendMessageInput
): Promise<{
  ok: true;
  channel: string;
  ts: string;
  timestamp: string;
  workspace: string;
  externalConversationId?: string;
}> {
  if (input.unfurlLinks !== undefined || input.unfurlMedia !== undefined) {
    ctx.log.debug(
      'Slack sendMessage: unfurl options are not supported through the Elastic Slack app and were ignored'
    );
  }

  const channel = input.channel.trim();
  if (channel.length === 0 || channel === '#') {
    throw new Error('Channel is required.');
  }

  ctx.log.debug(`Slack sendMessage request through relay: channel=${channel}`);

  try {
    const {
      ref,
      channel: resolvedChannel,
      externalConversationId,
    } = await connection.client.trigger({
      tenantKey: connection.tenantKey,
      channel,
      message: input.text,
      ...(input.blocks?.length ? { blocks: input.blocks } : {}),
      ...(input.threadTs ? { threadTs: input.threadTs } : {}),
    });

    return {
      ok: true,
      channel: resolvedChannel,
      ts: ref,
      timestamp: ref,
      workspace: connection.tenantKey,
      ...(externalConversationId ? { externalConversationId } : {}),
    };
  } catch (error) {
    ctx.log.error(`Slack sendMessage through relay failed: ${(error as Error).message}`);
    throw toUserFacingError(error);
  }
}

/** Edits a message this app posted through the Relay, returning its timestamp as `ts`. */
export async function relayUpdateMessage(
  connection: SlackRelayConnection,
  ctx: ActionContext,
  input: SlackUpdateMessageInput
): Promise<{ ok: true; channel: string; ts: string }> {
  const channel = input.channel.trim();
  if (channel.length === 0 || channel === '#') {
    throw new Error('Channel is required.');
  }

  ctx.log.debug(`Slack updateMessage request through relay: channel=${channel}`);

  try {
    const { ref, channel: resolvedChannel } = await connection.client.trigger({
      tenantKey: connection.tenantKey,
      channel,
      message: input.text,
      ...(input.blocks?.length ? { blocks: input.blocks } : {}),
      messageTs: input.messageTs,
    });

    return { ok: true, channel: resolvedChannel, ts: ref };
  } catch (error) {
    ctx.log.error(`Slack updateMessage through relay failed: ${(error as Error).message}`);
    throw toUserFacingError(error);
  }
}

/** Shaped like a `conversations.list` entry, so callers need no relay branch. */
interface RelayChannel {
  id: string;
  name: string;
  is_private: boolean;
}

type RelayBindings = Awaited<ReturnType<RelayActionClient['listBindings']>>['bindings'];

const toChannels = (bindings: RelayBindings): RelayChannel[] =>
  bindings.flatMap(({ scope_id: id, display_name: displayName, visibility }) =>
    id
      ? [
          {
            id,
            // Bindings predating the Relay's display snapshots carry no name, and an unlabeled
            // entry in a channel picker is worse than one reading `C0123456789`.
            name: displayName ?? id,
            is_private: visibility === 'private',
          },
        ]
      : []
  );

const fetchBindingsPage = async (
  { client, tenantKey }: SlackRelayConnection,
  ctx: ActionContext,
  { cursor, limit }: { cursor?: string; limit: number }
) => {
  try {
    return await client.listBindings(tenantKey, {
      limit: Math.min(limit, RELAY_MAX_BINDINGS_PAGE),
      ...(cursor ? { cursor } : {}),
    });
  } catch (error) {
    ctx.log.error(`Slack bindings lookup through relay failed: ${(error as Error).message}`);
    if (getStatusCode(error) === 403) {
      throw new Error(
        'Not allowed to read the connected channels. Reconnect the Elastic Slack app.'
      );
    }
    throw toUserFacingError(error);
  }
};

/**
 * Lists the channels connected to the Elastic Slack app rather than the whole workspace — the only
 * ones this connector could post to anyway.
 *
 * `types` and `excludeArchived` are ignored: the bindings are already an admin-built allow-list, and
 * the schema's `public_channel`-only default would drop every connected private channel from callers
 * that pass no input at all, such as the alerting rule form's channel selector.
 */
export async function relayListChannels(
  connection: SlackRelayConnection,
  ctx: ActionContext,
  input: SlackListChannelsInput
) {
  ctx.log.debug('Slack listChannels request through relay');

  const page = await fetchBindingsPage(connection, ctx, {
    cursor: input.cursor,
    limit: input.limit,
  });

  // `raw` is ignored: there is no Slack API body to pass through.
  return {
    ok: true as const,
    source: RELAY_CHANNEL_SOURCE,
    channels: toChannels(page.bindings),
    nextCursor: page.nextCursor,
    hasMore: Boolean(page.nextCursor),
  };
}

/** Resolves a name against the connected channels only. */
export async function relayResolveChannelId(
  connection: SlackRelayConnection,
  ctx: ActionContext,
  input: SlackResolveChannelIdInput
) {
  const nameNorm = input.name.trim().replace(/^#/, '').toLowerCase();

  let cursor = input.cursor;
  let pagesFetched = 0;

  while (pagesFetched < input.maxPages) {
    ctx.log.debug(`Slack connected-channel scan through relay (page ${pagesFetched + 1})`);
    const page = await fetchBindingsPage(connection, ctx, { cursor, limit: input.limit });

    const found = toChannels(page.bindings).find(({ name }) => {
      const candidate = name.toLowerCase();
      return input.match === 'exact' ? candidate === nameNorm : candidate.includes(nameNorm);
    });

    pagesFetched += 1;

    if (found) {
      return {
        ok: true,
        found: true as const,
        id: found.id,
        name: found.name,
        source: RELAY_CHANNEL_SOURCE,
        pagesFetched,
        nextCursor: page.nextCursor,
      };
    }

    if (!page.nextCursor) {
      cursor = undefined;
      break;
    }
    cursor = page.nextCursor;
  }

  return {
    ok: true,
    found: false as const,
    id: undefined,
    name: nameNorm,
    source: RELAY_CHANNEL_SOURCE,
    pagesFetched,
    nextCursor: cursor,
  };
}

const SLACK_CONVERSATION_ID = /^[CGD][A-Z0-9]+$/;

// A Slack ts or whole epoch seconds:
// https://docs.slack.dev/reference/methods/conversations.history#arguments
const SLACK_WINDOW_BOUND = /^\d{1,12}(\.\d{1,6})?$/;

const SLACK_MESSAGE_TS = /^\d{1,12}\.\d{1,6}$/;

const RELAY_MAX_READ_LIMIT = 200;

/** The Relay's own default, made explicit so later pages keep the same floor. */
const RELAY_DEFAULT_HISTORY_WINDOW_SECONDS = 2 * 60 * 60;

/**
 * A read or search the Relay refused. Returned, not thrown: Agent Builder hints every thrown 403
 * as bad credentials and every 429 as "do not move on". `not_ready` means the Relay has not
 * recorded the @mention's run yet. The `search_*` reasons are Slack refusing the search itself, and
 * `budget_exhausted` means this run has used up its Relay calls; retrying either won't help.
 */
type RelayReadOutcome =
  | { ok: false; reason: RelayRefusalReason; channel?: string; message?: string }
  | { ok: false; reason: 'not_ready' | 'throttled'; retry_after_seconds?: number };

const RELAY_REFUSAL_REASONS = [
  'not_readable',
  'search_token_expired',
  'search_not_granted',
  'search_restricted',
  'search_unavailable',
  'budget_exhausted',
] as const;

type RelayRefusalReason = (typeof RELAY_REFUSAL_REASONS)[number];

const isRelayRefusal = (reason: string | undefined): reason is RelayRefusalReason =>
  (RELAY_REFUSAL_REASONS as readonly unknown[]).includes(reason);

interface ReadWindow {
  oldest?: string;
  latest?: string;
}

const getRelayErrorDetails = (error: unknown) => {
  const { statusCode, reason, relayMessage, retryAfterSeconds } = (error ?? {}) as {
    statusCode?: unknown;
    reason?: unknown;
    relayMessage?: unknown;
    retryAfterSeconds?: unknown;
  };
  return {
    statusCode: typeof statusCode === 'number' ? statusCode : undefined,
    reason: typeof reason === 'string' ? reason : undefined,
    relayMessage: typeof relayMessage === 'string' && relayMessage ? relayMessage : undefined,
    retryAfterSeconds: typeof retryAfterSeconds === 'number' ? retryAfterSeconds : undefined,
  };
};

const toReadOutcome = (error: unknown, channel?: string): RelayReadOutcome | undefined => {
  const { statusCode, reason, relayMessage, retryAfterSeconds } = getRelayErrorDetails(error);
  if ((statusCode === 403 || statusCode === 429) && isRelayRefusal(reason)) {
    return {
      ok: false,
      reason,
      ...(channel ? { channel } : {}),
      ...(relayMessage ? { message: relayMessage } : {}),
    };
  }
  const retry = retryAfterSeconds !== undefined ? { retry_after_seconds: retryAfterSeconds } : {};
  if (statusCode === 503 && reason === 'not_ready') {
    return { ok: false, reason: 'not_ready', ...retry };
  }
  if (statusCode === 429) {
    return { ok: false, reason: 'throttled', ...retry };
  }
  return undefined;
};

const toReadError = (error: unknown): unknown =>
  getRelayErrorDetails(error).statusCode === 400
    ? new Error(
        'The Elastic Slack app rejected the read window. oldest and latest take Slack timestamps, and a window is at most 7 days.'
      )
    : toUserFacingError(error);

/** `oldest:latest`, either side empty when open. */
const encodeReadCursor = ({ oldest, latest }: ReadWindow): string =>
  `${oldest ?? ''}:${latest ?? ''}`;

const decodeReadCursor = (cursor: string): ReadWindow => {
  const bounds = cursor.split(':');
  if (bounds.length !== 2 || bounds.some((bound) => bound && !SLACK_WINDOW_BOUND.test(bound))) {
    throw new Error(
      'Invalid cursor. Pass the nextCursor from the previous response unchanged, or omit it.'
    );
  }
  const [oldest, latest] = bounds;
  return { ...(oldest ? { oldest } : {}), ...(latest ? { latest } : {}) };
};

type RelayReadPage = Awaited<ReturnType<RelayActionClient['readMessages']>>;

const prepareRead = (
  ctx: ActionContext,
  action: string,
  input: { channel: string; oldest?: string; latest?: string; inclusive?: boolean; raw?: boolean }
): string => {
  if (input.inclusive !== undefined || input.raw) {
    ctx.log.debug(
      `Slack ${action}: inclusive and raw are not supported through the Elastic Slack app and were ignored`
    );
  }
  if ([input.oldest, input.latest].some((bound) => bound && !SLACK_WINDOW_BOUND.test(bound))) {
    throw new Error('oldest and latest take Slack timestamps, e.g. "1700000000.000100".');
  }
  const channelId = input.channel.trim();
  if (!SLACK_CONVERSATION_ID.test(channelId)) {
    throw new Error(
      `"${channelId}" is not a channel ID. Pass the channel ID (C...) from listChannels.`
    );
  }
  return channelId;
};

const readPage = async (
  ctx: ActionContext,
  action: string,
  channelId: string,
  read: () => Promise<RelayReadPage>
): Promise<RelayReadPage | RelayReadOutcome> => {
  ctx.log.debug(`Slack ${action} request through relay: channel=${channelId}`);
  try {
    return await read();
  } catch (error) {
    const outcome = toReadOutcome(error, channelId);
    if (outcome) {
      return outcome;
    }
    ctx.log.error(`Slack ${action} through relay failed: ${(error as Error).message}`);
    throw toReadError(error);
  }
};

const toReadResult = (page: RelayReadPage, nextCursor: string | undefined) => ({
  ok: true as const,
  channel: page.channel.id,
  channelName: page.channel.name,
  messages: page.messages.map(({ ts, threadTs, replyCount, author, text }) => ({
    ts,
    user: author.id,
    username: author.name,
    is_bot: author.isBot,
    text,
    thread_ts: threadTs,
    reply_count: replyCount,
  })),
  nextCursor,
  hasMore: nextCursor !== undefined,
});

/**
 * Reads a connected public channel through the Relay, newest first. The Relay has no cursor, so
 * `nextCursor` encodes the next window: the same floor, ending just before the oldest message
 * returned.
 *
 * `inclusive` and `raw` are ignored, and messages carry text only: no blocks, attachments or files.
 */
export async function relayGetConversationHistory(
  connection: SlackRelayConnection,
  ctx: ActionContext,
  input: SlackGetConversationHistoryInput
) {
  const channelId = prepareRead(ctx, 'getConversationHistory', input);

  const window = input.cursor
    ? decodeReadCursor(input.cursor)
    : {
        oldest:
          input.oldest ??
          String(
            Math.max(
              0,
              Math.floor(Number(input.latest ?? Date.now() / 1000)) -
                RELAY_DEFAULT_HISTORY_WINDOW_SECONDS
            )
          ),
        ...(input.latest ? { latest: input.latest } : {}),
      };

  const page = await readPage(ctx, 'getConversationHistory', channelId, () =>
    connection.client.readMessages({
      tenantKey: connection.tenantKey,
      channelId,
      ...window,
      limit: Math.min(input.limit, RELAY_MAX_READ_LIMIT),
    })
  );
  if ('ok' in page) {
    return page;
  }

  const last = page.messages.at(-1);
  return toReadResult(
    page,
    page.truncated && last ? encodeReadCursor({ ...window, latest: last.ts }) : undefined
  );
}

/**
 * Reads one thread of a connected public channel through the Relay, oldest first with the parent
 * message included. `nextCursor` encodes the next window, starting just after the newest message
 * returned.
 *
 * `inclusive` and `raw` are ignored, and messages carry text only: no blocks, attachments or files.
 */
export async function relayGetConversationReplies(
  connection: SlackRelayConnection,
  ctx: ActionContext,
  input: SlackGetConversationRepliesInput
) {
  if (!SLACK_MESSAGE_TS.test(input.ts)) {
    throw new Error('ts takes the parent message timestamp, e.g. "1700000000.000100".');
  }
  const channelId = prepareRead(ctx, 'getConversationReplies', input);

  const window = input.cursor
    ? decodeReadCursor(input.cursor)
    : {
        ...(input.oldest ? { oldest: input.oldest } : {}),
        ...(input.latest ? { latest: input.latest } : {}),
      };

  const page = await readPage(ctx, 'getConversationReplies', channelId, () =>
    connection.client.readThread({
      tenantKey: connection.tenantKey,
      channelId,
      threadTs: input.ts,
      ...window,
      limit: Math.min(input.limit, RELAY_MAX_READ_LIMIT),
    })
  );
  if ('ok' in page) {
    return page;
  }

  const last = page.messages.at(-1);
  // Only a reply newer than the floor moves the window; anything else would loop.
  const nextCursor =
    page.truncated && last && last.ts !== input.ts && last.ts !== window.oldest
      ? encodeReadCursor({ ...window, oldest: last.ts })
      : undefined;
  return { ...toReadResult(page, nextCursor), ts: input.ts };
}

/** The Relay's own cap; the Slack schema allows longer queries. */
const RELAY_MAX_SEARCH_QUERY_LENGTH = 1000;

/**
 * Results match the direct path's compact shape. `includeContextMessages`, `includeBots`,
 * `includeMessageBlocks` and `raw` are ignored. The Relay always gets Slack's default order, most
 * relevant first, and a timestamp sort returns different matches, so any other order is refused:
 * https://docs.slack.dev/reference/methods/assistant.search.context#search-capabilities
 */
export async function relaySearchMessages(
  connection: SlackRelayConnection,
  ctx: ActionContext,
  input: SlackSearchMessagesInput
) {
  if (input.sort === 'timestamp' || input.sortDir === 'asc') {
    throw new Error(
      'The Elastic Slack app returns search results most relevant first and cannot sort them by time. Search without sort and sortDir, and compare the ts of each match instead.'
    );
  }
  const query = buildSearchQuery(input);
  if (query.length > RELAY_MAX_SEARCH_QUERY_LENGTH) {
    throw new Error(
      `The search query is too long for the Elastic Slack app (at most ${RELAY_MAX_SEARCH_QUERY_LENGTH} characters with its filters).`
    );
  }
  ctx.log.debug('Slack searchMessages request through relay');

  let page: Awaited<ReturnType<SlackRelayClient['searchMessages']>>;
  try {
    page = await connection.client.searchMessages({
      tenantKey: connection.tenantKey,
      query,
      limit: input.count ?? SLACK_SEARCH_DEFAULT_COUNT,
      ...(input.cursor ? { cursor: input.cursor } : {}),
    });
  } catch (error) {
    const outcome = toReadOutcome(error);
    if (outcome) {
      return outcome;
    }
    ctx.log.error(`Slack searchMessages through relay failed: ${(error as Error).message}`);
    const { statusCode, relayMessage } = getRelayErrorDetails(error);
    throw statusCode === 400 || statusCode === 403
      ? new Error(relayMessage ?? 'The Elastic Slack app rejected the search.')
      : toUserFacingError(error);
  }

  return {
    ok: true as const,
    query,
    total: page.matches.length,
    response_metadata: page.nextCursor ? { next_cursor: page.nextCursor } : undefined,
    truncated: page.truncated,
    matches: page.matches.map(({ ts, text, permalink, channel, author }) => ({
      ts,
      text,
      permalink,
      channel,
      sender: { userId: author.id, username: author.name, is_bot: author.isBot },
    })),
  };
}

/**
 * Replaces `auth.test`, which needs a token this connector does not have. Reading one binding proves
 * the Relay accepts our identity and the workspace is still installed — the two ways this connector
 * breaks without any local change.
 */
export async function relayTest(
  connection: SlackRelayConnection,
  ctx: ActionContext
): Promise<Record<string, never>> {
  ctx.log.debug('Slack test through relay');
  await fetchBindingsPage(connection, ctx, { limit: 1 });
  return {};
}

const assertNotSupported = (ctx: ActionContext, action: string): void => {
  if (!isRelayAuth(ctx)) {
    return;
  }

  throw new Error(
    `${action} is not available through the Elastic Slack app. Supported actions: ${getRelaySupportedActions().join(
      ', '
    )}.`
  );
};

export const slackRelay = {
  getConnection: getRelayConnection,
  assertNotSupported,
  test: relayTest,
  actions: {
    sendMessage: relaySendMessage,
    updateMessage: relayUpdateMessage,
    listChannels: relayListChannels,
    resolveChannelId: relayResolveChannelId,
    getConversationHistory: relayGetConversationHistory,
    getConversationReplies: relayGetConversationReplies,
    searchMessages: relaySearchMessages,
  },
};
