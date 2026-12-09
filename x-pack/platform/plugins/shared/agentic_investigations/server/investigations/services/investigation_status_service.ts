/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import type { ConversationPublicClient } from '@kbn/agent-builder-server';
import type { ProposalsPluginStart } from '@kbn/proposals-plugin/server';
import type { DismissReason } from '@kbn/proposals-common';
import { INVESTIGATION_TEMPLATE_ID } from '../../../common/escalations/constants';
import { WrongTemplateError } from '../../assignments/assignments_service';
import type {
  SetInvestigationStatusRequest,
  SetInvestigationStatusResponse,
  InvestigationClosePreviewResponse,
  ClosePreviewProposal,
} from '../../../common/investigations/status';

/**
 * A pending proposal plus whether declining it has to be justified. Internal: the flag decides
 * what the close asks the user for, which the response carries once for the whole investigation.
 */
type PendingProposal = ClosePreviewProposal & { requiresDiscardReason: boolean };
import {
  INVESTIGATION_SEVERITY_CHANGED_EVENT_TYPE,
  type InvestigationSeverityChangedEventData,
  type SetInvestigationSeverityRequest,
  type SetInvestigationSeverityResponse,
} from '../../../common/investigations/severity_change';
import { isInvestigationSeverity } from '../../../common/investigations/severity';
import {
  DEFAULT_TAG_VOCABULARY,
  computeEffectiveTags,
  normalizeTag,
  normalizeTags,
  type TagVocabulary,
} from '../../../common/investigations/tags';
import {
  INVESTIGATION_TEAM_CHANGED_EVENT_TYPE,
  type InvestigationTeamChangedEventData,
  type SetInvestigationTeamRequest,
  type SetInvestigationTeamResponse,
} from '../../../common/investigations/team_change';
import {
  INVESTIGATION_TAGS_CHANGED_EVENT_TYPE,
  type BulkUpdateInvestigationTagsResponse,
  type InvestigationTagsChangedEventData,
  type RenameInvestigationTagResponse,
  type UpdateInvestigationTagsRequest,
  type UpdateInvestigationTagsResponse,
} from '../../../common/investigations/tags_change';
import { InvalidTagsError, MissingDismissReasonError } from './errors';
import { CloseTargetsChangedError } from './close_targets_changed_error';
import { ProposalDismissFailedError } from './proposal_dismiss_failed_error';

export { MissingDismissReasonError, CloseTargetsChangedError, ProposalDismissFailedError };

/**
 * Determines how to classify a `releaseGate` failure for a single proposal.
 *
 * - `ProposalNotFoundError` → the proposal is gone; skip it.
 * - `ProposalConflictError` → ambiguous: could be "already decided or expired" (skippable) or an
 *   Optimistic Concurrency Control (OCC) / execution race where the proposal is still `pending` (retry-able).
 *   We re-read the proposal to find out.
 * - Anything else → treat as a real failure.
 *
 * We match by `error.name` because cross-plugin class imports are forbidden and the proposals
 * plugin sets `this.name` explicitly on every custom error.
 *
 * @returns
 *   - `'skipped'` — the proposal was already decided, expired, or not found
 *   - `'retry'`   — a conflict but the proposal is still pending; caller should retry once
 *   - `'failed'`  — a non-recoverable failure
 */
async function classifyReleaseGateError(
  err: unknown,
  proposalId: string,
  proposalsService: {
    get: (
      id: string,
      spaceId: string,
      request: KibanaRequest
    ) => Promise<{ decision?: unknown; status: string }>;
  },
  spaceId: string,
  request: KibanaRequest
): Promise<'skipped' | 'retry' | 'failed'> {
  if (!(err instanceof Error)) return 'failed';

  if (err.name === 'ProposalNotFoundError') {
    return 'skipped';
  }

  if (err.name === 'ProposalConflictError') {
    // Re-read the proposal to determine its actual state.
    let proposal: { decision?: unknown; status: string };
    try {
      proposal = await proposalsService.get(proposalId, spaceId, request);
    } catch (readErr) {
      if (readErr instanceof Error && readErr.name === 'ProposalNotFoundError') {
        return 'skipped';
      }
      return 'failed';
    }
    // `expired` is itself a non-`pending` status, so the status check alone already covers it.
    const isSettled = proposal.decision !== undefined || proposal.status !== 'pending';
    return isSettled ? 'skipped' : 'retry';
  }

  return 'failed';
}

/**
 * Checks that no pending proposal is unknown to the caller.
 *
 * Proposals that were in `expectedIds` but are no longer pending are fine — they were
 * decided or expired between preview and confirm, which is the happy path.
 *
 * Throws `CloseTargetsChangedError` when a currently-pending proposal's id was not in
 * `expectedIds`, meaning it was created (or became pending) after the dialog opened.
 *
 * When `expectedIds` is undefined the check is skipped, preserving backwards
 * compatibility with callers that don't send the field.
 */
export const assertNoUnexpectedProposals = (
  pending: Array<{ id: string }>,
  expectedIds: string[] | undefined
): void => {
  if (expectedIds === undefined) return;

  const expectedSet = new Set(expectedIds);
  const unexpected = pending.filter((p) => !expectedSet.has(p.id));
  if (unexpected.length > 0) {
    throw new CloseTargetsChangedError(
      `${unexpected.length} proposal(s) appeared after the dialog opened`
    );
  }
};

export interface InvestigationStatusServiceDeps {
  getConversationClient: (request: KibanaRequest) => Promise<ConversationPublicClient>;
  getProposals: () => ProposalsPluginStart | undefined;
  getSpaceId: (request: KibanaRequest) => string;
  /** The tag vocabulary for the caller. Falls back to the default keys and aliases. */
  getTagVocabulary?: (request: KibanaRequest) => Promise<TagVocabulary>;
  logger: Logger;
}

const asStringList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];

export class InvestigationStatusService {
  private readonly getConversationClient: InvestigationStatusServiceDeps['getConversationClient'];
  private readonly getProposals: InvestigationStatusServiceDeps['getProposals'];
  private readonly getSpaceId: InvestigationStatusServiceDeps['getSpaceId'];
  private readonly getTagVocabulary: NonNullable<
    InvestigationStatusServiceDeps['getTagVocabulary']
  >;
  private readonly logger: Logger;

  constructor({
    getConversationClient,
    getProposals,
    getSpaceId,
    getTagVocabulary,
    logger,
  }: InvestigationStatusServiceDeps) {
    this.getTagVocabulary = getTagVocabulary ?? (async () => DEFAULT_TAG_VOCABULARY);
    this.getConversationClient = getConversationClient;
    this.getProposals = getProposals;
    this.getSpaceId = getSpaceId;
    this.logger = logger;
  }

  /**
   * Returns all pending (undecided, non-superseded, non-expired) proposals for a
   * conversation. Returns [] when the proposals plugin is absent or disabled.
   */
  async listPendingProposals(
    conversationId: string,
    spaceId: string,
    request: KibanaRequest
  ): Promise<PendingProposal[]> {
    const proposals = this.getProposals();
    if (!proposals) return [];

    const proposalsService = proposals.getProposalsService();
    const allProposals: PendingProposal[] = [];
    let from = 0;
    const size = 100;

    // eslint-disable-next-line no-constant-condition
    while (true) {
      const page = await proposalsService.list(
        {
          conversationId,
          status: 'pending',
          excludeSuperseded: true,
          excludeExpired: true,
          size,
          from,
        },
        spaceId,
        request
      );
      allProposals.push(
        ...page.proposals.map((p) => ({
          id: p.id,
          // Mirrors the fallback order in proposal_approval_card.tsx:196
          action_name: p.action?.name ?? p.actionWorkflowId ?? null,
          requiresDiscardReason: !p.skipDiscardReason,
        }))
      );
      if (allProposals.length >= page.total || page.proposals.length < size) break;
      from += size;
    }

    return allProposals;
  }

  /**
   * Counts the approved proposals whose action is still running (`executing`, not superseded).
   * An executing proposal keeps the deadline it was approved under, so the deadline is not
   * applied. Returns 0 when the proposals plugin is absent or disabled.
   */
  async countRunningProposals(
    conversationId: string,
    spaceId: string,
    request: KibanaRequest
  ): Promise<number> {
    const proposals = this.getProposals();
    if (!proposals) return 0;

    const { total } = await proposals.getProposalsService().list(
      {
        conversationId,
        status: 'executing',
        excludeSuperseded: true,
        excludeExpired: false,
        size: 1,
        from: 0,
      },
      spaceId,
      request
    );
    return total;
  }

  /**
   * Convenience wrapper for callers that have a request but not a space ID.
   *
   * Also asserts proposal read privileges so callers don't have to do it themselves.
   * Throws `ProposalForbiddenError` (403) when the principal lacks read access.
   */
  async listPendingProposalsForRequest(
    conversationId: string,
    request: KibanaRequest
  ): Promise<PendingProposal[]> {
    const proposals = this.getProposals();
    if (proposals) {
      // assertCanRead throws ProposalForbiddenError when the principal lacks read access.
      await proposals.getProposalPrivileges().assertCanRead(request);
    }
    const spaceId = this.getSpaceId(request);
    return this.listPendingProposals(conversationId, spaceId, request);
  }

  async getPreview(
    request: KibanaRequest,
    conversationId: string
  ): Promise<InvestigationClosePreviewResponse> {
    const client = await this.getConversationClient(request);
    const conversation = await client.get(conversationId);
    if (conversation.template_id !== INVESTIGATION_TEMPLATE_ID) {
      throw new WrongTemplateError(conversationId, INVESTIGATION_TEMPLATE_ID);
    }

    const pending = await this.listPendingProposalsForRequest(conversationId, request);
    const running = await this.countRunningProposals(
      conversationId,
      this.getSpaceId(request),
      request
    );
    return {
      pending_proposal_count: pending.length,
      pending_proposals: pending.map(({ id, action_name: actionName }) => ({
        id,
        action_name: actionName,
      })),
      requires_discard_reason: pending.some((p) => p.requiresDiscardReason),
      running_proposal_count: running,
    };
  }

  /**
   * Sets the severity a user chose and records the change on the timeline, so the agent continuing
   * the investigation sees it was a human judgement. Setting the current severity again is a no-op.
   */
  async setSeverity(
    request: KibanaRequest,
    conversationId: string,
    { severity }: SetInvestigationSeverityRequest
  ): Promise<SetInvestigationSeverityResponse> {
    const client = await this.getConversationClient(request);
    const conversation = await client.get(conversationId);
    if (conversation.template_id !== INVESTIGATION_TEMPLATE_ID) {
      throw new WrongTemplateError(conversationId, INVESTIGATION_TEMPLATE_ID);
    }

    const current = conversation.metadata?.severity;
    const previousSeverity = isInvestigationSeverity(current) ? current : undefined;
    if (previousSeverity === severity) {
      return { conversation_id: conversationId, severity, previous_severity: previousSeverity };
    }

    await client.patchMetadata(
      conversationId,
      { severity },
      { access: 'converse', refresh: 'wait_for' }
    );

    const data: InvestigationSeverityChangedEventData = {
      severity,
      ...(previousSeverity && { previous_severity: previousSeverity }),
    };
    // Best-effort: the severity is already written, and a missing note must not fail the change.
    try {
      await client.addEvents({
        conversationId,
        events: [{ type: INVESTIGATION_SEVERITY_CHANGED_EVENT_TYPE, data }],
      });
    } catch (error) {
      this.logger.warn(
        `Failed to record the severity change of investigation ${conversationId}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }

    return { conversation_id: conversationId, severity, previous_severity: previousSeverity };
  }

  /**
   * Adds and removes tags a person chose. A removed tag the agent inferred stays removed, and the
   * change is written to the timeline so the agent keeps the decision. Any invalid tag rejects the
   * whole request.
   */
  async updateTags(
    request: KibanaRequest,
    conversationId: string,
    change: UpdateInvestigationTagsRequest
  ): Promise<UpdateInvestigationTagsResponse> {
    const client = await this.getConversationClient(request);
    const vocabulary = await this.getTagVocabulary(request);
    const conversation = await client.get(conversationId);
    if (conversation.template_id !== INVESTIGATION_TEMPLATE_ID) {
      throw new WrongTemplateError(conversationId, INVESTIGATION_TEMPLATE_ID);
    }
    return this.applyTagChange({
      client,
      conversationId,
      metadata: conversation.metadata,
      change,
      vocabulary,
    });
  }

  /** Same change on many investigations. One failing does not stop the others. */
  async bulkUpdateTags(
    request: KibanaRequest,
    ids: string[],
    change: UpdateInvestigationTagsRequest
  ): Promise<BulkUpdateInvestigationTagsResponse> {
    const client = await this.getConversationClient(request);
    const vocabulary = await this.getTagVocabulary(request);
    // Reject bad tags once, before touching anything.
    const checked = this.normalizeChange(change, vocabulary);
    const results: BulkUpdateInvestigationTagsResponse['results'] = [];
    for (const id of new Set(ids)) {
      try {
        const conversation = await client.get(id);
        if (conversation.template_id !== INVESTIGATION_TEMPLATE_ID) {
          throw new WrongTemplateError(id, INVESTIGATION_TEMPLATE_ID);
        }
        const { tags } = await this.applyTagChange({
          client,
          conversationId: id,
          metadata: conversation.metadata,
          change: checked,
          vocabulary,
        });
        results.push({ id, ok: true, tags });
      } catch (error) {
        results.push({
          id,
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    return { results };
  }

  /**
   * Replaces one tag with another on the given investigations, in every tag list, for fixing a
   * misspelled or retired tag. The caller finds the ids.
   */
  async renameTag(
    request: KibanaRequest,
    ids: string[],
    from: string,
    to: string
  ): Promise<RenameInvestigationTagResponse> {
    const client = await this.getConversationClient(request);
    const vocabulary = await this.getTagVocabulary(request);
    const normalizedFrom = normalizeTag(from, vocabulary);
    const normalizedTo = normalizeTag(to, vocabulary);
    const errors = [
      ...('error' in normalizedFrom ? [{ input: from, error: normalizedFrom.error }] : []),
      ...('error' in normalizedTo ? [{ input: to, error: normalizedTo.error }] : []),
    ];
    if ('error' in normalizedFrom || 'error' in normalizedTo || errors.length > 0) {
      throw new InvalidTagsError(errors);
    }
    const [source, target] = [normalizedFrom.tag, normalizedTo.tag];
    const swap = (tags: string[] | undefined) =>
      (tags ?? []).map((tag) => (tag === source ? target : tag));

    let updated = 0;
    let failed = 0;
    for (const id of new Set(ids)) {
      try {
        const conversation = await client.get(id);
        const metadata = conversation.metadata ?? {};
        const agentTags = swap(asStringList(metadata.agent_tags));
        const userTags = swap(asStringList(metadata.user_tags));
        const removedTags = swap(asStringList(metadata.removed_tags));
        const suggestedTags = swap(asStringList(metadata.suggested_tags));
        const evidence = asStringList(metadata.tag_evidence).map((line) =>
          line.startsWith(`${source} <- `) ? `${target}${line.slice(source.length)}` : line
        );
        await client.patchMetadata(
          id,
          {
            agent_tags: [...new Set(agentTags)],
            user_tags: [...new Set(userTags)],
            removed_tags: [...new Set(removedTags)],
            suggested_tags: [...new Set(suggestedTags)],
            tag_evidence: evidence,
            tags: computeEffectiveTags({ agentTags, userTags, removedTags }),
          },
          { access: 'converse', refresh: 'wait_for' }
        );
        updated += 1;
      } catch (error) {
        failed += 1;
        this.logger.warn(
          `Failed to rename tag ${source} on investigation ${id}: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
      }
    }
    return { from: source, to: target, updated, failed };
  }

  /**
   * Sets or clears the team a person chose. It is confirmed for this investigation, and automation
   * never changes it afterwards. The change goes on the timeline so the agent keeps the decision.
   */
  async setTeam(
    request: KibanaRequest,
    conversationId: string,
    { team, automatic, teams, removed_teams: removedTeams }: SetInvestigationTeamRequest
  ): Promise<SetInvestigationTeamResponse> {
    const client = await this.getConversationClient(request);
    const conversation = await client.get(conversationId);
    if (conversation.template_id !== INVESTIGATION_TEMPLATE_ID) {
      throw new WrongTemplateError(conversationId, INVESTIGATION_TEMPLATE_ID);
    }
    const previous =
      typeof conversation.metadata?.team === 'string' ? conversation.metadata.team : undefined;
    const allTeams = teams ? [...new Set(teams)] : undefined;
    const next = allTeams ? allTeams[0] : (team ?? undefined);

    if (automatic) {
      // Forget the person's choice; the ownership records decide again on the next application.
      await client.patchMetadata(
        conversationId,
        {
          team: '',
          team_status: 'confirmed',
          team_source: '',
          team_set_by_person: false,
          handover_team: '',
          handover_service: '',
          routing: '',
        },
        { access: 'converse', refresh: 'wait_for' }
      );
      return { conversation_id: conversationId, ...(previous && { previous_team: previous }) };
    }

    await client.patchMetadata(
      conversationId,
      {
        // An empty team clears it; the flag keeps automation from putting one back.
        team: next ?? '',
        team_status: 'confirmed',
        team_source: 'person',
        team_set_by_person: true,
        handover_team: '',
        handover_service: '',
        // Chosen by a person; with no team left, nobody has it.
        routing: next ? 'person' : '',
        ...(allTeams && {
          teams: allTeams,
          // An added team is no longer a suggestion.
          team_suggestions: asTextList(conversation.metadata?.team_suggestions).filter(
            (slug) => !allTeams.includes(slug)
          ),
        }),
        ...(removedTeams && { removed_teams: [...new Set(removedTeams)] }),
      },
      { access: 'converse', refresh: 'wait_for' }
    );
    if (previous !== next) {
      const data: InvestigationTeamChangedEventData = {
        ...(next && { team: next }),
        ...(previous && { previous_team: previous }),
      };
      try {
        await client.addEvents({
          conversationId,
          events: [{ type: INVESTIGATION_TEAM_CHANGED_EVENT_TYPE, data }],
        });
      } catch (error) {
        this.logger.warn(
          `Failed to record the team change of investigation ${conversationId}: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
      }
    }
    return {
      conversation_id: conversationId,
      ...(next && { team: next }),
      ...(previous && { previous_team: previous }),
    };
  }

  private normalizeChange(
    { add, remove }: UpdateInvestigationTagsRequest,
    vocabulary: TagVocabulary
  ): UpdateInvestigationTagsRequest {
    const added = normalizeTags(add, vocabulary);
    const removed = normalizeTags(remove, vocabulary);
    const errors = [...added.errors, ...removed.errors];
    if (errors.length > 0) {
      throw new InvalidTagsError(errors);
    }
    return { add: added.tags, remove: removed.tags };
  }

  private async applyTagChange({
    client,
    conversationId,
    metadata,
    change,
    vocabulary,
  }: {
    client: ConversationPublicClient;
    conversationId: string;
    metadata: Record<string, unknown> | undefined;
    change: UpdateInvestigationTagsRequest;
    vocabulary: TagVocabulary;
  }): Promise<UpdateInvestigationTagsResponse> {
    const { add = [], remove = [] } = this.normalizeChange(change, vocabulary);
    const agentTags = asStringList(metadata?.agent_tags);
    const previousUserTags = asStringList(metadata?.user_tags);
    const previousRemovedTags = asStringList(metadata?.removed_tags);
    const previousSuggested = asStringList(metadata?.suggested_tags);

    const userTags = [...new Set([...previousUserTags, ...add])].filter(
      (tag) => !remove.includes(tag)
    );
    // Removing a tag the agent inferred or suggested keeps it out even if the agent finds it again.
    const removedTags = [
      ...new Set([
        ...previousRemovedTags,
        ...remove.filter((tag) => agentTags.includes(tag) || previousSuggested.includes(tag)),
      ]),
    ].filter((tag) => !add.includes(tag));
    // Confirming a suggestion (adding it) or dismissing it (removing it) settles it.
    const suggestedTags = previousSuggested.filter(
      (tag) => !add.includes(tag) && !remove.includes(tag)
    );
    const tags = computeEffectiveTags({ agentTags, userTags, removedTags });
    const evidence = asStringList(metadata?.tag_evidence).filter((line) => {
      const tag = line.split(' <- ')[0];
      return tags.includes(tag) || suggestedTags.includes(tag);
    });

    const previousTags = asStringList(metadata?.tags);
    const added = tags.filter((tag) => !previousTags.includes(tag));
    const removed = previousTags.filter((tag) => !tags.includes(tag));
    const suggestionsChanged = suggestedTags.length !== previousSuggested.length;
    const result = {
      conversation_id: conversationId,
      tags,
      user_tags: userTags,
      removed_tags: removedTags,
    };
    if (added.length === 0 && removed.length === 0 && !suggestionsChanged) {
      return result;
    }

    await client.patchMetadata(
      conversationId,
      {
        tags,
        user_tags: userTags,
        removed_tags: removedTags,
        suggested_tags: suggestedTags,
        tag_evidence: evidence,
      },
      { access: 'converse', refresh: 'wait_for' }
    );
    if (added.length > 0 || removed.length > 0) {
      const data: InvestigationTagsChangedEventData = { added, removed };
      // Best-effort, like the severity note: the tags are already written.
      try {
        await client.addEvents({
          conversationId,
          events: [{ type: INVESTIGATION_TAGS_CHANGED_EVENT_TYPE, data }],
        });
      } catch (error) {
        this.logger.warn(
          `Failed to record the tag change of investigation ${conversationId}: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
      }
    }
    return result;
  }

  async setStatus(
    request: KibanaRequest,
    conversationId: string,
    body: SetInvestigationStatusRequest
  ): Promise<SetInvestigationStatusResponse> {
    const client = await this.getConversationClient(request);
    const conversation = await client.get(conversationId);
    if (conversation.template_id !== INVESTIGATION_TEMPLATE_ID) {
      throw new WrongTemplateError(conversationId, INVESTIGATION_TEMPLATE_ID);
    }

    const dismissedProposalIds: string[] = [];
    const failedProposalIds: string[] = [];

    if (body.status === 'closed') {
      const pending = await this.listPendingProposalsForRequest(conversationId, request);
      const spaceId = this.getSpaceId(request);

      // Reject the close when proposals appeared after the dialog was shown, before
      // attempting any destructive operation. This also prevents the
      // "missing dismiss reason" race: a new proposal always has an unexpected id.
      assertNoUnexpectedProposals(pending, body.expected_proposal_ids);

      if (pending.length > 0) {
        // Only proposals that stand for an action the agent would have taken need a justification;
        // a close that drops to-dos alone records `no_reason` without prompting the user.
        const requiresDismissReason = pending.some((p) => p.requiresDiscardReason);
        if (requiresDismissReason && !body.dismiss_reason) {
          throw new MissingDismissReasonError();
        }
        const dismissReason: DismissReason = body.dismiss_reason ?? 'no_reason';

        const proposals = this.getProposals();
        if (proposals) {
          // assertCanManage throws a Kibana forbidden error (403) if not allowed.
          await proposals.getProposalPrivileges().assertCanManage(request);

          const proposalsService = proposals.getProposalsService();
          const releaseParams = {
            approved: false as const,
            dismissReason,
            rationale: body.rationale,
            spaceId,
            request,
          };

          const dismissOutcomes = await Promise.all(
            pending.map(async (p) => {
              try {
                await proposalsService.releaseGate(p.id, releaseParams);
                return { id: p.id, outcome: 'dismissed' as const };
              } catch (firstErr) {
                const classification = await classifyReleaseGateError(
                  firstErr,
                  p.id,
                  proposalsService,
                  spaceId,
                  request
                );
                if (classification === 'skipped') {
                  return { id: p.id, outcome: 'skipped' as const };
                }
                if (classification === 'retry') {
                  // Proposal is still pending — retry once.
                  try {
                    await proposalsService.releaseGate(p.id, releaseParams);
                    return { id: p.id, outcome: 'dismissed' as const };
                  } catch {
                    return { id: p.id, outcome: 'failed' as const };
                  }
                }
                return { id: p.id, outcome: 'failed' as const };
              }
            })
          );

          for (const { id: proposalId, outcome } of dismissOutcomes) {
            if (outcome === 'dismissed') {
              dismissedProposalIds.push(proposalId);
            } else if (outcome === 'skipped') {
              this.logger.debug(`Proposal ${proposalId} was already decided or expired, skipping`);
            } else {
              this.logger.error(`Failed to dismiss proposal ${proposalId}`);
              failedProposalIds.push(proposalId);
            }
          }

          // Do not mark the investigation closed when proposals could not be dismissed.
          // The caller can retry: proposals that were dismissed are no longer pending,
          // so the next attempt only needs to handle the remaining ones.
          if (failedProposalIds.length > 0) {
            throw new ProposalDismissFailedError(failedProposalIds);
          }
        }
      }
    }

    const { conversation: updated } = await client.patchMetadata(
      conversationId,
      { status: body.status },
      { access: 'converse', refresh: 'wait_for' }
    );

    return {
      conversation_id: updated.id,
      status: body.status,
      dismissed_proposal_ids: dismissedProposalIds,
      failed_proposal_ids: failedProposalIds,
    };
  }
}

const asTextList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
