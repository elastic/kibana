/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import { escapeQuotes } from '@kbn/es-query';
import {
  ConversationAccessControlMode,
  ConversationAccessControlRole,
  createConversationNotFoundError,
  isUserProfileId,
} from '@kbn/agent-builder-common';
import type {
  AttachmentPublicClient,
  ConversationPublicClient,
  ConversationTemplatesStart,
} from '@kbn/agent-builder-server';
import type { ConversationSearchSort } from '@kbn/agent-builder-common';
import pMap from 'p-map';
import type { AssignmentsService } from '../../assignments/assignments_service';
import { toStringArray } from '../../assignments/assignments_service';
import type { EscalationLinkActor } from '../../../common/escalations/can_link_escalation';
import { canLinkEscalation } from '../../../common/escalations/can_link_escalation';
import type {
  CreateEscalationRequest,
  EscalationConversation,
  LinkEscalationRequest,
  LinkedInvestigationSummary,
  ListEscalationsQuery,
  ListEscalationsResponse,
  ListLinkedInvestigationsResponse,
  SyncEscalationResponse,
} from '../../../common/escalations/escalation';
import type {
  EscalationClosePreviewResponse,
  SetEscalationStatusRequest,
  SetEscalationStatusResponse,
} from '../../../common/investigations/status';
import type { ImpactReadClient } from '../../impact/services/impact_client';
import type { InvestigationStatusService } from '../../investigations/services/investigation_status_service';
import { assertNoUnexpectedProposals } from '../../investigations/services/investigation_status_service';
import type { InvestigationsPrivilegesChecker } from '../../investigations/services/check_investigations_privileges';
import { InvestigationsForbiddenError } from '../../investigations/services/investigations_forbidden_error';
import { CloseTargetsChangedError } from '../../investigations/services/close_targets_changed_error';
import { EscalationCloseIncompleteError } from './escalation_close_incomplete_error';
import { LinkedInvestigationUnavailableError } from './linked_investigation_unavailable_error';
import {
  ESCALATION_ASSIGNEES_FIELD,
  ESCALATION_LINKED_INVESTIGATIONS_FIELD,
  ESCALATION_STATUS_FIELD,
  ESCALATION_TEMPLATE_ID,
  INVESTIGATION_TEMPLATE_ID,
  MAX_ESCALATION_LINKED_INVESTIGATIONS,
  MAX_ESCALATIONS_PAGE_SIZE,
} from '../../../common/escalations/constants';
import { MAX_ESCALATIONS_SCAN } from '../constants';
import {
  EscalationLinkForbiddenError,
  InvalidLinkedInvestigationError,
  NotAnEscalationError,
  TooManyLinkedInvestigationsError,
} from './errors';
import {
  ESCALATION_ATTACHMENTS_SYNCED_EVENT_TYPE,
  ESCALATION_CREATED_FROM_INVESTIGATION_EVENT_TYPE,
  ESCALATION_INVESTIGATION_LINKED_EVENT_TYPE,
  type EscalationAttachmentsSyncedEventData,
  type EscalationInvestigationEventData,
} from '../../../common/escalations/conversation_events';
import { filterMetadataToTemplateFields } from './filter_template_metadata';
import {
  copyInvestigationAttachments,
  isCopyableAttachment,
  toCopiedAttachmentId,
} from './copy_investigation_attachments';

/** Agent Builder rejects `addEvents` calls with more events than this. */
const MAX_EVENTS_PER_REQUEST = 10;

/** Each assignment waits for a refresh, and a link can carry up to 100 investigations. */
const MAX_CONCURRENT_ASSIGNMENTS = 10;

const toEventData = ({
  id,
  title,
  agent_id: agentId,
}: {
  id: string;
  title: string;
  agent_id?: string;
}): EscalationInvestigationEventData => ({
  investigation_id: id,
  title,
  ...(agentId ? { agent_id: agentId } : {}),
});

/**
 * Builds the Elasticsearch filter clause for the list endpoint.
 *
 * "open" is expressed as *not closed* rather than `metadata.status: "open"` so
 * escalations created before the template default was applied (and therefore
 * missing a status value) still appear in the open bucket.
 *
 * Uses `metadata.status` (the template field), not the bare `status` field
 * (which tracks round execution state).
 *
 * When `linked_investigation_id` is provided, only escalations that include
 * that id in their `metadata.linked_investigations` array are returned.
 * `metadata` is a flattened field, so a KQL keyword term match against
 * `metadata.linked_investigations` tests array membership.
 */
const buildEscalationsFilter = (
  query: Pick<ListEscalationsQuery, 'status' | 'linked_investigation_id' | 'search'>
): string => {
  const base = `template_id: "${ESCALATION_TEMPLATE_ID}"`;

  let filter: string;
  if (query.status === 'all') {
    filter = base;
  } else if (query.status === 'closed') {
    filter = `${base} and metadata.status: "closed"`;
  } else {
    // 'open' — fall through. "not closed" instead of "open" for the reason above.
    filter = `${base} and not (metadata.status: "closed")`;
  }

  if (query.linked_investigation_id) {
    filter = `${filter} and metadata.${ESCALATION_LINKED_INVESTIGATIONS_FIELD}: "${escapeQuotes(
      query.linked_investigation_id
    )}"`;
  }

  return filter;
};

const ESCALATIONS_LIST_SORT: ConversationSearchSort = { field: 'updated_at', order: 'desc' };

export interface EscalationsServiceDeps {
  logger: Logger;
  getConversationClient: (request: KibanaRequest) => Promise<ConversationPublicClient>;
  getAttachmentsClient: (request: KibanaRequest) => Promise<AttachmentPublicClient>;
  conversationTemplates: ConversationTemplatesStart;
  getInvestigationStatusService: () => InvestigationStatusService;
  getImpactClient: (request: KibanaRequest) => ImpactReadClient;
  /**
   * Pending proposals per conversation id, absent ids having none. Undefined when proposals are
   * unavailable or the caller may not read them.
   */
  countPendingProposals: (
    request: KibanaRequest,
    conversationIds: string[]
  ) => Promise<Map<string, number> | undefined>;
  /** Conversation principal of the caller, matching `user.id` and ACL entry ids. */
  getLinkActor: (request: KibanaRequest) => EscalationLinkActor | Promise<EscalationLinkActor>;
  getAssignmentsService: () => AssignmentsService;
  /** Gates assigning the caller to the investigations an escalation is created from or linked to. */
  investigationsPrivileges: Pick<InvestigationsPrivilegesChecker, 'assertCanManage'>;
}

export class EscalationsService {
  private readonly logger: Logger;
  private readonly getImpactClient: (request: KibanaRequest) => ImpactReadClient;
  private readonly getConversationClient: (
    request: KibanaRequest
  ) => Promise<ConversationPublicClient>;
  private readonly getAttachmentsClient: (
    request: KibanaRequest
  ) => Promise<AttachmentPublicClient>;
  private readonly conversationTemplates: ConversationTemplatesStart;
  private readonly getInvestigationStatusService: () => InvestigationStatusService;
  private readonly countPendingProposals: EscalationsServiceDeps['countPendingProposals'];
  private readonly getLinkActor: EscalationsServiceDeps['getLinkActor'];
  private readonly getAssignmentsService: () => AssignmentsService;
  private readonly investigationsPrivileges: EscalationsServiceDeps['investigationsPrivileges'];

  constructor({
    logger,
    getConversationClient,
    getAttachmentsClient,
    conversationTemplates,
    getInvestigationStatusService,
    getImpactClient,
    countPendingProposals,
    getLinkActor,
    getAssignmentsService,
    investigationsPrivileges,
  }: EscalationsServiceDeps) {
    this.logger = logger;
    this.getImpactClient = getImpactClient;
    this.getConversationClient = getConversationClient;
    this.getAttachmentsClient = getAttachmentsClient;
    this.conversationTemplates = conversationTemplates;
    this.getInvestigationStatusService = getInvestigationStatusService;
    this.countPendingProposals = countPendingProposals;
    this.getLinkActor = getLinkActor;
    this.getAssignmentsService = getAssignmentsService;
    this.investigationsPrivileges = investigationsPrivileges;
  }

  async create(
    request: KibanaRequest,
    body: CreateEscalationRequest
  ): Promise<EscalationConversation> {
    const client = await this.getConversationClient(request);

    const investigation = await client.get(body.linked_investigation_id);
    if (investigation.template_id !== INVESTIGATION_TEMPLATE_ID) {
      throw new InvalidLinkedInvestigationError(body.linked_investigation_id);
    }

    const escalationTemplate = await this.conversationTemplates.get(ESCALATION_TEMPLATE_ID);
    if (!escalationTemplate) {
      throw new Error(
        `Escalation template "${ESCALATION_TEMPLATE_ID}" not found — check that agent_builder_platform is enabled`
      );
    }

    // Copy investigation metadata to the escalation, filtered to the keys the escalation template
    // declares. Excludes linked_investigations (set below), status (let the template default
    // apply), and close_reason (it describes why the *escalation* was closed, not the
    // investigation — inheriting it would yield an open escalation with a stale close reason).
    const filteredMetadata = filterMetadataToTemplateFields({
      metadata: investigation.metadata as
        | Record<string, string | number | boolean | string[]>
        | undefined,
      declaredFields: Object.keys(escalationTemplate.fields),
      exclude: [ESCALATION_LINKED_INVESTIGATIONS_FIELD, 'status', 'close_reason'],
    });

    // Dedupe
    const assignees = [...new Set(body.assignees)];

    const metadata = {
      ...filteredMetadata,
      [ESCALATION_LINKED_INVESTIGATIONS_FIELD]: [body.linked_investigation_id],
      [ESCALATION_ASSIGNEES_FIELD]: assignees,
    };

    const accessControl =
      body.visibility === 'public'
        ? { access_mode: ConversationAccessControlMode.Public }
        : {
            access_mode: ConversationAccessControlMode.Private,
            entries: assignees.map((id) => ({
              type: 'user' as const,
              id,
              role: ConversationAccessControlRole.Member,
            })),
          };

    this.logger.debug(
      `Creating escalation from investigation ${body.linked_investigation_id} with visibility ${body.visibility}`
    );

    const escalation = await client.create({
      // Omit agentId so it defaults to the shared default agent, which all users can access.
      // Inheriting the investigation's agent_id would hide the escalation from collaborators
      // who lack access to that agent.
      title: body.title ?? investigation.title,
      templateId: ESCALATION_TEMPLATE_ID,
      metadata,
      accessControl,
    });

    await this.addTimelineEvents(client, escalation.id, [
      {
        type: ESCALATION_CREATED_FROM_INVESTIGATION_EVENT_TYPE,
        data: toEventData(investigation),
      },
    ]);

    await this.assignToInvestigations(request, escalation.user?.id, [investigation.id], {
      onlyIfUnassigned: false,
    });

    return escalation;
  }

  async link(
    request: KibanaRequest,
    escalationId: string,
    body: LinkEscalationRequest
  ): Promise<EscalationConversation> {
    const client = await this.getConversationClient(request);

    const current = await client.get(escalationId);
    if (current.template_id !== ESCALATION_TEMPLATE_ID) {
      throw new NotAnEscalationError(escalationId);
    }

    // Converse access also covers every authenticated user on a public escalation.
    // Attaching copies the investigation onto that escalation, so require ownership
    // or a listed participant before the metadata write.
    const actor = await this.getLinkActor(request);
    if (!canLinkEscalation(current, actor)) {
      throw new EscalationLinkForbiddenError(escalationId);
    }

    const toAdd = body.linked_investigations;
    // bulkGet omits inaccessible / non-existent ids silently, so we detect them
    // via absence in the result map.
    const resolved = await client.bulkGet(toAdd);
    for (const id of toAdd) {
      const conv = resolved.get(id);
      if (!conv) {
        throw createConversationNotFoundError({ conversationId: id });
      }
      if (conv.template_id !== INVESTIGATION_TEMPLATE_ID) {
        throw new InvalidLinkedInvestigationError(id);
      }
    }

    const prev = (current.metadata?.[ESCALATION_LINKED_INVESTIGATIONS_FIELD] ?? []) as string[];
    // Use a Set so duplicates within the incoming payload and against prev are both removed.
    const union = [...new Set([...prev, ...toAdd])];

    if (union.length > MAX_ESCALATION_LINKED_INVESTIGATIONS) {
      throw new TooManyLinkedInvestigationsError(
        union.length,
        MAX_ESCALATION_LINKED_INVESTIGATIONS
      );
    }

    const { conversation } = await client.patchMetadata(
      escalationId,
      { [ESCALATION_LINKED_INVESTIGATIONS_FIELD]: union },
      { access: 'converse' }
    );

    const previouslyLinked = new Set(prev);
    const newlyLinked = [...new Set(toAdd)]
      .filter((id) => !previouslyLinked.has(id))
      .flatMap((id) => {
        const investigation = resolved.get(id);
        return investigation ? [investigation] : [];
      });
    await this.addTimelineEvents(
      client,
      escalationId,
      newlyLinked.map((investigation) => ({
        type: ESCALATION_INVESTIGATION_LINKED_EVENT_TYPE,
        data: toEventData(investigation),
      }))
    );

    // Linking only claims investigations nobody is assigned to yet. The bulk read rules out the
    // ones already assigned; `onlyIfUnassigned` re-checks the rest against a fresh read.
    await this.assignToInvestigations(
      request,
      actor.profileUid,
      newlyLinked
        .filter(({ metadata }) => toStringArray(metadata?.assignees).length === 0)
        .map(({ id }) => id),
      { onlyIfUnassigned: true }
    );

    return conversation;
  }

  /**
   * Appends `assignee` to each investigation's assignees. Best-effort like `addTimelineEvents`:
   * the escalation write already succeeded, so a failure is logged and never thrown. Skipped for
   * principals without a user profile and for callers who may not manage investigations.
   */
  private async assignToInvestigations(
    request: KibanaRequest,
    assignee: string | undefined,
    investigationIds: string[],
    { onlyIfUnassigned }: { onlyIfUnassigned: boolean }
  ): Promise<void> {
    if (!isUserProfileId(assignee) || investigationIds.length === 0) return;

    try {
      await this.investigationsPrivileges.assertCanManage(request);
    } catch (error) {
      if (error instanceof InvestigationsForbiddenError) {
        this.logger.debug(
          `Not assigning the caller to investigations ${investigationIds.join(', ')}: ${
            error.message
          }`
        );
      } else {
        this.logger.warn(
          `Failed to check investigation privileges before assigning: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
      }
      return;
    }

    const assignmentsService = this.getAssignmentsService();
    await pMap(
      investigationIds,
      async (id) => {
        try {
          const result = await assignmentsService.addAssignee({
            request,
            conversationId: id,
            assignee,
            expectedTemplate: INVESTIGATION_TEMPLATE_ID,
            onlyIfUnassigned,
          });
          if (result !== 'assigned') {
            this.logger.debug(`Not assigning the caller to investigation ${id}: ${result}`);
          }
        } catch (error) {
          this.logger.warn(
            `Failed to assign the caller to investigation ${id}: ${
              error instanceof Error ? error.message : String(error)
            }`
          );
        }
      },
      { concurrency: MAX_CONCURRENT_ASSIGNMENTS }
    );
  }

  /**
   * Writes informational events to the escalation's timeline. Best-effort like `addAttachments`:
   * a failed note is logged and never fails the escalation write that preceded it.
   */
  private async addTimelineEvents(
    client: ConversationPublicClient,
    escalationId: string,
    events: Array<{
      type: string;
      data: EscalationInvestigationEventData | EscalationAttachmentsSyncedEventData;
    }>
  ): Promise<void> {
    for (let i = 0; i < events.length; i += MAX_EVENTS_PER_REQUEST) {
      try {
        await client.addEvents({
          conversationId: escalationId,
          events: events.slice(i, i + MAX_EVENTS_PER_REQUEST),
        });
      } catch (error) {
        this.logger.warn(
          `Failed to add timeline events to escalation ${escalationId}: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
      }
    }
  }

  /**
   * Copies all active, non-screen_context attachments from each of the given investigations to
   * the escalation. Intended to be called from route handlers after `create` or `link` so that
   * the metadata write and the attachment copy are separate concerns.
   *
   * The method is best-effort: individual attachment failures are logged and counted but never
   * thrown. Calling it again for the same investigation is idempotent — already-copied attachments
   * (identified by their deterministic ids) are silently skipped.
   *
   * @returns Total counts of successfully copied and failed attachments across all investigations.
   */
  async addAttachments(
    request: KibanaRequest,
    escalationId: string,
    investigationIds: string[]
  ): Promise<{ copied: number; failed: number }> {
    const client = await this.getConversationClient(request);
    const escalation = await client.get(escalationId);
    if (escalation.template_id !== ESCALATION_TEMPLATE_ID) {
      throw new NotAnEscalationError(escalationId);
    }

    const attachmentsClient = await this.getAttachmentsClient(request);
    let totalCopied = 0;
    let totalFailed = 0;

    // Run sequentially to avoid OCC conflicts: all copies target the same escalation document.
    for (const investigationId of investigationIds) {
      const investigation = await client.get(investigationId);
      if (investigation.template_id !== INVESTIGATION_TEMPLATE_ID) {
        this.logger.warn(
          `[escalations] Skipping attachment copy from non-investigation. escalationId=${escalationId} conversationId=${investigationId} template=${investigation.template_id}`
        );
        continue;
      }

      const { copied, failed } = await copyInvestigationAttachments({
        attachmentsClient,
        escalation,
        investigation,
        logger: this.logger,
      });

      totalCopied += copied;
      totalFailed += failed;
    }

    return { copied: totalCopied, failed: totalFailed };
  }

  /**
   * Brings the escalation's attachments up to date with its linked investigations.
   *
   * An investigation needs syncing when it changed after the escalation (`updated_at`) or when
   * one of its copyable attachments has no copy in the escalation yet. The id check catches what
   * the timestamp can miss: escalation edits (assignees, status) also advance the escalation's
   * `updated_at`. Copies are stored as `${investigationId}:${attachmentId}`. Ids rather than
   * counts, so a replaced attachment is noticed even when the totals match. Changes to
   * attachments that were already copied are not propagated.
   *
   * Linked investigations the user cannot access are skipped. Like `addAttachments` it is
   * idempotent and never throws for individual attachment failures.
   */
  async sync(request: KibanaRequest, escalationId: string): Promise<SyncEscalationResponse> {
    const client = await this.getConversationClient(request);
    const escalation = await client.get(escalationId);
    if (escalation.template_id !== ESCALATION_TEMPLATE_ID) {
      throw new NotAnEscalationError(escalationId);
    }

    const linkedIds = (
      (escalation.metadata?.[ESCALATION_LINKED_INVESTIGATIONS_FIELD] ?? []) as unknown[]
    ).filter((v): v is string => typeof v === 'string' && v.length > 0);
    if (linkedIds.length === 0) {
      return { copied: 0, failed: 0 };
    }

    // Includes inactive attachments so a copy the user removed is not written again.
    const existingIds = new Set((escalation.attachments ?? []).map((att) => att.id));

    // `bulkGet` omits inaccessible / non-existent ids and returns attachment summaries (id and
    // type), which is all the checks below need.
    const resolved = await client.bulkGet(linkedIds);
    const escalationUpdatedAt = Date.parse(escalation.updated_at);
    const staleIds = linkedIds.filter((id) => {
      const investigation = resolved.get(id);
      if (!investigation || investigation.template_id !== INVESTIGATION_TEMPLATE_ID) return false;
      return (
        Date.parse(investigation.updated_at) > escalationUpdatedAt ||
        (investigation.attachments ?? []).some(
          (att) => isCopyableAttachment(att) && !existingIds.has(toCopiedAttachmentId(id, att.id))
        )
      );
    });

    const attachmentsClient = await this.getAttachmentsClient(request);
    let copied = 0;
    let failed = 0;

    // Sequential: all copies target the same escalation document.
    for (const investigationId of staleIds) {
      const investigation = await client.get(investigationId);
      const result = await copyInvestigationAttachments({
        attachmentsClient,
        escalation,
        investigation,
        logger: this.logger,
        existingAttachmentIds: existingIds,
        // Written before the copy so the event sits above the attachment cards in the timeline.
        // Only investigations that actually gain attachments get one. The ids are the planned
        // ones: a copy that then fails is logged, but stays listed.
        onBeforeCopy: (attachmentIds) =>
          this.addTimelineEvents(client, escalationId, [
            {
              type: ESCALATION_ATTACHMENTS_SYNCED_EVENT_TYPE,
              data: { ...toEventData(investigation), attachment_ids: attachmentIds },
            },
          ]),
      });
      copied += result.copied;
      failed += result.failed;
    }

    return { copied, failed };
  }

  async getClosePreview(
    request: KibanaRequest,
    escalationId: string
  ): Promise<EscalationClosePreviewResponse> {
    const client = await this.getConversationClient(request);
    const current = await client.get(escalationId);
    if (current.template_id !== ESCALATION_TEMPLATE_ID) {
      throw new NotAnEscalationError(escalationId);
    }

    const linkedIds = (current.metadata?.[ESCALATION_LINKED_INVESTIGATIONS_FIELD] ??
      []) as string[];
    if (linkedIds.length === 0) {
      return { open_investigations: [], unavailable_investigation_ids: [] };
    }

    const resolved = await client.bulkGet(linkedIds);

    // Collect ids that bulkGet could not resolve (deleted or inaccessible).
    const unavailableIds = linkedIds.filter((id) => !resolved.has(id));

    const openConversations = linkedIds
      .map((id) => resolved.get(id))
      .filter(
        (conv): conv is NonNullable<typeof conv> =>
          conv !== undefined && conv.metadata?.status !== 'closed'
      );

    const statusSvc = this.getInvestigationStatusService();
    const openInvestigations = await Promise.all(
      openConversations.map(async (conv) => {
        const preview = await statusSvc.getPreview(request, conv.id);
        return {
          id: conv.id,
          title: conv.title,
          pending_proposal_count: preview.pending_proposal_count,
          pending_proposals: preview.pending_proposals,
        };
      })
    );

    return {
      open_investigations: openInvestigations,
      unavailable_investigation_ids: unavailableIds,
    };
  }

  async setStatus(
    request: KibanaRequest,
    escalationId: string,
    body: SetEscalationStatusRequest
  ): Promise<SetEscalationStatusResponse> {
    const client = await this.getConversationClient(request);
    const current = await client.get(escalationId);
    if (current.template_id !== ESCALATION_TEMPLATE_ID) {
      throw new NotAnEscalationError(escalationId);
    }

    const closedInvestigationIds: string[] = [];
    const skippedInvestigationIds: string[] = [];
    const allDismissedProposalIds: string[] = [];
    const allFailedProposalIds: string[] = [];

    if (body.status === 'closed') {
      const linkedIds = (current.metadata?.[ESCALATION_LINKED_INVESTIGATIONS_FIELD] ??
        []) as string[];
      if (linkedIds.length > 0) {
        const resolved = await client.bulkGet(linkedIds);

        // Reject the close when any linked id cannot be resolved (deleted / inaccessible).
        // Closing without touching those investigations would leave them permanently open
        // while the escalation is marked closed.
        const unavailableIds = linkedIds.filter((id) => !resolved.has(id));
        if (unavailableIds.length > 0) {
          throw new LinkedInvestigationUnavailableError(unavailableIds);
        }

        const openIds = linkedIds.filter((id) => {
          const conv = resolved.get(id);
          return conv !== undefined && conv.metadata?.status !== 'closed';
        });

        // -----------------------------------------------------------------------
        // Pre-flight: check for unexpected investigations or proposals before
        // touching anything, so a mismatch leaves nothing half-closed.
        // -----------------------------------------------------------------------
        if (body.expected_investigation_ids !== undefined) {
          const expectedInvSet = new Set(body.expected_investigation_ids);
          const unexpectedInvs = openIds.filter((id) => !expectedInvSet.has(id));
          if (unexpectedInvs.length > 0) {
            throw new CloseTargetsChangedError(
              `${unexpectedInvs.length} linked investigation(s) opened after the dialog appeared`
            );
          }
        }

        const statusSvc = this.getInvestigationStatusService();

        if (body.expected_proposal_ids !== undefined) {
          const allPendingPerInv = await Promise.all(
            openIds.map((id) => statusSvc.listPendingProposalsForRequest(id, request))
          );
          const allPending = allPendingPerInv.flat();
          // Reuse the same check as investigations — throws CloseTargetsChangedError.
          assertNoUnexpectedProposals(allPending, body.expected_proposal_ids);
        }
        const results = await Promise.allSettled(
          openIds.map((id) =>
            statusSvc.setStatus(request, id, {
              status: 'closed',
              dismiss_reason: body.dismiss_reason,
              rationale: body.rationale,
              // Pass the full expected_proposal_ids list. The pre-flight check above already
              // verified that every pending proposal across all open investigations was
              // expected, so the per-investigation check inside setStatus will always pass.
              // We still send it so the service stays correct if called in isolation.
              expected_proposal_ids: body.expected_proposal_ids,
            })
          )
        );

        for (let i = 0; i < results.length; i++) {
          const result = results[i];
          const invId = openIds[i];
          if (result.status === 'fulfilled') {
            closedInvestigationIds.push(invId);
            allDismissedProposalIds.push(...result.value.dismissed_proposal_ids);
            allFailedProposalIds.push(...result.value.failed_proposal_ids);
          } else {
            this.logger.error(
              `Failed to close investigation ${invId} while closing escalation ${escalationId}: ${
                result.reason instanceof Error ? result.reason.message : String(result.reason)
              }`
            );
            skippedInvestigationIds.push(invId);
          }
        }

        // Do not mark the escalation closed when some investigations could not be closed.
        // Investigations that did close stay closed; the next confirm only needs to handle
        // the remaining open ones (the preview only lists open investigations).
        if (skippedInvestigationIds.length > 0) {
          throw new EscalationCloseIncompleteError(closedInvestigationIds, skippedInvestigationIds);
        }
      }
    }

    const { conversation: updated } = await client.patchMetadata(
      escalationId,
      { [ESCALATION_STATUS_FIELD]: body.status },
      { access: 'converse' }
    );

    return {
      escalation_id: updated.id,
      status: body.status,
      closed_investigation_ids: closedInvestigationIds,
      skipped_investigation_ids: skippedInvestigationIds,
      dismissed_proposal_ids: allDismissedProposalIds,
      failed_proposal_ids: allFailedProposalIds,
    };
  }

  async list(
    request: KibanaRequest,
    query: ListEscalationsQuery
  ): Promise<ListEscalationsResponse> {
    if (query.entity !== undefined) {
      return this.listByEntity(request, { ...query, entity: query.entity });
    }

    const client = await this.getConversationClient(request);
    const { results, total } = await client.search({
      filter: buildEscalationsFilter(query),
      sort: ESCALATIONS_LIST_SORT,
      page: query.page,
      perPage: query.per_page,
      query: query.search,
    });

    const actor = await this.getLinkActor(request);
    const withEntities = await this.withEntityIds(request, results);

    return {
      pagination: { total, page: query.page, per_page: query.per_page },
      results: withEntities.map((escalation) => ({
        ...escalation,
        can_link: canLinkEscalation(escalation, actor),
      })),
    };
  }

  /**
   * The newest escalations of a status, up to {@link MAX_ESCALATIONS_SCAN}, with their entity ids.
   * Throws when the impact read fails, so a filter or a pill count never rests on partial data.
   */
  async scanWithEntityIds(
    request: KibanaRequest,
    query: Pick<ListEscalationsQuery, 'status' | 'linked_investigation_id' | 'search'>
  ): Promise<ListEscalationsResponse['results']> {
    const client = await this.getConversationClient(request);
    const filter = buildEscalationsFilter(query);
    const searchPage = (page: number) =>
      client.search({
        filter,
        sort: ESCALATIONS_LIST_SORT,
        page,
        perPage: MAX_ESCALATIONS_PAGE_SIZE,
        query: query.search,
      });

    const first = await searchPage(1);
    const reachable = Math.min(first.total, MAX_ESCALATIONS_SCAN);
    if (first.total > MAX_ESCALATIONS_SCAN) {
      this.logger.warn(
        `Escalation scan truncated to ${MAX_ESCALATIONS_SCAN} of ${first.total} ${query.status} escalations`
      );
    }
    const pageCount = Math.ceil(reachable / MAX_ESCALATIONS_PAGE_SIZE);
    const rest = await Promise.all(
      Array.from({ length: Math.max(pageCount - 1, 0) }, (_, index) => searchPage(index + 2))
    );

    const byId = new Map(
      [first, ...rest]
        .flatMap(({ results }) => results)
        .map((escalation) => [escalation.id, escalation])
    );
    return this.withEntityIds(request, [...byId.values()].slice(0, MAX_ESCALATIONS_SCAN), {
      strict: true,
    });
  }

  private async listByEntity(
    request: KibanaRequest,
    query: ListEscalationsQuery & { entity: string }
  ): Promise<ListEscalationsResponse> {
    const { entity, page, per_page: perPage } = query;
    const scanned = await this.scanWithEntityIds(request, query);
    const matching = scanned.filter((escalation) => escalation.entity_ids?.includes(entity));
    const actor = await this.getLinkActor(request);
    const pageResults = matching.slice((page - 1) * perPage, page * perPage);

    return {
      pagination: { total: matching.length, page, per_page: perPage },
      results: pageResults.map((escalation) => ({
        ...escalation,
        can_link: canLinkEscalation(escalation, actor),
      })),
    };
  }

  /**
   * Escalations have no Impact document of their own; their impact is the union of the
   * entities of the investigations they link. Failure omits the field, like a missing
   * title, so the queue stays usable without pills.
   */
  private async withEntityIds(
    request: KibanaRequest,
    escalations: ListEscalationsResponse['results'],
    { strict = false }: { strict?: boolean } = {}
  ): Promise<ListEscalationsResponse['results']> {
    const linkedIdsByEscalation = escalations.map((escalation) => {
      const linked = escalation.metadata?.[ESCALATION_LINKED_INVESTIGATIONS_FIELD];
      return Array.isArray(linked) ? (linked as string[]) : [];
    });
    const allLinkedIds = linkedIdsByEscalation.flat();
    if (allLinkedIds.length === 0) return escalations;

    try {
      const entitiesByInvestigation =
        await this.getImpactClient(request).getEntitiesByConversationId(allLinkedIds);

      return escalations.map((escalation, index) => {
        const entities = linkedIdsByEscalation[index].flatMap(
          (id) => entitiesByInvestigation.get(id) ?? []
        );
        const entityIds = [...new Set(entities.map((entity) => entity.id))];
        if (entityIds.length === 0) return escalation;
        const entityTypes: Record<string, string> = {};
        const entityNames: Record<string, string> = {};
        for (const { id, type, name } of entities) {
          if (type && !(id in entityTypes)) entityTypes[id] = type;
          if (name && !(id in entityNames)) entityNames[id] = name;
        }
        return {
          ...escalation,
          entity_ids: entityIds,
          ...(Object.keys(entityTypes).length > 0 ? { entity_types: entityTypes } : {}),
          ...(Object.keys(entityNames).length > 0 ? { entity_names: entityNames } : {}),
        };
      });
    } catch (err) {
      if (strict) throw err;
      this.logger.debug(`Could not resolve escalation impact: ${err}`);
      return escalations;
    }
  }

  /**
   * Returns brief summaries (id, title, status, agent_id) for the investigations linked to
   * an escalation. The order matches the stored `linked_investigations` array. Investigations
   * that are inaccessible to the current user are silently dropped by `client.bulkGet`.
   *
   * Status follows the same "missing or non-closed ⇒ open" rule as the escalations list filter.
   * Open investigations also carry `pending_proposal_count`, from one aggregation over their ids.
   */
  async listLinkedInvestigations(
    request: KibanaRequest,
    escalationId: string
  ): Promise<ListLinkedInvestigationsResponse> {
    const client = await this.getConversationClient(request);

    const escalation = await client.get(escalationId);
    if (escalation.template_id !== ESCALATION_TEMPLATE_ID) {
      throw new NotAnEscalationError(escalationId);
    }

    const linkedIds = (
      (escalation.metadata?.[ESCALATION_LINKED_INVESTIGATIONS_FIELD] ?? []) as unknown[]
    ).filter((v): v is string => typeof v === 'string' && v.length > 0);

    if (linkedIds.length === 0) {
      return { results: [] };
    }

    const resolved = await client.bulkGet(linkedIds);

    // Preserve stored order; silently omit ids that bulkGet couldn't resolve or that resolved to
    // a non-investigation conversation (stale/corrupt linked_investigations entries).
    const summaries: LinkedInvestigationSummary[] = linkedIds.flatMap((id) => {
      const conv = resolved.get(id);
      if (!conv || conv.template_id !== INVESTIGATION_TEMPLATE_ID) return [];
      const rawStatus = conv.metadata?.status;
      const status: 'open' | 'closed' =
        typeof rawStatus === 'string' && rawStatus === 'closed' ? 'closed' : 'open';
      return [{ id: conv.id, title: conv.title, status, agent_id: conv.agent_id }];
    });

    // A closed investigation has nothing left to decide, so only open ones are counted.
    const openIds = summaries.filter(({ status }) => status === 'open').map(({ id }) => id);
    const pendingCounts =
      openIds.length > 0 ? await this.countPendingProposals(request, openIds) : undefined;
    const results = pendingCounts
      ? summaries.map((summary) => ({
          ...summary,
          pending_proposal_count:
            summary.status === 'open' ? (pendingCounts.get(summary.id) ?? 0) : 0,
        }))
      : summaries;

    return { results };
  }
}
