/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isEqual, omit } from 'lodash';
import { v4 as uuidv4 } from 'uuid';
import { asyncMapWithLimit } from '@kbn/std';
import type {
  AnalyticsServiceStart,
  ElasticsearchClient,
  KibanaRequest,
  Logger,
} from '@kbn/core/server';
import type { SortCombinations } from '@elastic/elasticsearch/lib/api/types';
import type { JSONSchema7 } from 'json-schema';
import {
  ACTION_WORKFLOW_INPUT,
  convertJsonSchemaToZod,
  ExecutionStatus,
  isHitlWaitStepType,
  isTerminalStatus,
} from '@kbn/workflows';
import { RESOLVE_PROPOSAL_WORKFLOW_ID } from '@kbn/workflows/managed';
import type { WorkflowsServerPluginSetup } from '@kbn/workflows-management-plugin/server';
import type { ActionMetadata, WorkflowDetailDto, WorkflowExecutionDto } from '@kbn/workflows';
import type { AttachmentPublicClient, ConversationPublicClient } from '@kbn/agent-builder-server';
import {
  DEFAULT_PROPOSAL_TITLE,
  getProposalDecisionOutcome,
  isGatelessProposal,
  isTodoProposal,
  isTerminal,
  OPEN_PROPOSAL_STATUSES,
  PROPOSAL_CATEGORY_TODO,
  PROPOSAL_ATTACHMENT_TYPE,
  PROPOSAL_DECIDED_EVENT_TYPE,
  PROPOSALS_INDEX_NAME,
  PROPOSALS_RESUME_CHANNEL,
  toProposalDecidedEventData,
  undecidedEndStatus,
} from '@kbn/proposals-common';
import type {
  CreateProposalRequest,
  DismissReason,
  ListProposalsQuery,
  ListProposalsResponse,
  Proposal,
  ProposalChartsSummaryBucket,
  ProposalChartsSummaryQuery,
  ProposalChartsSummaryResponse,
  ProposalDecision,
  ProposalDecisionMode,
  ProposalDecisionOutcome,
  ProposalFilters,
  ProposalGate,
  ProposalStatus,
  ProposalUser,
  ProposalWithMetadata,
} from '@kbn/proposals-common';
import type { ReviseProposalRequest } from '@kbn/proposals-common';
import { parseActionMetadata } from './action_catalog';
import { PROPOSALS_TRIGGER_SOURCE } from './create_proposal';
import {
  anchorQuery,
  bucketedEventQuery,
  currentOpenQuery,
  ESQL_RESULT_TRUNCATION_MAX_SIZE,
} from './esql';
import type { ChartsWindow } from './esql';
import type { ProposalDocument, ProposalsStorageClient } from '../storage/proposals_storage';
import { CONFIDENCE_RANK_FIELD, IMPACT_RANK_FIELD, toSortRanks } from '../storage/sort_ranks';
import {
  ProposalAlreadyExistsError,
  ProposalConflictError,
  ProposalForbiddenError,
  ProposalInvalidActionInputError,
  ProposalInvalidGateError,
  ProposalInvalidIdError,
  ProposalLookupTruncatedError,
  ProposalNotFoundError,
  ProposalWriteConflictError,
} from './errors';
import {
  reportProposalAborted,
  reportProposalDecided,
  reportProposalReopened,
} from '../telemetry/proposal_decided_event';
import type { ResolveProposalUser } from './resolve_proposal_user';
import type { ConversationAgentLookup } from './conversation_agent_lookup';

type WorkflowsManagementApi = WorkflowsServerPluginSetup['management'];

/** The parts of an action workflow definition this service reads. */
interface ActionWorkflowDefinition {
  consts?: { actionMetadata?: unknown };
  triggers?: Array<{ type?: string; inputs?: { properties?: Record<string, unknown> } }>;
}

/**
 * The stored document plus its id. Writers thread this through unchanged so the
 * sort ranks survive an update; only the public returns strip them.
 */
type StoredProposalRecord = { id: string } & ProposalDocument;

interface StoredProposal {
  proposal: StoredProposalRecord;
  seqNo?: number;
  primaryTerm?: number;
}

/** The version a write is guarded by, or the one it produced. */
type WriteVersion = Pick<StoredProposal, 'seqNo' | 'primaryTerm'>;

/**
 * Every field the gate workflow can advance. All optional: a call may move the
 * status, record the decision, or annotate, and the guards in `update` decide
 * whether the resulting pair is legal.
 */
export interface UpdateProposalParams {
  id: string;
  status?: ProposalStatus;
  decision?: ProposalDecision;
  decidedBy?: ProposalUser;
  decisionMode?: ProposalDecisionMode;
  dismissReason?: DismissReason;
  rationale?: string;
  executionError?: string;
}

/** The workflow run writing a gate update, as whoever it runs as. */
export interface ProposalUpdateCaller {
  workflowId: string;
  executionId: string;
  request: KibanaRequest;
  /** The release mark a gateless approval started this resolve run for, as its `releasedAt` input. */
  releasedAt?: string;
  /** How the run was started, as the step's context reports it. A step test can override it. */
  triggeredBy?: string;
}

export interface ProposalUpdateOptions {
  /**
   * Look up the action's own execution among the caller's children and stamp it as
   * `actionExecutionId` when this update settles the action (`succeeded`/`failed`). Only for the
   * gate's resolve run, which executes the action as a direct child: any other caller could
   * link an unrelated run of the same workflow.
   */
  linkActionExecution?: boolean;
  /**
   * The caller skipped the `manage_proposals` check, so it may only write to a proposal it
   * owns: a gated proposal's own gate execution, or a gateless one's resolve run.
   */
  unprivileged?: boolean;
}

export interface ProposalsServiceDeps {
  storage: ProposalsStorageClient;
  /** Only for bulk deletes, which the storage client does not offer. */
  esClient: ElasticsearchClient;
  logger: Logger;
  /** Reports a decision once it is written. */
  analytics: AnalyticsServiceStart;
  getWorkflowsApi: () => WorkflowsManagementApi;
  getAttachmentsClient: (request: KibanaRequest) => Promise<AttachmentPublicClient>;
  /** Notes each decision in the proposal's conversation, as the request's user. */
  getConversationClient: (request: KibanaRequest) => Promise<ConversationPublicClient>;
  /** The agents whose conversations get a note for each decision (opt-in, empty by default). */
  decisionNoteAgentIds: ReadonlySet<string>;
  /** The agent a conversation runs on, remembered once read. */
  getConversationAgentId: ConversationAgentLookup['get'];
  conversationExists: (conversationId: string) => Promise<boolean>;
  /**
   * Who is acting, derived from the request. A gateless decision is written
   * here rather than by the gate workflow, so the attribution the gate used to
   * resolve has to be resolved here too — never taken from a body.
   */
  resolveUser: ResolveProposalUser;
}

/**
 * What `create()` is told, discriminated on the gate so the two shapes cannot
 * be mixed up: a gated proposal without the execution that decides it, or a
 * gateless one carrying something only a gate could settle, fails to compile.
 *
 * `gate` is optional on the gated branch because gated is what every caller
 * before this field already was; `none` is always explicit.
 *
 * A gateless proposal may carry an action: approving it starts
 * `system-resolve-proposal` directly, as the approver, instead of resuming a
 * parked gate that would start it.
 */
export type CreateProposalParams =
  | (CreateProposalRequest & { gate?: 'workflow'; workflowExecutionId: string })
  | (Omit<CreateProposalRequest, 'workflowExecutionId' | 'expiresAt'> & {
      gate: 'none';
      workflowExecutionId?: never;
      /** Nothing would ever settle a gateless proposal at its deadline. */
      expiresAt?: never;
    });

/**
 * Elasticsearch's default `max_result_window`: the most live revisions one search can return, so
 * also the most chains `getLatestRevisions` reads in one call.
 */
const MAX_LATEST_REVISIONS = 10_000;

const gateEndedError = (status: ExecutionStatus): string =>
  `The gate execution ended as ${status} before it settled the proposal.`;

const resolveEndedError = (status: ExecutionStatus): string =>
  `The resolve execution ended as ${status} before it settled the proposal.`;

/** The longest proposal id the routes accept (`routes/shared.ts`), so the longest a caller may choose. */
const MAX_PROPOSAL_ID_LENGTH = 256;
/** Elasticsearch's `_id` limit, which non-ASCII ids reach before the character limit. */
const MAX_PROPOSAL_ID_BYTES = 512;

/** How many times an approval re-reads the proposal to record its resolve run. */
const RECORD_RESOLVE_EXECUTION_ATTEMPTS = 3;

/**
 * How long a gateless approval may stay undecided without its resolve run on
 * record before a read lifts its mark. The run is recorded within a second;
 * past this, recording gave up, and a run that then ended without deciding
 * would leave a mark nothing follows up.
 */
const UNRECORDED_RELEASE_TIMEOUT_MS = 5 * 60 * 1000;

/**
 * Delays between reloads while a write that won a race is not yet searchable.
 * Together they outlast one default refresh interval.
 */
const RELOAD_BACKOFF_MS = [50, 100, 200, 400, 800, 1000] as const;

const isNewerThan = (stored: WriteVersion, previous: WriteVersion): boolean =>
  stored.seqNo === undefined ||
  previous.seqNo === undefined ||
  stored.seqNo > previous.seqNo ||
  (stored.primaryTerm ?? 0) > (previous.primaryTerm ?? 0);

/** An ended execution a proposal was waiting on, and how it ended. */
interface Settlement {
  executionId: string;
  status: ExecutionStatus;
}

/**
 * A gateless proposal whose approval started the resolve run, which is then
 * the one workflow allowed to advance it.
 */
const isReleasedGatelessAction = (
  proposal: Pick<Proposal, 'actionWorkflowId' | 'gateReleasedAt'>
) => proposal.actionWorkflowId !== undefined && proposal.gateReleasedAt !== undefined;

/**
 * Whether `caller` is the resolve run a gateless approval started. The run can
 * write before the approval records it, so until then it is known by how it was
 * started (by this plugin) and by the mark it was started for: a run of an
 * earlier, lifted approval carries another. Its first write records it (see
 * `update`), so the window ends there. Every field comes from the step's
 * context, which a step test can override, so this refuses ordinary runs, not
 * a deliberate impersonation (see the README's "Gateless proposals may carry an action").
 */
const isOwningResolveRun = (
  proposal: Pick<Proposal, 'actionWorkflowId' | 'gateReleasedAt' | 'resolveExecutionId'>,
  { workflowId, executionId, releasedAt, triggeredBy }: Omit<ProposalUpdateCaller, 'request'>
): boolean =>
  isReleasedGatelessAction(proposal) &&
  workflowId === RESOLVE_PROPOSAL_WORKFLOW_ID &&
  (proposal.resolveExecutionId === undefined
    ? triggeredBy === PROPOSALS_TRIGGER_SOURCE && releasedAt === proposal.gateReleasedAt
    : proposal.resolveExecutionId === executionId);

/** An undecided gateless approval whose resolve run went unrecorded for too long. */
const isUnrecordedRelease = (proposal: Proposal, now: number): boolean =>
  isGatelessProposal(proposal) &&
  proposal.status === 'pending' &&
  proposal.gateReleasedAt !== undefined &&
  proposal.resolveExecutionId === undefined &&
  now - Date.parse(proposal.gateReleasedAt) > UNRECORDED_RELEASE_TIMEOUT_MS;

/** Whether the only write between two loads was the approval recording its resolve run. */
const isOnlyResolveExecutionRecorded = (
  before: StoredProposalRecord,
  after: StoredProposalRecord
): boolean =>
  before.resolveExecutionId === undefined &&
  after.resolveExecutionId !== undefined &&
  isEqual(omit(before, 'resolveExecutionId'), omit(after, 'resolveExecutionId'));

/**
 * Owns every write to the proposals index, and the invariants that go with it:
 * a settled status cannot move, a decision cannot be overwritten, and only the
 * legal decision/status pairs can be stored.
 *
 * The decision itself is written by the gate workflow rather than here, because
 * every resume surface funnels through the gate — so a single write behind it
 * covers the API, the workflows resume route and Agent Builder at once. The
 * routes only release the gate.
 */
const PRIORITY_SORT: SortCombinations[] = [
  { [IMPACT_RANK_FIELD]: { order: 'asc' } },
  { [CONFIDENCE_RANK_FIELD]: { order: 'asc' } },
  // Soonest deadline first; proposals without one come after those with.
  { expiresAt: { order: 'asc', missing: '_last' } },
  // Final tiebreak, so paging over equally-ranked proposals is stable.
  { createdAt: { order: 'desc' } },
];

/**
 * A conversation's history, newest first. A decision or a status change does not move a row.
 * A retry copies `createdAt`, `rootProposalId` and `revision` from its original, so
 * `supersededBy` tells the attempts apart. The current attempt has none and comes first. Each
 * older attempt has the id of its own retry. The order is total, so paging cannot repeat or
 * skip a row.
 */
const NEWEST_SORT: SortCombinations[] = [
  { createdAt: { order: 'desc' } },
  { rootProposalId: { order: 'asc' } },
  { revision: { order: 'asc' } },
  { supersededBy: { order: 'asc', missing: '_first' } },
];

export class ProposalsService {
  constructor(private readonly deps: ProposalsServiceDeps) {}

  /**
   * Returns the action's metadata alongside the record, because the creation
   * path has already resolved it: a caller that needs the approval policy —
   * the gate workflow does, to honour `always-gate` — would otherwise have to
   * fetch the same definition a second time.
   *
   * `id`, when supplied, is the id the proposal is created under instead of a
   * random one, claimed with `op_type: 'create'`. An id that already exists is
   * refused with {@link ProposalAlreadyExistsError} and nothing is read or
   * returned: what a duplicate should mean is the caller's to decide, which is
   * the point of the caller choosing the id.
   */
  async create(
    params: CreateProposalParams,
    { spaceId, user, request }: { spaceId: string; user?: ProposalUser; request: KibanaRequest }
  ): Promise<ProposalWithMetadata> {
    // A blank id could be stored, but `load` refuses it, so nothing could read the proposal.
    if (
      params.id !== undefined &&
      (blankToUndefined(params.id) === undefined ||
        params.id.length > MAX_PROPOSAL_ID_LENGTH ||
        Buffer.byteLength(params.id, 'utf8') > MAX_PROPOSAL_ID_BYTES)
    ) {
      throw new ProposalInvalidIdError(
        `A proposal id must be 1 to ${MAX_PROPOSAL_ID_LENGTH} characters (${MAX_PROPOSAL_ID_BYTES} bytes) long and not blank`
      );
    }
    // A browser resolves these as path segments even when encoded, so the
    // proposal routes could never reach the record.
    if (params.id === '.' || params.id === '..') {
      throw new ProposalInvalidIdError(`A proposal id cannot be "${params.id}"`);
    }
    const id = params.id ?? uuidv4();
    // Omission is the gated path, so a document written before the field
    // existed and a caller that never heard of it mean the same thing.
    const gate: ProposalGate = params.gate ?? 'workflow';
    // Workflow callers reach us through Liquid templates, which render an
    // absent input as an empty string. Left as-is, `expiresAt: ''` is rejected
    // by the `date` mapping and an empty `actionWorkflowId` would make a
    // proposal look action-bearing when it is not.
    const actionWorkflowId = blankToUndefined(params.actionWorkflowId);

    // A single fetch of the action definition serves three purposes: the queue
    // grouping, the impact (intrinsic to the action rather than to the situation
    // that produced it), and rejecting an `actionInput` the action could not
    // accept — before an analyst is asked to approve something that cannot run.
    // A gateless proposal is refused outright unless its action could run:
    // approving it starts the action directly, with no gate that would fail first.
    const metadata =
      actionWorkflowId === undefined
        ? undefined
        : gate === 'none'
          ? await this.assertActionProposable(
              actionWorkflowId,
              params.actionInput,
              spaceId,
              request
            )
          : await this.resolveAndValidateAction(
              actionWorkflowId,
              params.actionInput,
              spaceId,
              request
            );

    // Caller first in both: it knows the situation the proposal came out of,
    // which the action's own metadata cannot. A category can end up absent —
    // the vocabulary belongs to the solution that authored the action — but
    // impact cannot, because it is the queue's primary sort key.
    //
    // Blanked first, and not defensively: `??` treats the `''` that Liquid
    // renders for an absent workflow input as a value, so without this the
    // caller always "wins" with an empty string, the action's own metadata is
    // never consulted, and the queue silently drops a proposal it cannot group.
    const category = blankToUndefined(params.category) ?? metadata?.category;
    // A to-do is carried out by the analyst, so approving must not run an action.
    if (actionWorkflowId !== undefined && category === PROPOSAL_CATEGORY_TODO) {
      throw new ProposalInvalidActionInputError(
        `A "${PROPOSAL_CATEGORY_TODO}" proposal is carried out by the analyst, so it cannot ` +
          `run action workflow [${actionWorkflowId}]`
      );
    }
    assertGateConsistent(gate, {
      workflowExecutionId: blankToUndefined(params.workflowExecutionId),
      expiresAt: blankToUndefined(params.expiresAt),
    });

    const impact = blankToUndefined(params.impact) ?? metadata?.impact ?? 'low';
    // Required on the stored document, so a blank has to resolve to something
    // rather than to an omission: it feeds the queue's secondary sort rank.
    const confidence = blankToUndefined(params.confidence) ?? 'medium';

    const document: ProposalDocument = {
      spaceId,
      conversationId: params.conversationId,
      // Resolved once here rather than re-derived by every reader: same
      // precedence as `category`, with the action's own name behind it and a
      // constant behind that, so every proposal is named exactly once.
      title: blankToUndefined(params.title) ?? metadata?.name ?? DEFAULT_PROPOSAL_TITLE,
      comment: params.comment,
      actionWorkflowId,
      actionInput: params.actionInput,
      status: 'pending',
      impact,
      confidence,
      category,
      // The producer's call, not this service's: only it knows whether declining what it
      // proposes is a judgement that has to be justified.
      skipDiscardReason: params.skipDiscardReason,
      origin: params.origin,
      gate,
      ...toSortRanks({ impact, confidence }),
      expiresAt: blankToUndefined(params.expiresAt),
      workflowExecutionId: blankToUndefined(params.workflowExecutionId),
      createdAt: new Date().toISOString(),
      // The step passes the Worker it resolved; any other caller is named from
      // its request, user or service account.
      createdBy: user ?? (await this.deps.resolveUser(request)),
      // A fresh proposal is a single-member revision chain rooted at itself.
      // `clone()` retries deliberately do not touch it: a retry is not a revision.
      rootProposalId: id,
      revision: 1,
    };

    try {
      await this.deps.storage.index({ id, document, op_type: 'create' });
    } catch (error) {
      // Only a caller-chosen id can already exist: a random one never collides.
      if (params.id !== undefined && isVersionConflict(error)) {
        throw new ProposalAlreadyExistsError(`Proposal [${id}] already exists`);
      }
      throw error;
    }

    await this.attachToConversation(id, params.conversationId, document.title, request);

    const proposal = toProposal(id, document);
    return { ...proposal, action: metadata };
  }

  /**
   * Surfaces the proposal in its conversation, so an analyst meets the decision
   * in the chat rather than only in the queue.
   *
   * Best-effort: the proposal is the record, and the attachment is a view of it.
   * Losing the card is worth a warning, not the loss of the proposal that the
   * gate workflow is already parked on.
   */
  private async attachToConversation(
    proposalId: string,
    conversationId: string,
    title: string,
    request: KibanaRequest
  ): Promise<void> {
    try {
      const client = await this.deps.getAttachmentsClient(request);
      await client.create({
        conversationId,
        type: PROPOSAL_ATTACHMENT_TYPE,
        // Both: `origin` is what the card reads to look the proposal up, and a
        // payload is required because this type declares no `resolve()` hook.
        origin: proposalId,
        // The title rides along because the card's label is rendered
        // synchronously and so cannot read the proposal; everything else the
        // card shows is read live.
        data: { proposalId, title },
        // The analyst has to see the decision on opening the conversation; the
        // agent referencing it first would make the card conditional on chat.
        render_inline: true,
      });
    } catch (error) {
      this.deps.logger.warn(
        `Failed to attach proposal ${proposalId} to conversation ${conversationId}: ${error}`
      );
    }
  }

  /**
   * Notes a decision in the proposal's conversation, so the people reading it and the agent
   * continuing it see when, and by whom, the proposed action was taken.
   *
   * Best-effort, like the card: the decision is the record and has already landed, so a note
   * that cannot be written (the conversation is gone, or the user may not write to it) is worth
   * a warning, not a failed decision.
   */
  private async recordDecisionInConversation(
    proposal: Pick<
      Proposal,
      | 'id'
      | 'title'
      | 'actionWorkflowId'
      | 'conversationId'
      | 'decisionMode'
      | 'decidedBy'
      | 'dismissReason'
      | 'rationale'
    >,
    outcome: ProposalDecisionOutcome,
    request: KibanaRequest
  ): Promise<void> {
    // Nothing opted in: skip before reading the conversation.
    if (this.deps.decisionNoteAgentIds.size === 0) {
      return;
    }
    const conversationId = blankToUndefined(proposal.conversationId);
    if (conversationId === undefined) {
      this.deps.logger.debug(
        `Proposal ${proposal.id} belongs to no conversation, so its decision is not noted in one`
      );
      return;
    }
    // Keyed on the conversation's agent, not the proposal's origin, which an agent chooses itself.
    const agentId = await this.deps.getConversationAgentId(conversationId);
    if (agentId === undefined || !this.deps.decisionNoteAgentIds.has(agentId)) {
      return;
    }
    try {
      const client = await this.deps.getConversationClient(request);
      await client.addEvents({
        conversationId,
        events: [
          {
            type: PROPOSAL_DECIDED_EVENT_TYPE,
            data: toProposalDecidedEventData(proposal, outcome),
          },
        ],
      });
    } catch (error) {
      this.deps.logger.warn(
        `Failed to note the decision on proposal ${proposal.id} in conversation ${conversationId}: ${error}`
      );
    }
  }

  async get(id: string, spaceId: string, request: KibanaRequest): Promise<ProposalWithMetadata> {
    const { proposal } = await this.load(id, spaceId);
    const [current] = await this.settleOrphans([stripRanks(proposal)], spaceId, request);
    return this.withMetadata(current, spaceId, request);
  }

  /**
   * Ordering and paging both happen in Elasticsearch. The queue's order is
   * impact, then confidence, then the nearest deadline — which the stored rank
   * fields express, because the keyword enums would otherwise sort
   * alphabetically. Doing it here rather than in memory is what makes the list
   * pageable instead of capped at a single fetch. Category is not part of the
   * order: a UI groups by it and decides for itself which group leads.
   *
   * Action-metadata resolution is batched across the page, so a page of
   * proposals sharing an action costs one `getWorkflow` rather than one each.
   */
  async list(
    query: ListProposalsQuery & InProcessProposalFilters,
    spaceId: string,
    request: KibanaRequest,
    /** Replaces the default priority sort; the queues page by recency instead. */
    sort?: SortCombinations[]
  ): Promise<ListProposalsResponse> {
    const swept = await this.sweepOrphans(query, spaceId, request);

    const response = await this.deps.storage.search({
      track_total_hits: true,
      size: query.size,
      from: query.from,
      query: { bool: { filter: toFilterClauses(query, spaceId) } },
      sort: sort ?? (query.order === 'newest' ? NEWEST_SORT : PRIORITY_SORT),
    });

    const read = response.hits.hits.reduce<Proposal[]>((proposals, hit) => {
      if (hit._id !== undefined) {
        proposals.push(toProposal(hit._id, hit._source));
      }
      return proposals;
    }, []);
    // A complete sweep already read every gate on this page.
    const current = await this.settleOrphans(read, spaceId, request, swept);
    // A proposal settled on this read no longer matches the status it was searched by.
    const matching = current.filter(
      ({ status }) =>
        (!query.status || status === query.status) &&
        (!query.statuses || query.statuses.includes(status))
    );
    const settledAway = current.length - matching.length;

    const proposals =
      (query.includeActionMetadata ?? true)
        ? await this.withMetadataBatch(matching, spaceId, request)
        : matching;

    const total =
      typeof response.hits.total === 'number'
        ? response.hits.total
        : (response.hits.total?.value ?? current.length);
    return { proposals, total: total - settledAway };
  }

  /**
   * Per bucket, how many proposals were open at any point during it, except the bucket still in
   * progress, which counts what is open now. Open means
   * `status: 'pending'`, so an expiry closes a proposal the same way a decision
   * does. An anchor count seeds a running sum that opens and closes then move,
   * keeping this to four queries rather than one per bucket.
   */
  async chartsSummary(
    { windowHours, bucketMinutes, origin }: ProposalChartsSummaryQuery,
    spaceId: string
  ): Promise<ProposalChartsSummaryResponse> {
    const now = Date.now();
    const bucketMs = bucketMinutes * 60 * 1000;
    const windowStartMs = Math.floor((now - windowHours * 60 * 60 * 1000) / bucketMs) * bucketMs;
    const windowStartIso = new Date(windowStartMs).toISOString();
    // +1 so the window always ends at or after `now` even after flooring.
    const bucketCount = Math.floor((now - windowStartMs) / bucketMs) + 1;

    const zeroBuckets = (): ProposalChartsSummaryResponse => ({
      buckets: Array.from({ length: bucketCount }, (_, i) => ({
        timestamp: windowStartMs + i * bucketMs,
        counts: {},
      })),
      currentOpen: 0,
    });

    const window: ChartsWindow = { spaceId, windowStartIso, bucketMinutes, origin };

    let anchorResponse;
    let opensResponse;
    let closesResponse;
    let currentOpenResponse;
    try {
      [anchorResponse, opensResponse, closesResponse, currentOpenResponse] = await Promise.all([
        this.deps.storage.esql({ pipeline: anchorQuery(window) }),
        this.deps.storage.esql({ pipeline: bucketedEventQuery('opens', window) }),
        this.deps.storage.esql({ pipeline: bucketedEventQuery('closes', window) }),
        this.deps.storage.esql({ pipeline: currentOpenQuery(window) }),
      ]);
    } catch (error) {
      // An index created outside the storage adapter can be missing a field this
      // queries, which ES|QL rejects rather than treating as null. Read *that*
      // case as "no data" so the UI flatlines instead of 500ing; every other
      // verification failure is a genuine query defect and must propagate.
      if (isEsqlUnknownColumnError(error)) {
        this.deps.logger.warn(
          `chartsSummary: ES|QL reported an unknown column — returning zero buckets. ` +
            `Recreate the index via the proposals write path to fix the mapping. Error: ${error.message}`
        );
        return zeroBuckets();
      }
      throw error;
    }

    this.warnIfTruncated(opensResponse, 'opens');
    this.warnIfTruncated(closesResponse, 'closes');

    const anchorByCat = parseEsqlCountByCategory(anchorResponse, 'anchor');
    const opensByIdxAndCat = parseEsqlCountByIdxAndCategory(opensResponse, 'opens');
    const closesByIdxAndCat = parseEsqlCountByIdxAndCategory(closesResponse, 'closes');

    const runningSums: Record<string, number> = { ...anchorByCat };
    const buckets: ProposalChartsSummaryBucket[] = [];

    for (let i = 0; i < bucketCount; i++) {
      const timestamp = windowStartMs + i * bucketMinutes * 60_000;

      for (const [cat, count] of Object.entries(opensByIdxAndCat[i] ?? {})) {
        runningSums[cat] = (runningSums[cat] ?? 0) + count;
      }

      // Snapshotted after opens but before closes: those two sets are disjoint,
      // so this is exactly the count open at some point in the bucket. A
      // proposal that opened and closed inside one bucket would otherwise net to
      // zero and never appear.
      const openDuring: Record<string, number> = { ...runningSums };

      for (const [cat, count] of Object.entries(closesByIdxAndCat[i] ?? {})) {
        // Clamped because a close whose open the anchor missed would go negative.
        runningSums[cat] = Math.max(0, (runningSums[cat] ?? 0) - count);
      }

      // The bucket in progress reports what is open now, so it agrees with the queues and
      // `currentOpen` rather than counting proposals already closed within it.
      const counts = i === bucketCount - 1 ? { ...runningSums } : openDuring;

      // Keeps the key set stable: a category whose only event here was a close
      // is absent from the pre-close snapshot.
      for (const cat of Object.keys(runningSums)) {
        counts[cat] ??= 0;
      }

      buckets.push({ timestamp, counts });
    }

    return { buckets, currentOpen: parseEsqlScalar(currentOpenResponse, 'currentOpen') };
  }

  /**
   * Elasticsearch caps an ES|QL result set at `esql.query.result_truncation_max_size`
   * whatever LIMIT the query asked for, and drops the tail of the sort — here, the
   * most recent buckets. The schema's bucket ceiling should keep this unreachable,
   * so a hit means an unexpectedly wide category vocabulary.
   */
  private warnIfTruncated(response: { values: unknown[] }, label: string): void {
    if (response.values.length >= ESQL_RESULT_TRUNCATION_MAX_SIZE) {
      this.deps.logger.warn(
        `chartsSummary: the ${label} query returned ${response.values.length} rows, at or above ` +
          `the ES|QL truncation ceiling of ${ESQL_RESULT_TRUNCATION_MAX_SIZE}. The most recent ` +
          `buckets may be undercounted.`
      );
    }
  }

  /**
   * Releases the parked gate so the workflow can record the decision behind it.
   * Writes nothing but the release mark and the annotations below, and only
   * once every refusal has passed — so the decision reaches the record by
   * exactly one path regardless of which surface released the gate. The one
   * write a refusal makes is settling a proposal whose gate has ended, since
   * nothing else can settle it anymore.
   *
   * The caller is expected to have been authorized already — the routes do it
   * declaratively, and the workflow re-checks the resumer behind the gate.
   */
  async releaseGate(
    id: string,
    {
      approved,
      actionInput,
      dismissReason,
      rationale,
      spaceId,
      request,
      fastResume,
    }: ReleaseGateParams
  ): Promise<Proposal> {
    const stored = await this.load(id, spaceId);
    const { proposal, seqNo, primaryTerm } = stored;

    // No gate to release. An approved action is resolved by the same workflow a
    // gate would have started; anything else is written here, synchronously.
    if (isGatelessProposal(proposal)) {
      const current = await this.settleStaleRelease(stored, spaceId, request);
      if (approved && current.proposal.actionWorkflowId !== undefined) {
        return this.releaseGatelessAction(current, {
          actionInput,
          rationale,
          spaceId,
          request,
          fastResume,
        });
      }
      return this.decideDirectly(current, {
        approved,
        dismissReason,
        rationale,
        request,
        fastResume,
      });
    }

    // Every refusal comes first, so a rejected release never leaves an
    // annotation behind. Ordering matters more than it looks: an annotation
    // written ahead of a conflict would leave a dismiss reason on a proposal
    // that was never dismissed, and a later approval would land on top of it.
    this.assertDecidable(proposal);

    // Refused without settling: the live gate expires the proposal itself at the
    // deadline, and settling here could race a decision released just before it.
    if (isPastDeadline(proposal, Date.now())) {
      throw new ProposalConflictError(`Proposal [${id}] passed its decision deadline`);
    }

    if (approved && actionInput !== undefined && !sameInput(actionInput, proposal.actionInput)) {
      throw new ProposalConflictError(
        `Proposal [${id}] was modified since it was rendered; re-read it before approving`
      );
    }

    const execution = await this.getGateExecution(proposal, spaceId, request);
    if (isTerminalStatus(execution.status)) {
      await this.settleOrphan(id, { executionId: execution.id, status: execution.status }, spaceId);
      throw new ProposalConflictError(
        `Proposal [${id}] can no longer be decided: ${gateEndedError(execution.status)}`
      );
    }
    if (execution.status !== ExecutionStatus.WAITING_FOR_INPUT || execution.finishedAt) {
      throw new ProposalConflictError(
        `Execution [${execution.id}] is not waiting for input (status: ${execution.status})`
      );
    }
    // The execution keeps reading as waiting until the resumed gate runs, so a
    // second release would get this far. Resolving the step before writing
    // refuses one whose gate another resumer already claimed, which would
    // otherwise bump the version the gate's own decision write is guarded by.
    const stepExecutionId = findWaitingGateStepId(execution.stepExecutions);
    if (stepExecutionId === undefined) {
      throw new ProposalConflictError(
        `Proposal [${id}] is already being decided: its gate has no unclaimed step waiting`
      );
    }

    const released = await this.markReleased(
      proposal,
      { dismissReason, rationale, fastResume },
      { seqNo, primaryTerm }
    );

    try {
      await this.resumeGate(execution.id, stepExecutionId, {
        spaceId,
        request,
        approved,
        fastResume,
      });
    } catch (error) {
      // Only a resume the engine turned away is undone, because it is the one
      // failure that proves the gate will never act on this release. Any other
      // leaves its outcome unknown, and lifting the mark under a resume that
      // did land would reopen the window it closes; a mark left standing only
      // holds revisions back until the proposal is decided or expires.
      if (isRefusedResume(error)) {
        await this.revertRelease(proposal, released);
      }
      throw error;
    }

    return stripRanks(released.proposal);
  }

  /**
   * Settles an undecided proposal as `aborted` and cancels the gate parked on it, for a caller
   * that knows it can no longer be applied. The write comes first, under the loaded sequence
   * number, so it and a concurrent release cannot both land. The cancel is best effort: a gate
   * left parked finds the proposal settled and ends at its deadline.
   */
  async abort(id: string, { rationale, spaceId, request }: AbortProposalParams): Promise<Proposal> {
    const stored = await this.load(id, spaceId);
    const { proposal } = stored;

    this.assertDecidable(proposal);
    this.assertNotReleased(proposal);
    // The live gate expires the proposal itself at the deadline.
    if (isPastDeadline(proposal, Date.now())) {
      throw new ProposalConflictError(`Proposal [${id}] passed its decision deadline`);
    }

    const aborted = await this.applyUpdate(stored, { id, status: 'aborted', rationale });
    reportProposalAborted(this.deps.analytics, this.deps.logger, aborted);

    const executionId = blankToUndefined(proposal.workflowExecutionId);
    if (executionId !== undefined) {
      try {
        await this.deps.getWorkflowsApi().cancelWorkflowExecution(executionId, spaceId, request);
      } catch (error) {
        this.deps.logger.warn(
          `Could not cancel gate execution [${executionId}] of aborted proposal [${id}]: ${error}`
        );
      }
    }

    return aborted;
  }

  /**
   * Writes the decision of a proposal no gate owns, through `applyUpdate()` so
   * that every decision — gated or not — passes the same guards: the valid
   * decision/status pairs, the terminal-status check and decision immutability.
   * One write, guarded by the sequence number the record was loaded under, so
   * two concurrent deciders resolve the way two concurrent revisions do: the
   * first lands, the second gets a {@link ProposalConflictError} the routes
   * turn into a 409.
   *
   * `no_action` under both decisions, because a gateless proposal carries
   * nothing to run: approving records that the analyst did it themselves.
   *
   * No `gateReleasedAt`: the mark exists to hold revisions back while an
   * asynchronous gate catches up with a decision already given, and this write
   * is the decision.
   *
   * The decider comes from the request, which is the same principal the gate
   * attributes today, since the gate runs as that request. Authorization is
   * the caller's, exactly as for every other method here.
   */
  private async decideDirectly(
    { proposal, seqNo, primaryTerm }: StoredProposal,
    {
      approved,
      dismissReason,
      rationale,
      request,
      fastResume,
    }: Pick<
      ReleaseGateParams,
      'approved' | 'dismissReason' | 'rationale' | 'request' | 'fastResume'
    >
  ): Promise<Proposal> {
    // Ahead of the write, so a refusal leaves no annotation behind, exactly as
    // on the gated path.
    this.assertDecidable(proposal);
    this.assertLiveRevision(proposal);
    this.assertNotReleased(proposal);

    return this.applyUpdate(
      { proposal, seqNo, primaryTerm },
      {
        id: proposal.id,
        decision: approved ? 'approved' : 'dismissed',
        status: 'no_action',
        decidedBy: await this.deps.resolveUser(request),
        decisionMode: 'manual',
        dismissReason,
        rationale,
      },
      { refresh: fastResume, request }
    );
  }

  /**
   * Approves a gateless proposal that carries an action by starting
   * `system-resolve-proposal` as the approver: the same workflow a gate starts
   * once it is answered, so the privilege check, the adoption of the live
   * revision, the decision write and the action all happen exactly as on the
   * gated path, and only that workflow writes the decision.
   *
   * The release mark is stamped first, under the loaded sequence number, so the
   * first approver wins and no revision can land before the decision does. The
   * mark is reverted if the run cannot be started, since nothing would ever
   * decide the proposal otherwise. The run is given the mark as `releasedAt`,
   * which is how `update` knows it until it is recorded. Once started, the
   * run's execution id is recorded so a run that ends without settling the
   * proposal is followed up on read (see `settleOrphans`).
   *
   * The decision lands asynchronously, as it does behind a gate: the returned
   * record is still undecided.
   */
  private async releaseGatelessAction(
    { proposal, seqNo, primaryTerm }: StoredProposal,
    {
      actionInput,
      rationale,
      spaceId,
      request,
      fastResume,
    }: Pick<ReleaseGateParams, 'actionInput' | 'rationale' | 'spaceId' | 'request' | 'fastResume'>
  ): Promise<Proposal> {
    const { id, actionWorkflowId } = proposal;
    this.assertDecidable(proposal);
    this.assertLiveRevision(proposal);
    this.assertNotReleased(proposal);
    if (actionInput !== undefined && !sameInput(actionInput, proposal.actionInput)) {
      throw new ProposalConflictError(
        `Proposal [${id}] was modified since it was rendered; re-read it before approving`
      );
    }
    // The resolve workflow reads a blank decider as an automatic approval, so
    // an approver it cannot name must not get as far as starting it.
    const username = (await this.deps.resolveUser(request))?.username;
    if (!username) {
      throw new ProposalForbiddenError(
        `Proposal [${id}] can only be approved by a user the decision can be attributed to`
      );
    }

    const released = await this.markReleased(
      proposal,
      { rationale, fastResume },
      { seqNo, primaryTerm }
    );

    let resolveExecutionId: string;
    try {
      ({ workflowExecutionId: resolveExecutionId } = await this.deps
        .getWorkflowsApi()
        .executeWorkflow({
          workflowId: RESOLVE_PROPOSAL_WORKFLOW_ID,
          spaceId,
          request,
          inputs: {
            proposalId: id,
            actionWorkflowId,
            approved: true,
            decidedBy: username,
            releasedAt: released.proposal.gateReleasedAt,
          },
          // Not `manual`, so the inputs reach the run as the literals validated here rather
          // than as expressions, and so `update` can tell this run from one a user started.
          triggeredBy: PROPOSALS_TRIGGER_SOURCE,
          waitForCompletion: false,
        }));
    } catch (error) {
      await this.revertRelease(proposal, released);
      throw error;
    }

    const recorded = await this.recordResolveExecution(released.proposal, resolveExecutionId);
    return stripRanks(recorded ?? released.proposal);
  }

  /**
   * Stores the resolve run an approval started. That run writes to the same
   * record and either write can land first: Task Manager can claim the run
   * before this write's refresh completes, and started from inside Task
   * Manager the run executes inline and has already finished. So this write is
   * reloaded and retried on a conflict, and `update()` re-applies the run's own
   * write when this is the only thing that landed under it.
   *
   * Best effort. A run that is not recorded here records itself with its first
   * write (see `update`); only a run that ends before writing anything is left
   * for the five-minute lift. Skipped once the mark is gone, since the run it
   * named has then ended and been followed up already, and once the run has
   * recorded itself.
   */
  private async recordResolveExecution(
    { id, spaceId, gateReleasedAt }: StoredProposalRecord,
    resolveExecutionId: string
  ): Promise<StoredProposalRecord | undefined> {
    let conflicted: WriteVersion | undefined;
    for (let attempt = 1; attempt <= RECORD_RESOLVE_EXECUTION_ATTEMPTS; attempt++) {
      try {
        const { proposal, ...version } = conflicted
          ? await this.loadNewerThan(id, spaceId, conflicted)
          : await this.load(id, spaceId);
        if (proposal.gateReleasedAt !== gateReleasedAt) {
          return undefined;
        }
        // The run recorded itself with its first write.
        if (proposal.resolveExecutionId !== undefined) {
          return proposal;
        }
        const recorded: StoredProposalRecord = { ...proposal, resolveExecutionId };
        const { id: _id, ...document } = recorded;
        conflicted = version;
        // Refreshed now rather than at the next refresh: a run write that loses to this one
        // waits for it to be searchable (see `loadNewerThan`), and a refresh interval can
        // outlast that wait.
        await this.writeDocument(id, document, version, { refresh: true });
        return recorded;
      } catch (error) {
        if (!(error instanceof ProposalWriteConflictError)) {
          this.deps.logger.warn(
            `Could not record resolve execution [${resolveExecutionId}] on proposal [${id}]: ${error}`
          );
          return undefined;
        }
      }
    }
    this.deps.logger.warn(
      `Could not record resolve execution [${resolveExecutionId}] on proposal [${id}]: ` +
        `it kept changing underneath ${RECORD_RESOLVE_EXECUTION_ATTEMPTS} attempts`
    );
    return undefined;
  }

  /**
   * A gateless proposal still carrying a release mark whose resolve run has
   * ended is settled before it is decided again, so an approver refused by
   * that run, or one whose run crashed, is not turned away by a mark nothing
   * will ever clear. Returns the record to decide.
   */
  private async settleStaleRelease(
    stored: StoredProposal,
    spaceId: string,
    request: KibanaRequest
  ): Promise<StoredProposal> {
    if (stored.proposal.gateReleasedAt === undefined) {
      return stored;
    }
    const [settled] = await this.settleOrphans([stripRanks(stored.proposal)], spaceId, request);
    return settled === undefined || settled.gateReleasedAt === stored.proposal.gateReleasedAt
      ? stored
      : this.load(stored.proposal.id, spaceId);
  }

  /**
   * A gateless proposal is decided on the revision it names. Behind a gate, a
   * decision on an older revision reaches the live one through the gate they
   * share; with no gate, it would land on a row nothing reads any more, and an
   * approval would start a run that refuses to decide the live one.
   */
  private assertLiveRevision(proposal: StoredProposalRecord): void {
    if (proposal.supersededBy !== undefined) {
      throw new ProposalConflictError(
        `Proposal [${proposal.id}] was superseded by [${proposal.supersededBy}]; decide its latest revision instead`
      );
    }
  }

  /**
   * A gateless proposal is released only by an approval that started its
   * resolve run. Until that run decides, a second approval would start a
   * second run, and a dismissal would race the first one's decision.
   */
  private assertNotReleased(proposal: StoredProposalRecord): void {
    if (proposal.gateReleasedAt !== undefined) {
      throw new ProposalConflictError(
        `Proposal [${proposal.id}] is already being decided: its approval is being resolved`
      );
    }
  }

  /**
   * Stamps `gateReleasedAt` and writes the decision's free-text annotations,
   * under the loaded sequence number, so this and a concurrent `revise()`
   * cannot both land: whichever writes second conflicts.
   *
   * The mark is what `revise()` refuses. The gate writes the decision only
   * after it has adopted the chain head, so without it a revision appended
   * between the resume and that write is the one the approval would execute.
   *
   * The annotations are here because `waitForApproval` reconstructs its resume
   * payload as `{ approved: approved === true }` and discards the rest — so a
   * dismiss reason or a rationale cannot reach the workflow through the gate.
   * The line is "the route annotates, the workflow decides". A dismissal
   * arriving through the platform's own resume API simply carries no reason,
   * which is fine because both fields are optional.
   *
   * A resume that fails ambiguously after this point leaves both behind on an
   * undecided proposal. That window cannot be closed without a transaction, and
   * it is the better trade: writing after the resume would race the workflow's
   * own decision write, losing the reason and reopening the revise window.
   */
  private async markReleased(
    proposal: StoredProposalRecord,
    {
      dismissReason,
      rationale,
      fastResume,
    }: Pick<ReleaseGateParams, 'dismissReason' | 'rationale' | 'fastResume'>,
    { seqNo, primaryTerm }: WriteVersion
  ): Promise<StoredProposal> {
    // Later than any mark a read lifted, even on an instance whose clock is
    // behind the one that stamped it: the UI tells a retry from the lifted
    // approval by comparing the two.
    const lifted = Date.parse(proposal.liftedGateReleasedAt ?? '');
    const releasedAt = Number.isNaN(lifted) ? Date.now() : Math.max(Date.now(), lifted + 1);
    const released: StoredProposalRecord = {
      ...proposal,
      gateReleasedAt: new Date(releasedAt).toISOString(),
      ...(dismissReason !== undefined ? { dismissReason } : {}),
      ...(rationale !== undefined ? { rationale } : {}),
    };
    const { id, ...document } = released;

    // Refreshed now rather than at the next refresh only when a person waits on the release: a
    // close releases many gates at once, and one scheduled refresh serves them all.
    const version = await this.writeDocument(
      id,
      document,
      { seqNo, primaryTerm },
      fastResume ? { refresh: true } : {}
    );

    return { proposal: released, ...version };
  }

  /**
   * Puts back the record a refused release replaced, so it can be revised again
   * and keeps no annotation for a decision that never happened. Guarded by the
   * release write's own sequence number, so a record that moved since is left
   * as it is. Best effort: the caller has to see the refused resume, not this.
   */
  private async revertRelease(
    { id, ...original }: StoredProposalRecord,
    { seqNo, primaryTerm }: WriteVersion
  ): Promise<void> {
    try {
      await this.writeDocument(id, original, { seqNo, primaryTerm });
    } catch (error) {
      if (error instanceof ProposalConflictError) {
        this.deps.logger.debug(`Proposal [${id}] moved before its release could be reverted`);
      } else {
        this.deps.logger.warn(
          `Could not revert the release of proposal [${id}] after it was refused: ${error}`
        );
      }
    }
  }

  /**
   * Called by the gate workflow to advance a proposal it owns. Two independent
   * guards, because the two axes settle independently: a status cannot leave a
   * terminal state, so a late `on-failure` handler firing after the action
   * succeeded cannot rewrite the outcome; and a decision cannot be overwritten,
   * so a second approver cannot reattribute the first one's call. Both live
   * here rather than in the workflow YAML so they hold for every caller.
   */
  async update(
    params: UpdateProposalParams,
    spaceId: string,
    caller: ProposalUpdateCaller,
    { linkActionExecution = false, unprivileged = false }: ProposalUpdateOptions = {}
  ): Promise<Proposal> {
    const stored = await this.load(params.id, spaceId);

    // This is the gate workflow's entry point, behind `proposals.updateProposal`
    // and `proposals.settleIncompleteProposal`, and any workflow can call the
    // latter without `manage_proposals`. A gateless proposal has no workflow to
    // advance it, so a write arriving here is addressed to the wrong record —
    // unless it comes from the resolve run its approval started. The direct
    // path writes through `applyUpdate` instead. A gated proposal is open to any
    // workflow that holds the privilege, such as one settling proposals an earlier
    // run raised; without it, only to its own gate.
    const isGateless = isGatelessProposal(stored.proposal);
    if (
      isGateless
        ? !isOwningResolveRun(stored.proposal, caller)
        : unprivileged && stored.proposal.workflowExecutionId !== caller.executionId
    ) {
      throw new ProposalConflictError(
        `Proposal [${params.id}] is not owned by this workflow execution, so it cannot update it`
      );
    }

    const actionExecutionId = linkActionExecution
      ? await this.findActionExecutionId(stored.proposal, params.status, caller, spaceId)
      : undefined;
    // The run's first write records it, so a run whose approval could not record
    // it is still followed up on read, and nothing else can pass for it after.
    const resolveExecutionId =
      isGateless && stored.proposal.resolveExecutionId === undefined
        ? caller.executionId
        : undefined;
    const update = { ...params, actionExecutionId, resolveExecutionId };
    // A workflow cannot tell whether anyone waits on its write, so a decision a person made counts,
    // along with every update after it: people decide far less often than a Worker auto-approves.
    const refresh =
      (params.decision !== undefined ? params.decisionMode : stored.proposal.decisionMode) ===
      'manual';
    try {
      return await this.applyUpdate(stored, update, { refresh, request: caller.request });
    } catch (error) {
      if (
        !(error instanceof ProposalWriteConflictError) ||
        !isReleasedGatelessAction(stored.proposal)
      ) {
        throw error;
      }
      // The approval that started this run records the run on the proposal
      // once it has started, and that write can land between this load and
      // this write. It changes nothing the guards read, so the update is
      // re-applied to the record it produced, provided it recorded this run;
      // any other change still conflicts.
      const current = await this.loadNewerThan(params.id, spaceId, stored);
      if (
        !isOnlyResolveExecutionRecorded(stored.proposal, current.proposal) ||
        !isOwningResolveRun(current.proposal, caller)
      ) {
        throw error;
      }
      return this.applyUpdate(current, update, { refresh, request: caller.request });
    }
  }

  /**
   * The action workflow run started by `caller`, if this update settles one. The resolve run
   * executes the action as a direct child, so it is the newest child of that run whose workflow
   * is the proposal's action. Best-effort: an unreadable run only costs the link, so it is logged
   * rather than failing a settle the action has already earned.
   */
  private async findActionExecutionId(
    proposal: Proposal,
    status: ProposalStatus | undefined,
    caller: ProposalUpdateCaller,
    spaceId: string
  ): Promise<string | undefined> {
    const { actionWorkflowId, actionExecutionId } = proposal;
    if (
      !actionWorkflowId ||
      actionExecutionId !== undefined ||
      (status !== 'succeeded' && status !== 'failed')
    ) {
      return undefined;
    }
    try {
      const children = await this.deps
        .getWorkflowsApi()
        .getChildWorkflowExecutions(caller.executionId, spaceId, caller.request);
      return children.filter(({ workflowId }) => workflowId === actionWorkflowId).at(-1)
        ?.executionId;
    } catch (error) {
      this.deps.logger.warn(
        `Could not resolve the action execution for proposal [${proposal.id}]: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      return undefined;
    }
  }

  /** `update` against a record already loaded, written under that load's sequence number. */
  private async applyUpdate(
    { proposal, seqNo, primaryTerm }: StoredProposal,
    params: UpdateProposalParams & { actionExecutionId?: string; resolveExecutionId?: string },
    {
      refresh = false,
      request,
    }: {
      refresh?: boolean;
      /** Writes the decision's note in the conversation; only a write that decides needs it. */
      request?: KibanaRequest;
    } = {}
  ): Promise<Proposal> {
    const { id } = params;

    // The status vocabulary admits `superseded`, but it is only correct alongside
    // the successor that replaced the row, which only `revise()` establishes.
    if (params.status === 'superseded') {
      throw new ProposalConflictError(
        `Proposal [${id}] cannot be moved to superseded: only revise() establishes that ` +
          `status, together with the successor it points at`
      );
    }

    // Re-writing the same terminal status is allowed, so a settled proposal
    // stays idempotent: the workflow's failure handler writes `failed` onto a
    // record the loop may have already failed, and refusing that would replace
    // the real error with a conflict about recording it.
    if (
      params.status !== undefined &&
      params.status !== proposal.status &&
      isTerminal(proposal.status)
    ) {
      throw new ProposalConflictError(
        `Proposal [${id}] already settled as ${proposal.status} and cannot be moved to ${params.status}`
      );
    }
    if (params.decision !== undefined && proposal.decision !== undefined) {
      throw new ProposalConflictError(
        `Proposal [${id}] was already decided as ${proposal.decision}`
      );
    }

    const decision = params.decision ?? proposal.decision;
    const status = params.status ?? proposal.status;
    assertValidPair(id, decision, status);

    /**
     * Stamped the moment the proposal stops awaiting, by either route: a human
     * deciding, or the workflow settling it without one. Server-derived rather
     * than a parameter, so the recorded moment is always the moment it was
     * written, and write-once so a later annotation cannot move it.
     *
     * The second half is what `chartsSummary` needs: it reads `decidedAt` as the
     * "closed" event, and a proposal the workflow terminated early — a
     * malfunction settling it `aborted` while its deadline is still in the
     * future — would otherwise read as open until that deadline arrived.
     */
    const settledAt =
      proposal.decidedAt ??
      (params.decision !== undefined || isTerminal(status) ? new Date().toISOString() : undefined);

    const updated: StoredProposalRecord = {
      ...proposal,
      status,
      decision,
      ...(settledAt !== undefined ? { decidedAt: settledAt } : {}),
      ...(params.decision !== undefined
        ? {
            decidedBy: params.decidedBy ?? proposal.decidedBy,
            decisionMode: params.decisionMode,
          }
        : {}),
      ...(params.dismissReason !== undefined ? { dismissReason: params.dismissReason } : {}),
      ...(params.rationale !== undefined ? { rationale: params.rationale } : {}),
      ...(params.executionError !== undefined ? { executionError: params.executionError } : {}),
      ...(params.actionExecutionId !== undefined
        ? { actionExecutionId: params.actionExecutionId }
        : {}),
      ...(params.resolveExecutionId !== undefined
        ? { resolveExecutionId: params.resolveExecutionId }
        : {}),
    };
    const { id: _id, ...document } = updated;

    // Refreshed now rather than at the next refresh only when a person waits on the outcome.
    await this.writeDocument(
      id,
      document,
      { seqNo, primaryTerm },
      refresh ? { refresh: true } : {}
    );

    // The one place a decision is recorded, whichever route reached it: the gate workflow's
    // update step, or a gateless proposal decided directly. Reported only after the write
    // landed, so a refused or conflicting decision is never counted.
    if (params.decision !== undefined) {
      reportProposalDecided(this.deps.analytics, this.deps.logger, updated);
      const outcome = getProposalDecisionOutcome(updated);
      if (request !== undefined && outcome !== undefined) {
        await this.recordDecisionInConversation(updated, outcome, request);
      }
    }

    return stripRanks(updated);
  }

  /**
   * Creates a fresh proposal for the same subject and marks the original as
   * superseded by it, so a failed action can be re-offered to a human without
   * reusing a record that already settled as `failed`.
   *
   * `createdAt` and `expiresAt` are inherited rather than restarted. The
   * deadline is the analyst's, not the attempt's: letting each retry reset it
   * would make a chain of failures outlive any deadline the queue ever showed.
   * Inheriting `createdAt` keeps the chain sorting where the original sat.
   *
   * `workflowExecutionId` is the original's, because the gate execution is
   * still running and parked — approving the clone resumes that same execution.
   *
   * Refuses when the conversation was deleted meanwhile.
   */
  async clone(
    { id, executionError }: CloneProposalParams,
    spaceId: string,
    request: KibanaRequest
  ): Promise<string> {
    const { proposal, seqNo, primaryTerm } = await this.load(id, spaceId);

    if (isGatelessProposal(proposal)) {
      throw new ProposalConflictError(
        `Proposal [${id}] cannot be cloned: it has no gate execution to re-offer it through`
      );
    }

    // Asserted here rather than left to the caller, because this is reachable
    // as a registered step: any workflow could otherwise re-open a succeeded
    // or dismissed proposal as `pending` and hide the real one behind
    // `supersededBy`. A failed action is the only thing there is to re-offer.
    if (proposal.decision !== 'approved' || proposal.status !== 'failed') {
      throw new ProposalConflictError(
        `Proposal [${id}] cannot be cloned: only an approved proposal whose action failed can be ` +
          `re-offered, and this one is ${proposal.decision ?? 'undecided'}/${proposal.status}`
      );
    }

    if (proposal.supersededBy !== undefined) {
      // Overwriting the pointer would orphan the first clone: it would stay
      // live and undecided with nothing referring to it.
      throw new ProposalConflictError(
        `Proposal [${id}] was already superseded by ${proposal.supersededBy}`
      );
    }

    const { id: _id, ...original } = proposal;

    // What the predecessor will carry once the supersession write below lands,
    // resolved here so both documents agree on it.
    const failure = executionError ?? original.executionError;

    if (!(await this.deps.conversationExists(proposal.conversationId))) {
      throw new ProposalConflictError(
        `Proposal [${id}] was not re-offered: its conversation was deleted. ` +
          `The action failed: ${failure ?? 'no error recorded'}`
      );
    }

    const cloneId = uuidv4();

    const document: ProposalDocument = {
      ...original,
      status: 'pending',
      decision: undefined,
      supersededBy: undefined,
      decidedBy: undefined,
      decidedAt: undefined,
      decisionMode: undefined,
      dismissReason: undefined,
      rationale: undefined,
      executionError: undefined,
      // The retry has not run yet; the original keeps the link to the run that failed.
      actionExecutionId: undefined,
      // The original was released to reach `failed`, and inheriting the mark
      // would refuse every revision of the retry for good.
      gateReleasedAt: undefined,
      // Why the attempt this one re-offers failed. Denormalised from the
      // predecessor so the queue can say so from the row it already has.
      previousExecutionError: failure,
    };

    // The clone is created before the original is marked, deliberately. The
    // two writes cannot be atomic, and if the second one loses its race the
    // queue shows both records — whereas marking first would leave a pointer
    // to a clone that does not exist, hiding the original behind
    // `excludeSuperseded` with nothing live in its place.
    await this.deps.storage.index({ id: cloneId, document, op_type: 'create' });

    // Allowed even though the original sits at a terminal status: only status
    // transitions and the decision are guarded, and neither moves here.
    const superseded: ProposalDocument = {
      ...original,
      supersededBy: cloneId,
      ...(failure !== undefined ? { executionError: failure } : {}),
    };

    await this.writeDocument(id, superseded, { seqNo, primaryTerm });

    await this.attachToConversation(cloneId, document.conversationId, document.title, request);

    return cloneId;
  }

  /**
   * Re-offers a marked-applied to-do after a mistaken mark: appends a pending,
   * gateless successor and points the original at it. The original keeps its
   * decision (immutable). To-dos only — an action that ran cannot be un-run.
   *
   * Written the way `revise()` writes a revision: the successor is indexed
   * already linked, then the original is marked under the sequence number this
   * call loaded. Concurrent reopens therefore leave exactly one successor —
   * the loser's link write conflicts and it deletes the row it created. The
   * successor is gateless even when the original is a gated to-do predating
   * this path, because nothing waits on a to-do either way.
   */
  async reopen(
    id: string,
    spaceId: string,
    request: KibanaRequest
  ): Promise<{ proposalId: string }> {
    const { proposal, seqNo, primaryTerm } = await this.load(id, spaceId);

    if (!isTodoProposal(proposal)) {
      throw new ProposalConflictError(
        `Proposal [${id}] is not a to-do, and only a to-do proposal can be marked as not applied`
      );
    }
    if (proposal.decision !== 'approved' || proposal.status !== 'no_action') {
      throw new ProposalConflictError(
        `Proposal [${id}] was not marked as applied: it is ${proposal.decision ?? 'undecided'}/${
          proposal.status
        }`
      );
    }
    if (proposal.supersededBy !== undefined) {
      throw new ProposalConflictError(
        `Proposal [${id}] was already superseded by ${proposal.supersededBy}`
      );
    }

    const successorId = uuidv4();
    const { id: _id, ...original } = proposal;

    const document: ProposalDocument = {
      ...original,
      // Stamped with the reopen rather than inherited, as the gate's create step
      // used to: the successor is offered now, by whoever took the mark back, and
      // nothing else on either row records that. It therefore moves to the top of
      // a newest-first list, which is where a freshly re-offered to-do belongs.
      createdAt: new Date().toISOString(),
      createdBy: await this.deps.resolveUser(request),
      // Gateless whatever the original was: a to-do runs nothing, so there is
      // no execution to park and no deadline anyone would settle.
      gate: 'none',
      workflowExecutionId: undefined,
      expiresAt: undefined,
      gateReleasedAt: undefined,
      rootProposalId: original.rootProposalId,
      supersedes: id,
      revision: original.revision + 1,
      supersededBy: undefined,
      status: 'pending',
      decision: undefined,
      decidedBy: undefined,
      decidedAt: undefined,
      decisionMode: undefined,
      dismissReason: undefined,
      rationale: undefined,
      executionError: undefined,
    };

    // Created before the original is marked, the ordering `revise()` and
    // `clone()` use: a lost second write shows both rows rather than a pointer
    // to a successor that does not exist.
    await this.deps.storage.index({ id: successorId, document, op_type: 'create' });

    try {
      await this.writeDocument(
        id,
        { ...original, supersededBy: successorId },
        { seqNo, primaryTerm }
      );
    } catch (error) {
      // Only a conflict is compensated for: it is the one failure that proves
      // the mark did not apply, so this successor is unreachable and a
      // concurrent reopen's is the live one. Any other error leaves the
      // outcome unknown, and deleting could orphan a mark that did land.
      if (error instanceof ProposalConflictError) {
        await this.retireOrphanRevision(successorId);
      }
      throw error;
    }

    // Only once the link landed, so the card never points at a row the chain
    // disowned.
    await this.attachToConversation(successorId, document.conversationId, document.title, request);

    reportProposalReopened(this.deps.analytics, this.deps.logger, {
      proposal,
      successorId,
    });

    // Attributed to whoever took the mark back, who is also the successor's creator.
    await this.recordDecisionInConversation(
      { ...proposal, decidedBy: document.createdBy, decisionMode: 'manual' },
      'reopened',
      request
    );

    return { proposalId: successorId };
  }

  /**
   * Appends a revision carrying the caller's overrides and retires the addressed
   * proposal.
   *
   * `createdAt`, `expiresAt` and `workflowExecutionId` are inherited rather than
   * restarted — the deadline and the gate execution belong to the chain, not to
   * any single revision — mirroring `clone()`'s inheritance of the same fields.
   */
  async revise(
    { id, title, comment, actionInput, impact, confidence }: ReviseProposalParams,
    spaceId: string,
    request: KibanaRequest
  ): Promise<{ proposalId: string; revision: number }> {
    const { proposal, seqNo, primaryTerm } = await this.load(id, spaceId);

    // Only the live revision may be revised: anything decided, settled or already
    // superseded is not the head, and revising it would fork the chain.
    if (proposal.decision !== undefined) {
      throw new ProposalConflictError(
        `Proposal [${id}] was already decided as ${proposal.decision} and cannot be revised`
      );
    }
    // Released but not yet decided: the gate adopts the chain head before it
    // writes the decision, so a revision appended now would be the one executed
    // under an approval given to this one.
    if (proposal.gateReleasedAt !== undefined) {
      throw new ProposalConflictError(`Proposal [${id}] is being decided and cannot be revised`);
    }
    if (proposal.status !== 'pending') {
      throw new ProposalConflictError(
        `Proposal [${id}] has settled as ${proposal.status} and cannot be revised`
      );
    }
    if (proposal.supersededBy !== undefined) {
      // Overwriting the pointer would fork the chain: two rows would claim to
      // be the latest revision, with nothing to say which one actually is.
      throw new ProposalConflictError(
        `Proposal [${id}] was already superseded by ${proposal.supersededBy}`
      );
    }
    const { id: _id, ...original } = proposal;

    // The override is merged over the predecessor's input and the merged object is
    // what gets validated: the action's contract describes the whole input, so
    // changing one key must not silently drop the other required ones.
    const mergedActionInput =
      actionInput === undefined
        ? original.actionInput
        : { ...original.actionInput, ...actionInput };

    if (mergedActionInput !== undefined && original.actionWorkflowId !== undefined) {
      await this.resolveAndValidateAction(
        original.actionWorkflowId,
        mergedActionInput,
        spaceId,
        request
      );
    }

    // Resolved once, so the enums and the ranks derived from them cannot drift.
    const nextImpact = impact ?? original.impact;
    const nextConfidence = confidence ?? original.confidence;
    // Only a real override replaces the predecessor's: a blank would strip the
    // proposal of the name `create()` resolved for it.
    const nextTitle = blankToUndefined(title);

    const revisionId = uuidv4();
    const { rootProposalId } = original;
    const revision = original.revision + 1;

    const document: ProposalDocument = {
      ...original,
      rootProposalId,
      supersedes: id,
      revision,
      supersededBy: undefined,
      status: 'pending',
      decision: undefined,
      decidedBy: undefined,
      decidedAt: undefined,
      decisionMode: undefined,
      dismissReason: undefined,
      rationale: undefined,
      executionError: undefined,
      gateReleasedAt: undefined,
      // `previousExecutionError` rides along with the spread untouched: a
      // revision corrects a proposal, it does not run anything, so the last
      // attempt to fail is still the one the predecessor was re-offered for.
      ...(nextTitle !== undefined ? { title: nextTitle } : {}),
      ...(comment !== undefined ? { comment } : {}),
      ...(mergedActionInput !== undefined ? { actionInput: mergedActionInput } : {}),
      impact: nextImpact,
      confidence: nextConfidence,
      // Recomputed from the final enums rather than inherited with the rest of
      // the document: the queue sorts on these mirrors, so a revision that
      // changes the rating but keeps the predecessor's rank would show one
      // impact and queue as another.
      ...toSortRanks({ impact: nextImpact, confidence: nextConfidence }),
    };

    // The new revision is created before the predecessor is marked,
    // deliberately — the same ordering `clone()` uses and for the same
    // reason: if the second write loses its race, the queue shows both
    // records rather than a pointer to a revision that does not exist.
    await this.deps.storage.index({ id: revisionId, document, op_type: 'create' });

    const superseded: ProposalDocument = {
      ...original,
      status: 'superseded',
      supersededBy: revisionId,
    };

    try {
      await this.writeDocument(id, superseded, { seqNo, primaryTerm });
    } catch (error) {
      // The create above already landed and nothing points at it. A concurrent
      // revision that won the predecessor's sequence-number race would
      // otherwise leave this row live and unreachable, giving the chain two
      // heads that `getLatestRevision` and the queue could pick between
      // nondeterministically. Only a conflict is compensated for: it is the
      // one failure that proves the predecessor write did not apply, whereas
      // any other error leaves its outcome unknown, and deleting this row
      // could orphan the predecessor's pointer instead.
      if (error instanceof ProposalConflictError) {
        await this.retireOrphanRevision(revisionId);
      }
      throw error;
    }

    await this.attachToConversation(revisionId, document.conversationId, document.title, request);

    return { proposalId: revisionId, revision };
  }

  /**
   * Removes a revision whose link write lost its race. Best-effort: the
   * original failure is what the caller has to see, so a cleanup failure is
   * logged rather than replacing it.
   */
  private async retireOrphanRevision(revisionId: string): Promise<void> {
    try {
      await this.deps.storage.delete({ id: revisionId });
    } catch (error) {
      this.deps.logger.warn(
        `Failed to retire orphaned revision [${revisionId}] after a lost race: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }

  /**
   * The proposal a gate workflow execution created, or undefined while its create step has not
   * run yet. Revisions inherit the execution id, so the original (revision 1) is the one returned.
   */
  async findByWorkflowExecutionId(
    workflowExecutionId: string,
    spaceId: string
  ): Promise<Proposal | undefined> {
    if (blankToUndefined(workflowExecutionId) === undefined) {
      return undefined;
    }
    const response = await this.deps.storage.search({
      track_total_hits: false,
      size: 1,
      query: {
        bool: { filter: [{ term: { workflowExecutionId } }, { term: { spaceId } }] },
      },
      sort: [{ createdAt: { order: 'asc' } }],
    });
    const hit = response.hits.hits[0];
    return hit?._source && hit._id !== undefined
      ? toProposal(hit._id, hit._source as ProposalDocument)
      : undefined;
  }

  /**
   * Proposals awaiting a decision per conversation (pending, not superseded, deadline not passed),
   * in one aggregation. Conversations without any are absent from the map.
   */
  async countPendingByConversationIds(
    conversationIds: string[],
    spaceId: string
  ): Promise<Map<string, number>> {
    const ids = [...new Set(conversationIds.filter((id) => blankToUndefined(id) !== undefined))];
    if (ids.length === 0) {
      return new Map();
    }
    const response = await this.deps.storage.search({
      track_total_hits: false,
      size: 0,
      query: {
        bool: {
          filter: [
            ...toFilterClauses(
              {
                status: 'pending',
                excludeSuperseded: true,
                // Past its deadline a proposal awaits no decision, even before the gate settles it.
                excludeExpired: true,
              },
              spaceId
            ),
            { terms: { conversationId: ids } },
          ],
        },
      },
      aggs: {
        by_conversation: { terms: { field: 'conversationId', size: ids.length } },
      },
    });
    const buckets = response.aggregations?.by_conversation.buckets ?? [];
    return new Map(buckets.map(({ key, doc_count: count }) => [String(key), count]));
  }

  /**
   * Proposals matching the filters per conversation, in one aggregation. Conversations without
   * any are absent from the map.
   */
  async countByConversation(
    filters: ProposalFilters & { decidedWithinHours?: number } & InProcessProposalFilters,
    spaceId: string,
    size: number
  ): Promise<Map<string, number>> {
    const response = await this.deps.storage.search({
      track_total_hits: false,
      size: 0,
      query: { bool: { filter: toFilterClauses(filters, spaceId) } },
      aggs: {
        by_conversation: { terms: { field: 'conversationId', size } },
      },
    });
    const buckets = response.aggregations?.by_conversation.buckets ?? [];
    return new Map(buckets.map(({ key, doc_count: count }) => [String(key), count]));
  }

  /**
   * Deletes the undecided proposals of a conversation that no longer exists. The gate executions
   * still parked on a pending proposal are cancelled first, so they do not idle until their
   * deadline. Decided proposals are kept as history, and a kept proposal that pointed at a deleted
   * successor is repointed to the surviving successor further down its chain, or has the pointer
   * cleared when none survives. A revision chain whose approval is still resolving (a row
   * with `gateReleasedAt` but no decision yet) is kept whole: the gate and the resolver look a
   * chain up by any of its revisions, so the approved action still runs and records its decision.
   */
  async deleteByConversation(
    conversationId: string,
    spaceId: string,
    request: KibanaRequest
  ): Promise<void> {
    const keptRootIds = await this.findKeptRootIds(conversationId, spaceId);
    const successorsById = await this.findSuccessors(conversationId, spaceId);
    await this.cancelParkedGates(conversationId, spaceId, keptRootIds, request);
    const { failures } = await this.deps.esClient.deleteByQuery({
      index: PROPOSALS_INDEX_NAME,
      query: {
        bool: {
          filter: [{ term: { spaceId } }, { term: { conversationId } }],
          must_not: [
            { exists: { field: 'decision' } },
            { exists: { field: 'gateReleasedAt' } },
            { terms: { rootProposalId: keptRootIds } },
          ],
        },
      },
      conflicts: 'proceed',
      ignore_unavailable: true,
      refresh: true,
    });
    if (failures?.length) {
      this.deps.logger.warn(
        `Could not delete ${failures.length} proposal(s) of deleted conversation [${conversationId}]`
      );
    }
    await this.repointDeletedSuccessors(conversationId, spaceId, successorsById);
  }

  /** The roots of the conversation's revision chains with an approval still resolving. */
  private async findKeptRootIds(conversationId: string, spaceId: string): Promise<string[]> {
    const rootIds = new Set<string>();
    const proposals = this.deps.esClient.helpers.scrollDocuments<
      Pick<ProposalDocument, 'rootProposalId'>
    >({
      index: PROPOSALS_INDEX_NAME,
      ignore_unavailable: true,
      _source: ['rootProposalId'],
      query: {
        bool: {
          filter: [
            { term: { spaceId } },
            { term: { conversationId } },
            { exists: { field: 'gateReleasedAt' } },
          ],
          must_not: [{ exists: { field: 'decision' } }],
        },
      },
    });
    for await (const { rootProposalId } of proposals) {
      const rootId = blankToUndefined(rootProposalId);
      if (rootId !== undefined) {
        rootIds.add(rootId);
      }
    }
    return [...rootIds];
  }

  /**
   * Best-effort: maps each proposal of the conversation to its direct successor. Read before the
   * delete, so the links through the proposals about to be deleted can still be followed.
   */
  private async findSuccessors(
    conversationId: string,
    spaceId: string
  ): Promise<Map<string, string>> {
    const successorsById = new Map<string, string>();
    try {
      const pages = this.deps.esClient.helpers.scrollSearch<Pick<ProposalDocument, 'supersededBy'>>(
        {
          index: PROPOSALS_INDEX_NAME,
          ignore_unavailable: true,
          _source: ['supersededBy'],
          query: {
            bool: {
              filter: [
                { term: { spaceId } },
                { term: { conversationId } },
                { exists: { field: 'supersededBy' } },
              ],
            },
          },
        }
      );
      for await (const { body } of pages) {
        for (const { _id: id, _source: source } of body.hits.hits) {
          const successorId = blankToUndefined(source?.supersededBy);
          if (id !== undefined && successorId !== undefined) {
            successorsById.set(id, successorId);
          }
        }
      }
    } catch (error) {
      this.deps.logger.warn(
        `Could not look up the successors of conversation [${conversationId}]: ${error}`
      );
      successorsById.clear();
    }
    return successorsById;
  }

  /**
   * Best-effort: fixes the `supersededBy` of the kept proposals whose successor was deleted. The
   * pointer moves to the first surviving proposal further down the chain (retry, revise, approve,
   * delete the undecided retry), and is only removed when no proposal of the chain survives.
   */
  private async repointDeletedSuccessors(
    conversationId: string,
    spaceId: string,
    successorsById: Map<string, string>
  ): Promise<void> {
    if (successorsById.size === 0) {
      return;
    }
    try {
      const { docs } = await this.deps.esClient.mget({
        index: PROPOSALS_INDEX_NAME,
        ids: [...new Set(successorsById.values())],
        _source: false,
      });
      const missing = new Set(
        docs.filter((doc) => 'found' in doc && !doc.found).map(({ _id: id }) => id)
      );
      if (missing.size === 0) {
        return;
      }

      const survivingSuccessor = (successorId: string): string | undefined => {
        const visited = new Set<string>();
        let current: string | undefined = successorId;
        while (current !== undefined && missing.has(current) && !visited.has(current)) {
          visited.add(current);
          current = successorsById.get(current);
        }
        return current !== undefined && !missing.has(current) ? current : undefined;
      };

      // `undefined` collects the proposals left without any surviving successor.
      const idsBySuccessor = new Map<string | undefined, string[]>();
      for (const [id, successorId] of successorsById) {
        if (!missing.has(successorId)) {
          continue;
        }
        const survivor = survivingSuccessor(successorId);
        idsBySuccessor.set(survivor, [...(idsBySuccessor.get(survivor) ?? []), id]);
      }

      await asyncMapWithLimit([...idsBySuccessor], 10, async ([survivor, ids]) => {
        await this.deps.esClient.updateByQuery({
          index: PROPOSALS_INDEX_NAME,
          query: { bool: { filter: [{ term: { spaceId } }, { ids: { values: ids } }] } },
          script:
            survivor === undefined
              ? { source: "ctx._source.remove('supersededBy')", lang: 'painless' }
              : {
                  source: 'ctx._source.supersededBy = params.successorId',
                  lang: 'painless',
                  params: { successorId: survivor },
                },
          conflicts: 'proceed',
          refresh: true,
        });
      });
    } catch (error) {
      this.deps.logger.warn(
        `Could not repoint the deleted successors of conversation [${conversationId}]: ${error}`
      );
    }
  }

  /**
   * Best-effort: cancels the gate execution of each pending proposal of the conversation outside
   * the chains with an approval still resolving.
   */
  private async cancelParkedGates(
    conversationId: string,
    spaceId: string,
    keptRootIds: string[],
    request: KibanaRequest
  ): Promise<void> {
    const executionIds = new Set<string>();
    try {
      const proposals = this.deps.esClient.helpers.scrollDocuments<
        Pick<ProposalDocument, 'workflowExecutionId'>
      >({
        index: PROPOSALS_INDEX_NAME,
        ignore_unavailable: true,
        _source: ['workflowExecutionId'],
        query: {
          bool: {
            filter: [
              { term: { spaceId } },
              { term: { conversationId } },
              { term: { status: 'pending' } },
              { exists: { field: 'workflowExecutionId' } },
            ],
            must_not: [
              { exists: { field: 'gateReleasedAt' } },
              { terms: { rootProposalId: keptRootIds } },
            ],
          },
        },
      });
      for await (const { workflowExecutionId } of proposals) {
        const executionId = blankToUndefined(workflowExecutionId);
        if (executionId !== undefined) {
          executionIds.add(executionId);
        }
      }
    } catch (error) {
      this.deps.logger.warn(
        `Could not look up the gate executions of deleted conversation [${conversationId}]: ${error}`
      );
      return;
    }

    await asyncMapWithLimit([...executionIds], 10, async (executionId) => {
      try {
        // Cleanup of the caller's own deleted data, intentionally not gated on the Workflows
        // cancel sub-feature privilege: it reaches only the gates of this conversation's pending,
        // unreleased proposals outside the resolving chains, which this same call then deletes.
        await this.deps.getWorkflowsApi().cancelWorkflowExecution(executionId, spaceId, request);
      } catch (error) {
        this.deps.logger.warn(
          `Could not cancel gate execution [${executionId}] of deleted conversation [${conversationId}]: ${error}`
        );
      }
    });
  }

  /** Resolves any proposal in a revision chain to its live revision using the root ID. */
  async getLatestRevision(
    id: string,
    spaceId: string
  ): Promise<{
    proposalId: string;
    revision: number;
    status: ProposalStatus;
    decision: ProposalDecision | undefined;
    /**
     * The live revision's action input, so a caller that resolves the head
     * before executing can run the parameters the analyst actually approved.
     * A revision that corrected `actionInput` would otherwise leave the
     * original's stale parameters in whatever the caller captured earlier.
     */
    actionInput: Record<string, unknown> | undefined;
  }> {
    const { proposal } = await this.load(id, spaceId);

    const { rootProposalId } = proposal;

    const response = await this.deps.storage.search({
      track_total_hits: false,
      size: 1,
      query: {
        bool: {
          filter: [{ term: { rootProposalId } }, { term: { spaceId } }],
          must_not: [{ exists: { field: 'supersededBy' } }],
        },
      },
      // A released revision wins. A revision that lost its race to the release
      // stays live until its cleanup lands, and an unsorted read could adopt it.
      // `revise()` refuses a released row, so at most one live row in a chain
      // carries the mark, and it is the revision the approver answered.
      sort: [{ gateReleasedAt: { order: 'desc', missing: '_last', unmapped_type: 'date' } }],
    });

    const hit = response.hits.hits[0];
    if (!hit?._source || hit._id === undefined) {
      // Should be unreachable: every chain has exactly one live revision by
      // construction. Falls back to the proposal that was asked about rather
      // than throwing, so a storage inconsistency degrades to "trust the
      // caller's id" instead of failing the gate outright.
      return {
        proposalId: proposal.id,
        revision: proposal.revision,
        status: proposal.status,
        decision: proposal.decision,
        actionInput: proposal.actionInput,
      };
    }

    const source = hit._source as ProposalDocument;
    return {
      proposalId: hit._id,
      revision: source.revision,
      status: source.status,
      decision: source.decision,
      actionInput: source.actionInput,
    };
  }

  /**
   * The live revision of every chain rooted at one of `rootProposalIds`, read in one search and
   * keyed by root id. A root with no live revision is absent rather than an error, and so is one
   * whose live revision `filters` excludes.
   *
   * Returns every head or throws {@link ProposalLookupTruncatedError}: a caller that reads a
   * missing chain as free would create a duplicate.
   */
  async getLatestRevisions(
    rootProposalIds: string[],
    spaceId: string,
    filters: Partial<Pick<ProposalFilters, 'origin' | 'excludeExpired'>> = {}
  ): Promise<Map<string, Proposal>> {
    const ids = [...new Set(rootProposalIds.filter((id) => blankToUndefined(id) !== undefined))];
    if (ids.length === 0) {
      return new Map();
    }
    if (ids.length > MAX_LATEST_REVISIONS) {
      throw new ProposalLookupTruncatedError(
        `Cannot read ${ids.length} proposal chains in one lookup: the limit is ${MAX_LATEST_REVISIONS}`
      );
    }

    const response = await this.deps.storage.search({
      track_total_hits: true,
      size: MAX_LATEST_REVISIONS,
      // A failed shard would otherwise drop its heads from both the hits and the total.
      allow_partial_search_results: false,
      query: {
        bool: {
          filter: [
            ...toFilterClauses(
              { excludeExpired: false, ...filters, excludeSuperseded: true },
              spaceId
            ),
            { terms: { rootProposalId: ids } },
          ],
        },
      },
      // A chain caught between the two writes of a revision has two live rows. The released one
      // wins, for the reason `getLatestRevision` gives; otherwise the later revision, which is the
      // one the chain settles on once its predecessor is marked. A retry keeps its original's
      // revision, so between the two writes of `clone()` only the release orders them.
      sort: [
        { gateReleasedAt: { order: 'desc', missing: '_last', unmapped_type: 'date' } },
        { revision: { order: 'desc' } },
      ],
    });

    const { hits, total } = response.hits;
    if (total.value > hits.length) {
      throw new ProposalLookupTruncatedError(
        `The lookup matched ${total.value} live revisions but returned ${hits.length}`
      );
    }

    const heads = new Map<string, Proposal>();
    for (const hit of hits) {
      if (hit._id !== undefined && !heads.has(hit._source.rootProposalId)) {
        heads.set(hit._source.rootProposalId, toProposal(hit._id, hit._source));
      }
    }
    return heads;
  }

  /**
   * Reads the action workflow's self-declared metadata from `consts.actionMetadata`.
   * Resolved on read so a catalog change is picked up rather than baked into
   * every historical proposal.
   */
  async resolveActionMetadata(
    actionWorkflowId: string,
    spaceId: string,
    request: KibanaRequest
  ): Promise<ActionMetadata | undefined> {
    const definition = await this.fetchActionDefinition(actionWorkflowId, spaceId, request);
    return definition && this.readActionMetadata(actionWorkflowId, definition);
  }

  /**
   * Refuses an action a proposal could never run: a workflow that cannot be read in the space,
   * is disabled, is not an action workflow (no valid `consts.actionMetadata`), or does not
   * accept `actionInput` on its manual trigger. For a caller that starts the gate workflow and
   * would otherwise only see the gate fail after it answered, and for a gateless proposal, which
   * has no gate to fail. Returns the action's metadata.
   */
  async assertActionProposable(
    actionWorkflowId: string,
    actionInput: Record<string, unknown> | undefined,
    spaceId: string,
    request: KibanaRequest
  ): Promise<ActionMetadata> {
    const workflow = await this.fetchActionWorkflow(actionWorkflowId, spaceId, request);
    const definition = workflow?.definition as ActionWorkflowDefinition | null | undefined;
    if (!workflow || !definition) {
      throw new ProposalInvalidActionInputError(
        `Action workflow [${actionWorkflowId}] does not exist in this space or cannot be read`
      );
    }
    if (!workflow.enabled) {
      throw new ProposalInvalidActionInputError(
        `Action workflow [${actionWorkflowId}] is disabled`
      );
    }
    const metadata = this.readActionMetadata(actionWorkflowId, definition);
    if (!metadata) {
      throw new ProposalInvalidActionInputError(
        `Workflow [${actionWorkflowId}] is not an action workflow: it declares no valid consts.actionMetadata`
      );
    }
    this.assertActionInputValid(actionWorkflowId, definition, actionInput);
    return metadata;
  }

  /**
   * The creation path: one fetch, then both the metadata and the input check.
   * An invalid input throws, because a proposal whose action can never run has
   * no business sitting in a human's queue.
   */
  private async resolveAndValidateAction(
    actionWorkflowId: string,
    actionInput: Record<string, unknown> | undefined,
    spaceId: string,
    request: KibanaRequest
  ): Promise<ActionMetadata | undefined> {
    const definition = await this.fetchActionDefinition(actionWorkflowId, spaceId, request);
    if (!definition) {
      return undefined;
    }

    this.assertActionInputValid(actionWorkflowId, definition, actionInput);
    return this.readActionMetadata(actionWorkflowId, definition);
  }

  /**
   * Validates `actionInput` against the schema the action declares on its manual
   * trigger. Best-effort by design: the JSON Schema to zod conversion does not
   * cover every keyword, so this catches the common mistakes — a missing
   * required field or the wrong type — and lets anything it cannot express
   * through rather than rejecting a valid input.
   */
  private assertActionInputValid(
    actionWorkflowId: string,
    definition: ActionWorkflowDefinition,
    actionInput: Record<string, unknown> | undefined
  ): void {
    const inputSchema = definition.triggers?.find(({ type }) => type === 'manual')?.inputs
      ?.properties?.[ACTION_WORKFLOW_INPUT];

    if (!inputSchema) {
      // The action declares no input contract, so there is nothing to check.
      return;
    }

    const parsed = convertJsonSchemaToZod(inputSchema as JSONSchema7).safeParse(actionInput ?? {});
    if (!parsed.success) {
      throw new ProposalInvalidActionInputError(
        `actionInput does not satisfy action workflow [${actionWorkflowId}]: ${parsed.error.issues
          .map(({ path, message }) => `${path.join('.') || '(root)'}: ${message}`)
          .join('; ')}`
      );
    }
  }

  private async fetchActionDefinition(
    actionWorkflowId: string,
    spaceId: string,
    request: KibanaRequest
  ): Promise<ActionWorkflowDefinition | undefined> {
    const workflow = await this.fetchActionWorkflow(actionWorkflowId, spaceId, request);
    return (workflow?.definition ?? undefined) as ActionWorkflowDefinition | undefined;
  }

  private async fetchActionWorkflow(
    actionWorkflowId: string,
    spaceId: string,
    request: KibanaRequest
  ): Promise<WorkflowDetailDto | undefined> {
    try {
      const workflow = await this.deps
        .getWorkflowsApi()
        .getWorkflow(actionWorkflowId, spaceId, request);
      return workflow ?? undefined;
    } catch (error) {
      this.deps.logger.warn(
        `Failed to read action workflow [${actionWorkflowId}]: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      return undefined;
    }
  }

  private readActionMetadata(
    actionWorkflowId: string,
    definition: ActionWorkflowDefinition
  ): ActionMetadata | undefined {
    return parseActionMetadata(
      actionWorkflowId,
      definition.consts?.actionMetadata,
      this.deps.logger
    );
  }

  private async load(id: string, spaceId: string): Promise<StoredProposal> {
    // A blank id reaches us when a workflow template resolves to nothing — for
    // instance an on-failure handler firing before the proposal was created.
    // Elasticsearch would answer with an opaque "Ids can't be empty" shard
    // failure, so refuse it here instead.
    if (blankToUndefined(id) === undefined) {
      throw new ProposalNotFoundError(id);
    }

    const response = await this.deps.storage.search({
      track_total_hits: false,
      size: 1,
      seq_no_primary_term: true,
      query: { bool: { filter: [{ ids: { values: [id] } }, { term: { spaceId } }] } },
    });

    const hit = response.hits.hits[0];
    if (!hit?._source || hit._id === undefined) {
      throw new ProposalNotFoundError(id);
    }

    return {
      proposal: { id: hit._id, ...(hit._source as ProposalDocument) },
      seqNo: hit._seq_no,
      primaryTerm: hit._primary_term,
    };
  }

  /**
   * Reloads after a guarded write lost a race, until the write that won is
   * visible. `load` searches, and a search only sees a write once the index
   * refreshes, so a plain reload can return the very version that just
   * conflicted. Gives up after the backoff and returns what it last read,
   * which the caller's next guarded write then refuses.
   */
  private async loadNewerThan(
    id: string,
    spaceId: string,
    conflicted: WriteVersion
  ): Promise<StoredProposal> {
    let stored = await this.load(id, spaceId);
    for (const delayMs of RELOAD_BACKOFF_MS) {
      if (isNewerThan(stored, conflicted)) {
        return stored;
      }
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      stored = await this.load(id, spaceId);
    }
    return stored;
  }

  /**
   * Whether a decision can still be made. Both axes have to be checked, for
   * different reasons.
   *
   * The decision catches the window the status cannot: an approved proposal
   * stays at `pending` for as long as the gate workflow's post-gate steps take
   * to run, so a status check alone would let a second approver through.
   *
   * The `status` catches what the decision cannot: the workflow settles an
   * undecided proposal as `aborted` on attempt exhaustion or a failure before
   * anyone decided, which leaves no decision behind. A deadline that has
   * passed but not yet been settled still reads `pending` here, so
   * `releaseGate` checks `expiresAt` itself.
   *
   * `pending` is the only status that is valid while undecided, so anything
   * else is already settled.
   */
  private assertDecidable(proposal: StoredProposalRecord): void {
    if (proposal.decision !== undefined) {
      throw new ProposalConflictError(
        `Proposal [${proposal.id}] was already decided as ${proposal.decision}`
      );
    }
    if (proposal.status !== 'pending') {
      throw new ProposalConflictError(
        `Proposal [${proposal.id}] has settled as ${proposal.status}`
      );
    }
  }

  /**
   * Optimistically-concurrent write, with the lost race reported as a conflict.
   * Returns the version it produced, for a follow-up write that must not land
   * on top of anyone else's.
   */
  private async writeDocument(
    id: string,
    document: ProposalDocument,
    { seqNo, primaryTerm }: WriteVersion,
    { refresh }: { refresh?: true } = {}
  ): Promise<WriteVersion> {
    try {
      const { _seq_no: writtenSeqNo, _primary_term: writtenPrimaryTerm } =
        await this.deps.storage.index({
          id,
          document,
          ...(seqNo !== undefined && primaryTerm !== undefined
            ? { if_seq_no: seqNo, if_primary_term: primaryTerm }
            : {}),
          ...(refresh && { refresh }),
        });
      return { seqNo: writtenSeqNo, primaryTerm: writtenPrimaryTerm };
    } catch (error) {
      if (isVersionConflict(error)) {
        throw new ProposalWriteConflictError(
          `Proposal [${id}] was modified by another actor first`
        );
      }
      throw error;
    }
  }

  /** The execution behind the proposal's gate, whatever its status. */
  private async getGateExecution(
    proposal: StoredProposalRecord,
    spaceId: string,
    request: KibanaRequest
  ): Promise<WorkflowExecutionDto> {
    if (!proposal.workflowExecutionId) {
      // Unreachable by construction — the gate workflow's create step is the
      // only way to make a proposal, and it stamps its own execution id. Kept
      // as a refusal rather than an early return because the decision is
      // written behind the gate: returning would answer the caller with a 200
      // for a record that nothing will ever decide.
      throw new ProposalConflictError(
        `Proposal [${proposal.id}] has no gate execution, so its decision cannot be recorded`
      );
    }

    const execution = await this.deps
      .getWorkflowsApi()
      .getWorkflowExecution(proposal.workflowExecutionId, spaceId, { request });
    if (!execution) {
      throw new ProposalConflictError(
        `Execution [${proposal.workflowExecutionId}] for proposal [${proposal.id}] not found`
      );
    }
    return execution;
  }

  /**
   * Releases the parked gate. The waiting step is resolved by the caller and
   * passed explicitly: the platform's own lookup only matches `waitForInput`,
   * and when it resolves nothing it resumes without claiming the step or
   * stamping the audit envelope.
   */
  private async resumeGate(
    executionId: string,
    stepExecutionId: string,
    {
      spaceId,
      request,
      approved,
      fastResume,
    }: Pick<ReleaseGateParams, 'spaceId' | 'request' | 'approved' | 'fastResume'>
  ): Promise<void> {
    await this.deps
      .getWorkflowsApi()
      .resumeWorkflowExecution(executionId, spaceId, { approved }, request, {
        channel: PROPOSALS_RESUME_CHANNEL,
        stepExecutionId,
        ...(fastResume === true ? { fastResume: true } : {}),
      });
  }

  /**
   * Settles the pending and executing proposals whose gate execution has
   * ended. A cancelled or timed-out gate runs no handler, so without this the
   * record would wait forever on an execution that is gone.
   *
   * Only an ended gate settles, never the deadline alone: a live gate expires
   * its own proposal at the deadline, and a decision released just before it
   * may still be on its way to the gate, whose write would then conflict and
   * lose it. The gates are read in one bulk read, and an execution that is
   * missing or unreadable is left alone. Best effort: a failed lookup or write
   * is logged and the proposal is returned as read, because a read must not
   * fail on it.
   *
   * A gateless action proposal is followed through the resolve run its
   * approval started instead. That run never parks, so it ending is not by
   * itself a problem — only ending with the proposal unsettled is. Nothing
   * else would expire a gateless proposal, so it never is here either. An
   * approval whose run never got recorded is lifted once it has stayed
   * undecided for `UNRECORDED_RELEASE_TIMEOUT_MS`.
   */
  private async settleOrphans(
    proposals: Proposal[],
    spaceId: string,
    request: KibanaRequest,
    /** What a complete sweep already settled, so the runs are not read twice. */
    swept?: Map<string, Proposal>
  ): Promise<Proposal[]> {
    const awaitingRun: GateCandidate[] = [];
    if (swept === undefined) {
      for (const proposal of proposals) {
        const executionId = awaitedExecutionId(proposal);
        if (isUnsettled(proposal) && executionId) {
          awaitingRun.push({ id: proposal.id, executionId });
        }
      }
    }
    const now = Date.now();
    const unrecorded = proposals.filter((proposal) => isUnrecordedRelease(proposal, now));

    const [settled, lifted] = await Promise.all([
      swept ?? this.settleEndedGates(awaitingRun, spaceId, request),
      asyncMapWithLimit(
        unrecorded,
        10,
        async ({ id, gateReleasedAt }) =>
          [id, await this.liftUnrecordedRelease(id, gateReleasedAt, spaceId)] as const
      ),
    ]);
    const liftedById = new Map(lifted);
    return proposals.map(
      (proposal) => liftedById.get(proposal.id) ?? settled.get(proposal.id) ?? proposal
    );
  }

  /**
   * Settles every orphan a list read could count, not just the page it returns:
   * a count-only read returns no rows, so settling the page alone would leave a
   * collapsed queue counting proposals that opening it then settles away.
   *
   * Returns the proposals it settled, or undefined when it did not see every
   * candidate (more than `MAX_ORPHAN_SWEEP`, or a failed search), in which case
   * the caller still settles its own page.
   */
  private async sweepOrphans(
    query: ListProposalsQuery & InProcessProposalFilters,
    spaceId: string,
    request: KibanaRequest
  ): Promise<Map<string, Proposal> | undefined> {
    if (!admitsUnsettled(query)) {
      return new Map();
    }
    let hits;
    try {
      ({ hits } = await this.deps.storage.search({
        track_total_hits: false,
        size: MAX_ORPHAN_SWEEP,
        _source: ['status', 'supersededBy', 'gate', 'workflowExecutionId', 'resolveExecutionId'],
        query: {
          bool: {
            filter: [
              ...toFilterClauses(query, spaceId),
              { terms: { status: OPEN_PROPOSAL_STATUSES } },
              {
                bool: {
                  should: [
                    { exists: { field: 'workflowExecutionId' } },
                    { exists: { field: 'resolveExecutionId' } },
                  ],
                  minimum_should_match: 1,
                },
              },
              { bool: { must_not: { exists: { field: 'supersededBy' } } } },
            ],
          },
        },
      }));
    } catch (error) {
      this.deps.logger.warn(`Could not look up unsettled proposals to settle: ${error}`);
      return undefined;
    }

    const awaitingRun: GateCandidate[] = [];
    for (const { _id: id, _source: source } of hits.hits) {
      const { status, supersededBy, gate, workflowExecutionId, resolveExecutionId } = (source ??
        {}) as Partial<Proposal>;
      const executionId = awaitedExecutionId({ gate, workflowExecutionId, resolveExecutionId });
      if (
        id !== undefined &&
        executionId &&
        status !== undefined &&
        isUnsettled({ status, supersededBy })
      ) {
        awaitingRun.push({ id, executionId });
      }
    }

    const settled = await this.settleEndedGates(awaitingRun, spaceId, request);
    return hits.hits.length < MAX_ORPHAN_SWEEP ? settled : undefined;
  }

  /**
   * Settles each candidate whose gate (or, for a gateless proposal, resolve
   * run) has ended; returns the records it wrote or found settled.
   */
  private async settleEndedGates(
    awaitingRun: GateCandidate[],
    spaceId: string,
    request: KibanaRequest
  ): Promise<Map<string, Proposal>> {
    const endedRuns = await this.findEndedGates(
      awaitingRun.map(({ executionId }) => executionId),
      spaceId,
      request
    );
    const settlements: Array<[string, Settlement]> = [];
    for (const { id, executionId } of awaitingRun) {
      const status = endedRuns.get(executionId);
      if (status !== undefined) {
        settlements.push([id, { executionId, status }]);
      }
    }

    const settled = new Map<string, Proposal>();
    if (settlements.length === 0) {
      return settled;
    }
    await asyncMapWithLimit(settlements, 10, async ([id, settlement]) => {
      const proposal = await this.settleOrphan(id, settlement, spaceId);
      if (proposal !== undefined) {
        settled.set(id, proposal);
      }
    });
    return settled;
  }

  /**
   * Lifts the mark of an approval whose resolve run was never recorded, while
   * it is still the same undecided approval. A run that turns up afterwards
   * finds no mark and is refused by `update`.
   */
  private async liftUnrecordedRelease(
    id: string,
    gateReleasedAt: string | undefined,
    spaceId: string
  ): Promise<Proposal | undefined> {
    try {
      const stored = await this.load(id, spaceId);
      const { proposal } = stored;
      if (
        proposal.gateReleasedAt !== gateReleasedAt ||
        !isUnrecordedRelease(stripRanks(proposal), Date.now())
      ) {
        return stripRanks(proposal);
      }
      return await this.liftRelease(stored);
    } catch (error) {
      if (error instanceof ProposalConflictError) {
        this.deps.logger.debug(`Proposal [${id}] moved before its approval could be lifted`);
      } else {
        this.deps.logger.warn(
          `Could not lift the unrecorded approval of proposal [${id}]: ${error}`
        );
      }
      return undefined;
    }
  }

  /** The terminal status of each readable gate execution among `executionIds`. */
  private async findEndedGates(
    executionIds: string[],
    spaceId: string,
    request: KibanaRequest
  ): Promise<Map<string, ExecutionStatus>> {
    if (executionIds.length === 0) {
      return new Map();
    }
    try {
      const executions = await this.deps
        .getWorkflowsApi()
        .getWorkflowExecutionStatuses(executionIds, spaceId, { request });
      return new Map(
        executions
          .filter(({ status }) => isTerminalStatus(status))
          .map(({ id, status }) => [id, status])
      );
    } catch (error) {
      this.deps.logger.warn(`Could not read the gate executions of unsettled proposals: ${error}`);
      return new Map();
    }
  }

  /**
   * Settles a proposal whose gate ended, but only while it is still unsettled,
   * checked on the same load the write is guarded by: `update` accepts the same
   * terminal status twice, so a gate that settled it first would otherwise have
   * its real error replaced. Returns the stored record when the gate got there
   * first, and undefined when the write did not land.
   *
   * A gateless proposal whose resolve run ended before deciding it — the run
   * refused the approver, or crashed before its first write — is undecided
   * and still marked. The mark is lifted rather than the proposal expired, so
   * it can be decided again, but only while it still names the run that ended:
   * a mark a later approval stamped belongs to a run still going.
   */
  private async settleOrphan(
    id: string,
    { executionId, status }: Settlement,
    spaceId: string
  ): Promise<Proposal | undefined> {
    try {
      const stored = await this.load(id, spaceId);
      const { proposal } = stored;
      if (!isUnsettled(proposal)) {
        return stripRanks(proposal);
      }
      if (isGatelessProposal(proposal)) {
        if (proposal.resolveExecutionId !== executionId) {
          return stripRanks(proposal);
        }
        if (proposal.status === 'pending') {
          return await this.liftRelease(stored);
        }
      }
      return await this.applyUpdate(stored, {
        id,
        // `executing` is only ever approved, and `pending` only ever undecided.
        status:
          proposal.status === 'executing' ? 'failed' : undecidedEndStatus(proposal, Date.now()),
        executionError: isGatelessProposal(proposal)
          ? resolveEndedError(status)
          : gateEndedError(status),
      });
    } catch (error) {
      if (error instanceof ProposalConflictError) {
        this.deps.logger.debug(`Proposal [${id}] moved before it could be settled: ${error}`);
      } else {
        this.deps.logger.warn(
          `Could not settle proposal [${id}] after execution [${executionId}] ended as ${status}: ${error}`
        );
      }
      return undefined;
    }
  }

  /**
   * Clears what an approval whose resolve run never decided left behind on a
   * gateless proposal: the mark, the approver's rationale, and the run. The
   * mark is kept as `liftedGateReleasedAt`, so the approver can tell this read
   * from one that predates its approval. Guarded by the loaded sequence number,
   * like every other write.
   */
  private async liftRelease({ proposal, seqNo, primaryTerm }: StoredProposal): Promise<Proposal> {
    const {
      id,
      gateReleasedAt,
      rationale: _rationale,
      resolveExecutionId: _resolveExecutionId,
      ...rest
    } = proposal;
    const document = { ...rest, liftedGateReleasedAt: gateReleasedAt };
    await this.writeDocument(id, document, { seqNo, primaryTerm });
    return stripRanks({ id, ...document });
  }

  private async withMetadata(
    proposal: Proposal,
    spaceId: string,
    request: KibanaRequest
  ): Promise<ProposalWithMetadata> {
    const action = proposal.actionWorkflowId
      ? await this.resolveActionMetadata(proposal.actionWorkflowId, spaceId, request)
      : undefined;

    return { ...proposal, action };
  }

  /**
   * Resolves action metadata for a collection of proposals with a concurrency
   * cap. Unique workflow IDs are fetched once each (deduplicated up front) and
   * results are collected into a Map before the proposals are assembled, so a
   * single failure for one workflow ID never affects proposals backed by a
   * different one.
   */
  private async withMetadataBatch(
    proposals: Proposal[],
    spaceId: string,
    request: KibanaRequest
  ): Promise<ProposalWithMetadata[]> {
    const uniqueWorkflowIds = [
      ...new Set(
        proposals.map((p) => p.actionWorkflowId).filter((id): id is string => id !== undefined)
      ),
    ];

    const metaEntries = await asyncMapWithLimit(uniqueWorkflowIds, 10, async (id) => {
      const meta = await this.resolveActionMetadata(id, spaceId, request);
      return [id, meta] as [string, ActionMetadata | undefined];
    });

    const metaMap = new Map<string, ActionMetadata | undefined>(metaEntries);

    return proposals.map((proposal) => ({
      ...proposal,
      action:
        proposal.actionWorkflowId !== undefined
          ? metaMap.get(proposal.actionWorkflowId)
          : undefined,
    }));
  }
}

export interface ReleaseGateParams {
  approved: boolean;
  /**
   * The action input the approver was shown. Rejected with a conflict when it
   * no longer matches the record, so an approval can never apply to values the
   * decider never saw.
   */
  actionInput?: Record<string, unknown>;
  /** Annotations the gate cannot carry; written only once every check passes. */
  dismissReason?: DismissReason;
  rationale?: string;
  spaceId: string;
  request: KibanaRequest;
  /**
   * Set for a single release a person watches settle, as on a proposal card: the engine
   * fast-resumes the gate, and the release mark or decision this call writes refreshes at once.
   * Left unset by a caller that releases many gates together, such as closing an investigation,
   * so those writes share the next scheduled refresh. The resolve run's later writes refresh
   * according to the decision's `decisionMode` either way.
   */
  fastResume?: boolean;
}

export interface AbortProposalParams {
  /** Why the proposal can no longer be applied, shown to the analyst. */
  rationale?: string;
  spaceId: string;
  request: KibanaRequest;
}

export interface CloneProposalParams {
  id: string;
  /** Why the original failed, recorded alongside the supersession. */
  executionError?: string;
}

export interface ReviseProposalParams extends ReviseProposalRequest {
  id: string;
}

type QueryFilterList = Array<Record<string, unknown>>;

/** Filters only in-process callers may use; none is part of the HTTP list contract. */
export interface InProcessProposalFilters {
  categories?: string[];
  statuses?: ProposalStatus[];
  conversationIds?: string[];
}

/**
 * Translates the shared filter vocabulary once, so every read applies it
 * identically. The space term is always present: no read crosses a space.
 */
const toFilterClauses = (
  filters: ProposalFilters & {
    category?: string;
    actionWorkflowIds?: string[];
    decidedWithinHours?: number;
  } & InProcessProposalFilters,
  spaceId: string
): QueryFilterList => {
  const filter: QueryFilterList = [{ term: { spaceId } }];

  if (filters.status) {
    filter.push({ term: { status: filters.status } });
  }
  if (filters.decision) {
    filter.push({ term: { decision: filters.decision } });
  }
  if (filters.conversationId) {
    filter.push({ term: { conversationId: filters.conversationId } });
  }
  if (filters.origin) {
    filter.push({ term: { origin: filters.origin } });
  }
  if (filters.category) {
    filter.push({ term: { category: filters.category } });
  }
  if (filters.categories) {
    filter.push({ terms: { category: filters.categories } });
  }
  if (filters.actionWorkflowIds) {
    filter.push({ terms: { actionWorkflowId: filters.actionWorkflowIds } });
  }
  if (filters.statuses) {
    filter.push({ terms: { status: filters.statuses } });
  }
  if (filters.conversationIds) {
    filter.push({ terms: { conversationId: filters.conversationIds } });
  }
  if (filters.decidedWithinHours !== undefined) {
    filter.push({ range: { decidedAt: { gte: `now-${filters.decidedWithinHours}h` } } });
  }
  if (filters.excludeSuperseded) {
    // A superseded proposal is represented by its successor, so showing both
    // would put every retry of the same subject in the queue.
    filter.push({ bool: { must_not: { exists: { field: 'supersededBy' } } } });
  }
  if (filters.excludeExpired) {
    // A proposal with no deadline never expires, so it has to survive the
    // filter alongside those whose deadline is still ahead.
    filter.push({
      bool: {
        should: [
          { bool: { must_not: { exists: { field: 'expiresAt' } } } },
          { range: { expiresAt: { gt: 'now' } } },
        ],
        minimum_should_match: 1,
      },
    });
  }

  return filter;
};

/**
 * Drops the storage-only sort ranks, so they never reach the API contract.
 * One key rather than a list, because they are nested under `ranks`: a third
 * rank is a change to `ProposalSortRanks` alone.
 */
const stripRanks = ({ ranks, ...proposal }: StoredProposalRecord): Proposal => proposal;

const toProposal = (id: string, document: ProposalDocument): Proposal =>
  stripRanks({ id, ...document });

/** Still waiting on its gate: undecided, or approved with the action running. */
const isUnsettled = ({
  status,
  supersededBy,
}: Pick<Proposal, 'status' | 'supersededBy'>): boolean =>
  (status === 'pending' || status === 'executing') && supersededBy === undefined;

/**
 * How many unsettled proposals a list read checks the gates of. Past it, the
 * rest settle as the pages that show them are read.
 */
const MAX_ORPHAN_SWEEP = 1_000;

interface GateCandidate {
  id: string;
  executionId: string;
}

/** The run an unsettled proposal waits on: its gate, or a gateless approval's resolve run. */
const awaitedExecutionId = (
  proposal: Pick<Proposal, 'gate' | 'workflowExecutionId' | 'resolveExecutionId'>
): string | undefined =>
  isGatelessProposal(proposal) ? proposal.resolveExecutionId : proposal.workflowExecutionId;

/** Whether a list read's status filters let an unsettled proposal through. */
const admitsUnsettled = ({
  status,
  statuses,
}: ProposalFilters & InProcessProposalFilters): boolean =>
  (status === undefined || OPEN_PROPOSAL_STATUSES.includes(status)) &&
  (statuses === undefined || statuses.some((value) => OPEN_PROPOSAL_STATUSES.includes(value)));

/** Only an undecided proposal has a deadline to pass: an executing action runs past it. */
const isPastDeadline = ({ status, expiresAt }: Proposal, now: number): boolean =>
  status === 'pending' && expiresAt !== undefined && Date.parse(expiresAt) <= now;

/**
 * The only legal decision/status pairs. Exhaustive on purpose: the two axes are
 * independent, but not every combination means anything, and a pair like
 * `dismissed` + `executing` would say an action is running for a proposal that
 * was declined.
 *
 * `no_action` reads as "no action was executed" under both decisions — a
 * dismissal, or an approval of a proposal that carries nothing to run.
 */
const VALID_STATUSES: Record<'undecided' | ProposalDecision, readonly ProposalStatus[]> = {
  undecided: ['pending', 'expired', 'aborted', 'superseded'],
  dismissed: ['no_action'],
  approved: ['no_action', 'executing', 'succeeded', 'failed'],
};

/**
 * The runtime half of {@link CreateProposalParams}: the type cannot see a
 * blank that Liquid rendered, nor a `category` resolved from the action's own
 * metadata, so the combination is checked again here.
 *
 * A gated proposal needs the execution that decides it, because the decision
 * is written behind that gate and a record without one can never be decided.
 * A gateless one must carry nothing only a gate could settle: no gate
 * execution, and no deadline, since nothing would expire it. It may carry an
 * action, which its approval runs through `system-resolve-proposal`; a to-do
 * carrying one is refused before this check.
 */
const assertGateConsistent = (
  gate: ProposalGate,
  {
    workflowExecutionId,
    expiresAt,
  }: {
    workflowExecutionId?: string;
    expiresAt?: string;
  }
): void => {
  if (gate === 'workflow') {
    if (workflowExecutionId === undefined) {
      throw new ProposalInvalidGateError(
        'A gated proposal needs the workflowExecutionId of the gate that decides it'
      );
    }
    return;
  }

  const carried = [
    ['workflowExecutionId', workflowExecutionId],
    ['expiresAt', expiresAt],
  ].filter(([, value]) => value !== undefined);

  if (carried.length > 0) {
    throw new ProposalInvalidGateError(
      `A gateless proposal cannot carry ${carried.map(([field]) => field).join(', ')}: ` +
        'nothing would settle it'
    );
  }
};

const assertValidPair = (
  id: string,
  decision: ProposalDecision | undefined,
  status: ProposalStatus
): void => {
  const allowed = VALID_STATUSES[decision ?? 'undecided'];
  if (!allowed.includes(status)) {
    throw new ProposalConflictError(
      `Proposal [${id}] cannot be ${
        decision ? `decided as ${decision}` : 'left undecided'
      } with status ${status}; expected one of ${allowed.join(', ')}`
    );
  }
};

/**
 * Treats an empty or whitespace-only string as absent. Liquid renders a missing
 * workflow input as `''`, which is not the same thing as a value — and `??`
 * cannot tell them apart, so every default behind one of these would be skipped.
 *
 * Generic so an enum-typed field keeps its type: trimming cannot move a value
 * off its union, since none of the members carry surrounding whitespace.
 */
const blankToUndefined = <Value extends string>(value: Value | undefined): Value | undefined => {
  const trimmed = value?.trim();
  return trimmed === undefined || trimmed === '' ? undefined : (trimmed as Value);
};

/**
 * The most recently started gate step that has neither finished nor been
 * answered. Mirrors the platform's own waiting-step query, but for
 * `waitForApproval`.
 */
const findWaitingGateStepId = (
  stepExecutions: Array<{
    id: string;
    stepType?: string;
    status: string;
    startedAt: string;
    finishedAt?: string;
    hitl?: { respondedAt?: string } | null;
  }>
): string | undefined =>
  stepExecutions
    .filter(
      (step) =>
        isHitlWaitStepType(step.stepType) &&
        step.status === ExecutionStatus.WAITING_FOR_INPUT &&
        !step.finishedAt &&
        !step.hitl?.respondedAt
    )
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0]?.id;

/**
 * Deep equality rather than a serialized comparison: the submitted input is
 * parsed from the request body and the stored one from `_source`, so their key
 * order need not match even when the values do.
 */
const sameInput = (
  submitted: Record<string, unknown>,
  stored: Record<string, unknown> | undefined
): boolean => isEqual(submitted ?? {}, stored ?? {});

/**
 * Narrow on purpose. ES|QL raises `verification_exception` for every query it
 * refuses to plan — a renamed field, an unsupported function, a bad cast. Only
 * the unknown-column case means "the mapping has not caught up yet"; treating
 * the rest as no-data would turn a broken query into a silent flat line.
 */
const isEsqlUnknownColumnError = (error: unknown): boolean => {
  const body =
    (error as { meta?: { body?: { error?: { type?: string; reason?: string } } } })?.meta?.body
      ?.error ?? (error as { body?: { error?: { type?: string; reason?: string } } })?.body?.error;

  if (body?.type !== 'verification_exception') return false;

  const detail = `${body.reason ?? ''} ${(error as { message?: string })?.message ?? ''}`;
  return /unknown column/i.test(detail);
};

const isVersionConflict = (error: unknown): boolean => {
  const status = (error as { statusCode?: number; meta?: { statusCode?: number } })?.statusCode;
  const metaStatus = (error as { meta?: { statusCode?: number } })?.meta?.statusCode;
  return status === 409 || metaStatus === 409;
};

/**
 * A resume the engine turned away before scheduling anything: the gate step was
 * claimed by someone else, or the execution is no longer waiting. Matched by
 * name because `@kbn/workflows` does not export the class from its entry point.
 */
const isRefusedResume = (error: unknown): boolean =>
  error instanceof Error && error.name === 'WorkflowExecutionInvalidStatusError';

/**
 * Columns are looked up by name, not position: `drop_null_columns: true` (the
 * adapter default) shifts the offsets when a column comes back entirely null.
 */
const parseEsqlCountByCategory = (
  response: { columns: Array<{ name: string }>; values: Array<unknown[]> },
  countField: string
): Record<string, number> => {
  const colIdx = response.columns.findIndex((c) => c.name === countField);
  const catIdx = response.columns.findIndex((c) => c.name === 'category');
  if (colIdx === -1 || catIdx === -1) return {};

  const result: Record<string, number> = {};
  for (const row of response.values) {
    const category = row[catIdx] as string | null;
    const count = row[colIdx] as number | null;
    if (category) result[category] = count ?? 0;
  }
  return result;
};

/** Same by-name lookup, for a bare `STATS` returning a single unkeyed row. */
const parseEsqlScalar = (
  response: { columns: Array<{ name: string }>; values: Array<unknown[]> },
  countField: string
): number => {
  const colIdx = response.columns.findIndex((c) => c.name === countField);
  if (colIdx === -1) return 0;
  return (response.values[0]?.[colIdx] as number | null) ?? 0;
};

/** Same by-name lookup as above. Rows with a negative or non-finite `idx` are dropped. */
const parseEsqlCountByIdxAndCategory = (
  response: { columns: Array<{ name: string }>; values: Array<unknown[]> },
  countField: string
): Record<number, Record<string, number>> => {
  const idxCol = response.columns.findIndex((c) => c.name === 'idx');
  const catCol = response.columns.findIndex((c) => c.name === 'category');
  const cntCol = response.columns.findIndex((c) => c.name === countField);
  if (idxCol === -1 || catCol === -1 || cntCol === -1) return {};

  const result: Record<number, Record<string, number>> = {};
  for (const row of response.values) {
    const rawIdx = row[idxCol] as number | null;
    const category = row[catCol] as string | null;
    const count = row[cntCol] as number | null;

    if (rawIdx === null || rawIdx === undefined || !Number.isFinite(rawIdx) || !category) continue;
    const idx = Math.floor(rawIdx);
    if (idx < 0) continue;

    if (!result[idx]) result[idx] = {};
    result[idx][category] = count ?? 0;
  }
  return result;
};
