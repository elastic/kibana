/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { BoundInferenceClient } from '@kbn/inference-common';
import type { InvestigationToolCall } from '../decision_trees/accessed_trees';
import type { NightshiftTelemetryClient } from '../telemetry';
import type { ActionsClient } from '../tools/sandbox_bash/agent_connectors';
import { ELASTICSEARCH_CONNECTOR_TYPE_ID, getProviderAdaptersForSource } from './adapters';
import { extractIdentityProposal, type ConnectorMetadata } from './extract';
import type { AlertOutcomeTrackingStore } from './tracking_store';
import {
  INITIAL_CHECK_DELAY_MS,
  LOCAL_CONNECTOR_ID,
  type IdentityProposal,
  type ResolveResult,
  type TrackingRecord,
} from './types';
import type { TrackSkipReason } from '../../common/workflows/steps/track_alert_outcome';

const MAX_CONNECTORS = 50;
const LOCAL_SUBJECT_TYPES = new Set(['alert', 'significant_event']);

export interface TrackOutcome {
  state?: 'tracking' | 'untrackable';
  reason?: string;
  source?: string;
  skip_reason?: TrackSkipReason;
}

/** The parts of an investigation subject the tracker reads. */
export interface TrackedSubject {
  subjectType: string;
  slack?: { thread_ts?: string; permalink?: string };
}

/** Conversation-level facts for the round being tracked. */
export interface ConversationRoundContext {
  isFollowUp: boolean;
  roundStartedAt?: string;
  automationId?: string;
  fallbackPrompt?: string;
  fallbackToolCalls?: InvestigationToolCall[];
}

export interface TrackInvestigationDeps {
  trackingStore: AlertOutcomeTrackingStore;
  isEnabled: () => boolean;
  listSubjects: (investigationId: string) => Promise<TrackedSubject[]>;
  getConversationContext: (
    investigationId: string,
    roundId: string
  ) => Promise<ConversationRoundContext>;
  getAllowedConnectorIds: () => Promise<string[]>;
  actionsClient: Pick<ActionsClient, 'get' | 'getAll' | 'execute'>;
  getInferenceClient: () => Promise<BoundInferenceClient | undefined>;
  telemetry?: NightshiftTelemetryClient;
  logger: Logger;
  now?: () => Date;
}

export interface TrackInvestigationParams {
  spaceId: string;
  investigationId: string;
  roundId: string;
  prompt?: string;
  toolCalls?: InvestigationToolCall[];
  executionStartedAt: string;
  abortSignal?: AbortSignal;
}

/** Slack message timestamps are epoch seconds with a sequence suffix, like "1732481234.000200". */
export const slackTsToIso = (ts: string | undefined): string | undefined => {
  const seconds = ts ? Number.parseFloat(ts) : NaN;
  return Number.isFinite(seconds) && seconds > 0
    ? new Date(seconds * 1000).toISOString()
    : undefined;
};

/** Extracts only `host` (hostname and non-default port) so userinfo/path tokens never reach the model. */
export const connectorHost = (rawUrl: unknown): string | undefined => {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return undefined;
  try {
    return new URL(rawUrl).host || undefined;
  } catch {
    return undefined;
  }
};

const toConnectorMetadata = (
  connectors: Awaited<ReturnType<ActionsClient['getAll']>>,
  allowedIds: ReadonlySet<string>
): ConnectorMetadata[] => {
  const allowed = connectors.filter(({ id }) => allowedIds.has(id));
  // Put Elasticsearch connectors first so large connector lists never truncate alert-readable clusters.
  const prioritized = [
    ...allowed.filter(({ actionTypeId }) => actionTypeId === ELASTICSEARCH_CONNECTOR_TYPE_ID),
    ...allowed.filter(({ actionTypeId }) => actionTypeId !== ELASTICSEARCH_CONNECTOR_TYPE_ID),
  ];
  return prioritized.slice(0, MAX_CONNECTORS).map(({ id, name, actionTypeId, config }) => {
    const host =
      actionTypeId === ELASTICSEARCH_CONNECTOR_TYPE_ID ? connectorHost(config?.url) : undefined;
    return { id, name, type: actionTypeId, ...(host ? { host } : {}) };
  });
};

const resolveProposal = async (
  proposal: IdentityProposal,
  postReceivedAt: string,
  actionsClient: TrackInvestigationDeps['actionsClient'],
  allowedConnectorIds: ReadonlySet<string>
): Promise<ResolveResult> => {
  if (proposal.source === 'unknown') return { untrackable: 'insufficient_identity' };
  const adapters = getProviderAdaptersForSource(proposal.source);
  if (adapters.length === 0) return { untrackable: 'unsupported_source' };
  if (
    proposal.connector_id &&
    proposal.connector_id !== LOCAL_CONNECTOR_ID &&
    !allowedConnectorIds.has(proposal.connector_id)
  ) {
    return {
      untrackable: 'no_readable_connector',
      detail: 'proposed connector is not assigned to the investigation agent',
    };
  }

  let lastResult: ResolveResult = { untrackable: 'unsupported_source' };
  for (const adapter of adapters) {
    const result = await adapter.resolve(proposal, { postReceivedAt }, { actionsClient });
    if ('ref' in result) return result;
    lastResult = result;
  }
  return lastResult;
};

const computeInitialNextCheckAt = (createdAt: Date, postReceivedAt: string): string => {
  const postMs = Date.parse(postReceivedAt);
  if (Number.isNaN(postMs)) {
    return new Date(createdAt.getTime() + INITIAL_CHECK_DELAY_MS).toISOString();
  }
  return new Date(Math.max(createdAt.getTime(), postMs + INITIAL_CHECK_DELAY_MS)).toISOString();
};

/**
 * Extracts and verifies the identity of the alert an investigation's first round was about, and
 * writes its tracking record: `tracking` when an adapter resolved one exact alert instance, or
 * `untrackable` with the reason. Transient verification errors leave no terminal record so tracking
 * is not permanently disabled. Runs once per investigation; it never throws.
 */
export const trackInvestigationAlertOutcome = async (
  deps: TrackInvestigationDeps,
  params: TrackInvestigationParams
): Promise<TrackOutcome> => {
  const { trackingStore, telemetry, logger } = deps;
  const { spaceId, investigationId, roundId } = params;
  const now = deps.now ?? (() => new Date());
  if (!deps.isEnabled()) return { skip_reason: 'disabled' };
  try {
    if (await trackingStore.get(spaceId, investigationId)) {
      return { skip_reason: 'already_tracked' };
    }

    const subjects = await deps.listSubjects(investigationId);
    // Alerts and significant events on this cluster have their own Elastic recovery lifecycle.
    if (subjects.some(({ subjectType }) => LOCAL_SUBJECT_TYPES.has(subjectType))) {
      return { skip_reason: 'local_alert_subject' };
    }

    const conversationContext = await deps.getConversationContext(investigationId, roundId);
    if (conversationContext.isFollowUp) return { skip_reason: 'follow_up' };

    const postText = params.prompt?.trim() ? params.prompt : conversationContext.fallbackPrompt;
    if (!postText?.trim()) return { skip_reason: 'no_round' };
    const toolCalls = params.toolCalls ?? conversationContext.fallbackToolCalls ?? [];
    const { automationId } = conversationContext;

    const inferenceClient = await deps.getInferenceClient();
    if (!inferenceClient) return { skip_reason: 'model_unavailable' };

    const slack = subjects.find(({ subjectType }) => subjectType === 'slack_thread')?.slack;
    const postReceivedAt =
      slackTsToIso(slack?.thread_ts) ??
      conversationContext.roundStartedAt ??
      params.executionStartedAt;
    const subjectType = slack ? 'slack_thread' : subjects[0]?.subjectType;

    const [allowedIdsList, allConnectors] = await Promise.all([
      deps.getAllowedConnectorIds(),
      deps.actionsClient.getAll(),
    ]);
    const allowedConnectorIds = new Set(allowedIdsList);

    let proposal: IdentityProposal;
    try {
      proposal = await extractIdentityProposal({
        inferenceClient,
        abortSignal: params.abortSignal,
        input: {
          postText,
          postPermalink: slack?.permalink,
          postReceivedAt,
          connectors: toConnectorMetadata(allConnectors, allowedConnectorIds),
          toolCalls,
        },
      });
    } catch (error) {
      telemetry?.reportAlertOutcome({
        transition: 'extract_failed',
        ...(automationId ? { automation_id: automationId } : {}),
      });
      throw error;
    }

    const resolved = await resolveProposal(
      proposal,
      postReceivedAt,
      deps.actionsClient,
      allowedConnectorIds
    );
    if ('transient_error' in resolved) {
      telemetry?.reportAlertOutcome({
        transition: 'resolve_failed',
        source: proposal.source,
        ...(automationId ? { automation_id: automationId } : {}),
      });
      logger.warn(
        `Transient failure verifying alert outcome of investigation "${investigationId}": ${resolved.transient_error}`
      );
      return { skip_reason: 'failed' };
    }

    const createdDate = now();
    const createdAt = createdDate.toISOString();
    const base: TrackingRecord = {
      investigation_id: investigationId,
      space_id: spaceId,
      ...(automationId ? { automation_id: automationId } : {}),
      ...(subjectType ? { subject_type: subjectType } : {}),
      post_received_at: postReceivedAt,
      created_at: createdAt,
      updated_at: createdAt,
      state: 'untrackable',
      source: proposal.source,
      ...(proposal.connector_id ? { connector_id: proposal.connector_id } : {}),
      proposal,
      consecutive_failures: 0,
    };
    const record: TrackingRecord =
      'ref' in resolved
        ? {
            ...base,
            state: 'tracking',
            adapter: resolved.ref.adapter,
            ref: resolved.ref,
            check_count: 0,
            next_check_at: computeInitialNextCheckAt(createdDate, postReceivedAt),
          }
        : {
            ...base,
            untrackable_reason: resolved.untrackable,
            ...(resolved.detail ? { untrackable_detail: resolved.detail } : {}),
          };
    if (!(await trackingStore.create(record))) return { skip_reason: 'already_tracked' };

    const reason = 'untrackable' in resolved ? resolved.untrackable : undefined;
    telemetry?.reportAlertOutcome({
      transition: record.state === 'tracking' ? 'tracked' : 'untrackable',
      source: proposal.source,
      ...(reason ? { reason } : {}),
      ...(automationId ? { automation_id: automationId } : {}),
    });
    logger.info(
      `Alert outcome of investigation "${investigationId}": ${record.state}${
        reason ? ` (${reason})` : ''
      }, source=${proposal.source}${
        record.ref
          ? `, adapter=${record.ref.adapter}${
              record.ref.connector_id ? ` via ${record.ref.connector_id}` : ''
            }`
          : ''
      }`
    );
    return {
      state: record.state as 'tracking' | 'untrackable',
      source: proposal.source,
      ...(reason ? { reason } : {}),
    };
  } catch (error) {
    logger.warn(
      `Could not track the alert outcome of investigation "${investigationId}": ${
        error instanceof Error ? error.message : String(error)
      }`
    );
    return { skip_reason: 'failed' };
  }
};
