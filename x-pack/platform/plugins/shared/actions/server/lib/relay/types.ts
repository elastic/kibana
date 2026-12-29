/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentBuilderRunContext } from '../action_execution_source';

interface RelayInstallRequestBase {
  kibana_url: string;
  kibana_version: string;
  license_info: string;
  created_by_user_key?: string;
  /** Agent Builder agent for this deployment's Slack turns; Relay falls back to `elastic-ai-agent` when omitted. */
  agent_id?: string;
}

/**
 * ECH and Serverless with `xpack.actions.relay.uiam.enabled` off. The API key is
 * the only install credential.
 */
export interface RelayApiKeyInstallRequest extends RelayInstallRequestBase {
  kibana_api_key: string;
  uiam_service_account_id?: never;
}

/**
 * Serverless with `xpack.actions.relay.uiam.enabled` on. The service-account id
 * is the only install credential; the raw token is never sent.
 */
export interface RelayServiceAccountInstallRequest extends RelayInstallRequestBase {
  uiam_service_account_id: string;
  kibana_api_key?: never;
}

/**
 * Install body. Exactly one credential is set: `kibana_api_key` (M1) or
 * `uiam_service_account_id` (M2).
 */
export type RelayInstallRequest = RelayApiKeyInstallRequest | RelayServiceAccountInstallRequest;

export interface RelayInstallResponse {
  authorize_url: string;
  claim_id: string;
}

export type RelayClaimResponse =
  | { status: 'pending' }
  | {
      status: 'complete';
      tenant_key: string | undefined;
      /** Slack workspace name. Chosen by the workspace owner, so a display label only. */
      tenant_name?: string;
      /** Slack workspace URL from `auth.test` (https://api.slack.com/methods/auth.test); the field to trust when identifying the workspace. */
      tenant_url?: string;
    };

export interface RelayCallbackResponse {
  status: number;
  headers: Headers;
}

/**
 * A single entry from the caller-owned bindings inventory
 * (`GET /v1/slack/tenants/:tenantKey/bindings`).
 *
 * The endpoint returns only the calling deployment's own SUB bindings — the
 * "connected channels" for this tenant — so entries carry no ownership status
 * or target ref. Each row includes a persisted display snapshot
 * (`display_name`, `visibility`), so the connected-channel list can be served
 * without any additional Slack call.
 */
export interface RelayBinding {
  /** Binding scope type from the Relay: always `"SUB"` for channel-specific bindings. */
  scope_type?: string;
  /** Channel id — present for `SUB`-scope entries. */
  scope_id?: string;
  /** Persisted display-name snapshot; absent for legacy rows without one. */
  display_name?: string;
  /** Persisted visibility snapshot; absent for legacy rows without one. */
  visibility?: 'public' | 'private';
}

/** Options for fetching a single page of the caller-owned bindings inventory. */
export interface RelayListBindingsOptions {
  /** Opaque cursor from a previous page's `nextCursor`; omit for the first page. */
  cursor?: string;
  /** Max entries to return in this page. Defaults to the Relay's max page size. */
  limit?: number;
}

/** A single page of the caller-owned bindings inventory, plus the cursor to the next page. */
export interface RelayBindingsPage {
  bindings: RelayBinding[];
  /** Present when more pages remain; pass back as `cursor` to fetch the next page. */
  nextCursor?: string;
}

export interface RelayAvailableChannel {
  scope_id: string;
  display_name: string;
  requires_join?: true;
}

export interface RelayAvailableChannelsPage {
  channels: RelayAvailableChannel[];
  can_autojoin?: true;
  /** True when the Relay stopped listing early, so some channels are missing. */
  truncated: boolean;
}

/**
 * The Relay resolves `channel` to a bound Slack conversation. Accepts a conversation id (`C…` /
 * `G…` / `D…`) or a connected channel name (`#general`, `general`).
 */
export interface RelayTriggerInput {
  tenantKey: string;
  channel: string;
  message: string;
  /** Slack Block Kit blocks. `message` stays the notification and fallback text. */
  blocks?: Array<Record<string, unknown>>;
  /** Timestamp of the message to reply to, when posting into an existing thread. */
  threadTs?: string;
  /**
   * Timestamp of a message this app posted earlier; the Relay edits it instead of posting.
   * Takes precedence over `threadTs`, which is not sent when this is set.
   */
  messageTs?: string;
}

export interface RelayTriggerResponse {
  /** The posted message's Slack `ts`. */
  ref: string;
  /** Slack conversation id after Relay resolved a name, or the id that was sent. */
  channel: string;
  /** The Relay's key for the thread posted to. Opaque: store and compare it, never build or parse it. */
  externalConversationId?: string;
}

/**
 * A window of a bound public channel (`GET .../channels/:id/messages`). The Relay defaults a
 * channel read to the last two hours and refuses a window longer than seven days.
 */
export interface RelayReadMessagesInput {
  tenantKey: string;
  /** Slack conversation id. The Relay rejects a channel name with a 400. */
  channelId: string;
  /** Slack ts or whole epoch seconds. */
  oldest?: string;
  latest?: string;
  /** 1-200. */
  limit?: number;
}

/** A single thread (`GET .../channels/:id/threads/:ts`); the whole thread unless narrowed. */
export interface RelayReadThreadInput extends RelayReadMessagesInput {
  threadTs: string;
}

export interface RelayReadMessage {
  ts: string;
  threadTs?: string;
  /** On thread parents. */
  replyCount?: number;
  author: { id?: string; name?: string; isBot: boolean };
  text: string;
}

export interface RelayReadResponse {
  channel: { id: string; name: string };
  /** Channel reads come newest first, thread reads oldest first. */
  messages: RelayReadMessage[];
  /** Slack has more in the window, or the Relay clipped the response at its size cap. */
  truncated: boolean;
}

/**
 * A Slack search (`POST .../search`) run with the action token of the @mention that started this
 * run. The Relay keeps the token; it needs the run's execution id to find it.
 */
export interface RelaySearchMessagesInput {
  tenantKey: string;
  /** Plain text plus Slack search modifiers (`in:`, `from:`, `after:`, `before:`). */
  query: string;
  /** 1-20. */
  limit?: number;
  cursor?: string;
}

export interface RelaySearchMatch {
  ts: string;
  channel: { id: string; name?: string };
  author: { id?: string; name?: string; isBot: boolean };
  text: string;
  permalink?: string;
}

export interface RelaySearchResponse {
  matches: RelaySearchMatch[];
  nextCursor?: string;
  /** The Relay clipped the response at its size cap, or Slack serves no page past this one. */
  truncated: boolean;
}

export interface RelayClientContract {
  /**
   * `xpack.actions.relay.uiam.enabled`. When true, install sends a service-account
   * id and every request carries Kibana's system-identity bearer token.
   */
  readonly uiamEnabled: boolean;
  startInstall(body: RelayInstallRequest): Promise<RelayInstallResponse>;
  fetchClaim(claimId: string): Promise<RelayClaimResponse>;
  /** Cancel a pending install claim so a later OAuth completion is refused. 409 if it already completed, expired, or is unknown. */
  cancelInstall(claimId: string): Promise<void>;
  /** Unbind a single workspace binding identified by its tenant key. */
  unbind(tenantKey: string): Promise<void>;
  /**
   * Fetch a single page of the calling deployment's own SUB (channel-scoped) bindings for a
   * given Slack workspace (tenant) — the "connected channels" inventory. Each entry carries
   * its persisted display snapshot (`display_name`, `visibility`). Follow `nextCursor` to
   * read subsequent pages of the cursor-paginated endpoint.
   */
  listBindings(tenantKey: string, options?: RelayListBindingsOptions): Promise<RelayBindingsPage>;
  /** Whether this deployment owns the channel's binding. Only a 404 with reason `not_bound` means no; any other failure throws. */
  isChannelBound(tenantKey: string, channelId: string): Promise<boolean>;
  /** Public channels no deployment has bound: the ones the bot is in, plus with `autojoin` the ones it can join. 429 if Slack throttled the listing. */
  listAvailableChannels(
    tenantKey: string,
    options?: { autojoin?: boolean }
  ): Promise<RelayAvailableChannelsPage>;
  /** Claim an unclaimed channel for this deployment (put-if-absent; 409 if already claimed). With `autojoin`, the bot first joins a public channel it is not in. */
  bind(tenantKey: string, channelId: string, options?: { autojoin?: boolean }): Promise<void>;
  /** Release a channel binding owned by this deployment (404 if none; 403 if owned by another). */
  unbindChannel(tenantKey: string, channelId: string): Promise<void>;
  /** Post to a bound channel. `channel` is an id or a connected name. 403 if not bound; 409 if uninstalled; 429 if Slack throttled the lookup. */
  trigger(input: RelayTriggerInput): Promise<RelayTriggerResponse>;
  /** Read a window of a bound public channel. 403 `not_readable` on any denial; 429 if Slack throttled it. */
  readMessages(input: RelayReadMessagesInput): Promise<RelayReadResponse>;
  /** Read one thread of a bound public channel. Fails like `readMessages`. */
  readThread(input: RelayReadThreadInput): Promise<RelayReadResponse>;
  /**
   * Search the workspace's public channels as the user whose @mention started this run. 403
   * `not_readable` when the run has no execution id (without calling the Relay) or doesn't own the
   * turn; 403 `search_token_expired`, `search_not_granted`, `search_restricted` or
   * `search_unavailable` when Slack refuses the search; 503 `not_ready` before the Relay has
   * recorded the run.
   */
  searchMessages(input: RelaySearchMessagesInput): Promise<RelaySearchResponse>;
  isRelayOrigin(url: string): boolean;
  postCallback(url: string, body: unknown, signal: AbortSignal): Promise<RelayCallbackResponse>;
  /**
   * A client scoped to one run: every request carries its conversation id, and reads and posts
   * carry its execution id.
   */
  withRunContext(runContext: AgentBuilderRunContext): RelayClientContract;
}
