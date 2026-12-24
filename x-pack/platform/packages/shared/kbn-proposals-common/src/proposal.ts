/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ActionMetadata } from '@kbn/workflows';
import { actionCategorySchema, actionImpactSchema } from '@kbn/workflows';
import { z, lazySchema } from '@kbn/zod/v4';
import { ArrayFromString } from '@kbn/zod-helpers/v4';
import { MAX_CHARTS_SUMMARY_BUCKETS, PROPOSAL_CATEGORY_TODO } from './constants';

/**
 * What a human concluded. Absent until someone decides, which is what makes
 * "awaiting a decision" answerable regardless of the surface that decided.
 * Immutable once set.
 */
export const proposalDecisionSchema = z.enum(['approved', 'dismissed']);
export type ProposalDecision = z.infer<typeof proposalDecisionSchema>;

/**
 * How the decision was reached: `manual` when someone answered the gate, `auto`
 * when nobody did. The gate decides on its own only by auto-approving, so in
 * practice `auto` comes with `approved`. Written with the decision. It does not
 * change after that. Absent only while undecided.
 */
export const proposalDecisionModeSchema = lazySchema(() => z.enum(['manual', 'auto']));
export type ProposalDecisionMode = z.infer<typeof proposalDecisionModeSchema>;

/**
 * Where the proposal got to, independent of what was decided. `no_action`
 * means a human answered and nothing will execute — a dismissal, or an
 * approval of a proposal that carries no action; without it both would sit at
 * `pending` forever, indistinguishable from awaiting. `expired` means nobody
 * answered in time, so `dismissed` no longer does double duty for "declined"
 * and "deadline passed". `aborted` means nobody answered and the proposal ended
 * before its deadline: the workflow behind it stopped (cancelled, timed out, failed,
 * or out of attempts), or a caller withdrew it because it can no longer be applied.
 * A deadline still ahead is never reported as passed.
 */
export const proposalStatusSchema = lazySchema(() =>
  z.enum([
    'pending',
    'executing',
    'succeeded',
    'failed',
    'expired',
    'aborted',
    'no_action',
    /** Replaced by a revision, not rejected — distinct from `dismissed`/`no_action`. */
    'superseded',
  ])
);
export type ProposalStatus = z.infer<typeof proposalStatusSchema>;

/** Same vocabulary an action declares about itself, so the two cannot drift. */
export const proposalImpactSchema = actionImpactSchema;
export type ProposalImpact = z.infer<typeof proposalImpactSchema>;

export const proposalConfidenceSchema = z.enum(['low', 'medium', 'high']);
export type ProposalConfidence = z.infer<typeof proposalConfidenceSchema>;

/**
 * Who owns the proposal's lifecycle: `workflow` parks a `system-create-proposal`
 * execution behind it and that gate writes the decision, `none` is written and
 * decided by the service directly.
 *
 * Set once at creation and never changed. Readers branch only on `none`, so a
 * document written before the field existed — and anything else — takes the
 * gated path, which keeps refusing a proposal without a `workflowExecutionId`
 * instead of reading the omission as "gateless".
 */
export const proposalGateSchema = lazySchema(() => z.enum(['workflow', 'none']));
export type ProposalGate = z.infer<typeof proposalGateSchema>;

/**
 * Which feature produced the proposal, so a queue can show its own and not
 * another's. Deliberately not "machine or human" — `createdBy` already records
 * the actor behind it.
 *
 * Closed, unlike `category`, because the two fail differently. A typo'd
 * category still appears, as a group with a silly name; a typo'd origin matches
 * no queue's filter and the proposal is never seen by anyone. Consumers filter
 * on exact equality, so this is a routing key every producer and consumer has
 * to agree on character for character — which is what an enum enforces and an
 * open vocabulary cannot.
 *
 * One member per producing feature. The members below that nothing writes yet
 * are declared intent: adding a producer is a deliberate change here, reviewed
 * alongside the queue-visibility consequences it carries.
 *
 * Required, and fixed for the whole revision chain: `revise()` and `clone()`
 * inherit it, and no update path can move it.
 */
export const proposalOriginSchema = z.enum([
  'alertzero',
  'nightshift',
  'context_engine',
  /** The standalone chat surface, owned by no solution feature. */
  'agent_builder',
]);
export type ProposalOrigin = z.infer<typeof proposalOriginSchema>;

/**
 * Grouping axis for the decision queue, resolved from the action's own metadata.
 * An arbitrary keyword: this plugin owns no vocabulary, because each solution
 * defines the categories its actions declare and its queries group by.
 */
export const proposalCategorySchema = actionCategorySchema;
export type ProposalCategory = z.infer<typeof proposalCategorySchema>;

export const dismissReasonSchema = z.enum([
  /** The default: an analyst can decline without picking a specific reason at all. */
  'no_reason',
  'duplicate',
  'false_positive',
  /** Covers what were previously two separate reasons: `out_of_scope` and `already_handled`. */
  'handled_elsewhere',
  'risk_accepted',
  'other',
]);
export type DismissReason = z.infer<typeof dismissReasonSchema>;

/**
 * Every string and collection reaching the HTTP layer is bounded, so an
 * unbounded body cannot be used to exhaust memory or the index.
 */
const MAX_ID_LENGTH = 256;
const MAX_ACTION_WORKFLOW_IDS = 20;
const MAX_NAME_LENGTH = 256;
/** One line in a queue row, and written by a worker's LLM, so it is kept short. */
export const MAX_TITLE_LENGTH = 256;

/**
 * Names a proposal whose caller supplied no title and whose action declares no
 * name — including one carrying no action at all, where the comment describes
 * something the analyst performs themselves. Stamped on write rather than
 * resolved per viewer, and so deliberately untranslated: the `comment` beside
 * it is stored English too.
 */
export const DEFAULT_PROPOSAL_TITLE = 'Proposed action';
/** Markdown shown to a human, so it needs room without being unbounded. */
export const MAX_COMMENT_LENGTH = 8192;
export const MAX_RATIONALE_LENGTH = 4096;
const MAX_ERROR_LENGTH = 4096;
/** ISO 8601 timestamps; generous enough for any offset notation. */
const MAX_TIMESTAMP_LENGTH = 64;
/** An action's input is opaque to us, so cap its breadth rather than its shape. */
const MAX_ACTION_INPUT_KEYS = 100;

export const boundedActionInput = z
  .record(z.string().max(MAX_NAME_LENGTH), z.unknown())
  .refine((value) => Object.keys(value).length <= MAX_ACTION_INPUT_KEYS, {
    message: `actionInput may not exceed ${MAX_ACTION_INPUT_KEYS} keys`,
  });

/**
 * Who did something, in the shape Cases established. The profile uid is the
 * stable identity and the one a UI resolves an avatar from, but it is optional
 * because it is genuinely often absent: security disabled, a `run-as` proxy, a
 * session with no profile, or an API key whose creator has no activated
 * profile. The name fields are therefore kept as a durable fallback rather than
 * something to look up, so attribution survives a missing profile.
 *
 * Field names are camelCase to match the rest of this plugin's contract; Cases
 * uses snake_case because that is its own API convention.
 */
export const proposalUserSchema = z.object({
  username: z.string().max(MAX_ID_LENGTH).nullable(),
  fullName: z.string().max(MAX_NAME_LENGTH).nullable(),
  email: z.string().max(MAX_NAME_LENGTH).nullable(),
  profileUid: z.string().max(MAX_ID_LENGTH).optional(),
});
export type ProposalUser = z.infer<typeof proposalUserSchema>;

export const proposalSchema = lazySchema(() =>
  z.object({
    id: z.string().max(MAX_ID_LENGTH),
    spaceId: z.string().max(MAX_ID_LENGTH),
    /** Conversation this proposal belongs to. The reverse link lives on the conversation. */
    conversationId: z.string().max(MAX_ID_LENGTH),
    /**
     * Short label naming what is proposed. Plain text, not markdown: `comment` is
     * already the body. Required like `comment`, and resolved on write — the
     * caller's own title, else the action's name, else `DEFAULT_PROPOSAL_TITLE` —
     * so every reader renders this field instead of re-deriving a fallback chain.
     */
    title: z.string().max(MAX_TITLE_LENGTH),
    /** Markdown explaining what is being proposed. Every proposal carries one. */
    comment: z.string().max(MAX_COMMENT_LENGTH),

    /**
     * Managed action workflow this proposal would execute. Absent for
     * non-action proposals. Immutable: a different action is a different
     * proposal.
     */
    actionWorkflowId: z.string().max(MAX_ID_LENGTH).optional(),
    /** Inputs for the action workflow. Frozen once the proposal is decided. */
    actionInput: boundedActionInput.optional(),
    /**
     * The action workflow's own execution, stamped when the run that executed
     * it settles the proposal as `succeeded` or `failed`, so a reader can link
     * to what actually ran. Absent until then, on a proposal with no action,
     * and whenever that run could not be read back — best-effort, never a
     * reason to fail the settle.
     */
    actionExecutionId: z.string().max(MAX_ID_LENGTH).optional(),

    status: proposalStatusSchema,
    /** Absent while the proposal is still awaiting a human. */
    decision: proposalDecisionSchema.optional(),
    /**
     * Set when this proposal was replaced — by a retry after a failed action, or
     * by an analyst-requested revision. Points at the successor so the queue can
     * show one live proposal per subject rather than every attempt.
     */
    supersededBy: z.string().max(MAX_ID_LENGTH).optional(),
    /** First proposal in the chain; equal to `id` on the root and never rewritten. */
    rootProposalId: z.string().max(MAX_ID_LENGTH).optional(),
    /** Exactly one hop back, where `rootProposalId` is the first hop. Absent on the root. */
    supersedes: z.string().max(MAX_ID_LENGTH).optional(),
    /** 1-based position in the chain. Not incremented by `clone()`: a retry is not a revision. */
    revision: z.number().int().min(1).optional(),
    /** Snapshotted from the triggering context at creation; never re-scored. */
    impact: proposalImpactSchema,
    confidence: proposalConfidenceSchema,
    /**
     * Resolved from the action workflow's metadata at creation, so it is absent
     * on a proposal that carries no action.
     */
    category: proposalCategorySchema.optional(),
    /**
     * Whether declining this proposal can be recorded without a reason. Stored rather than
     * re-derived by each reader, so the producer owns the question "is declining this a
     * judgement that has to be justified?" — a to-do is work the analyst does themselves, so
     * dropping one is not. Absent on documents written before the flag existed, read as `false`.
     */
    skipDiscardReason: z.boolean().optional(),
    origin: proposalOriginSchema,
    /** Decision deadline, evaluated on read rather than swept into a status. */
    expiresAt: z.string().max(MAX_TIMESTAMP_LENGTH).optional(),

    decidedBy: proposalUserSchema.optional(),
    decidedAt: z.string().max(MAX_TIMESTAMP_LENGTH).optional(),
    decisionMode: proposalDecisionModeSchema.optional(),
    dismissReason: dismissReasonSchema.optional(),
    rationale: z.string().max(MAX_RATIONALE_LENGTH).optional(),
    executionError: z.string().max(MAX_ERROR_LENGTH).optional(),
    /**
     * The `executionError` of the attempt this proposal re-offers: copied from
     * the predecessor when a failed proposal is cloned, then carried through
     * revisions untouched, since revising runs nothing. It therefore names the
     * last attempt that actually ran and failed, which sits further back than
     * `supersedes` once a clone has been revised. Absent while nothing in the
     * chain has run and failed — a consumer must not read absence as "the
     * previous attempt succeeded".
     *
     * A deliberate denormalisation of something the chain can already derive.
     * The queue answers "did the last attempt fail, and how" on every row it
     * renders, and deriving it would cost one extra fetch per row. It holds one
     * failure only: "failed three times" is `revision` plus a chain query.
     */
    previousExecutionError: z.string().max(MAX_ERROR_LENGTH).optional(),

    /**
     * Which lifecycle wrote this proposal. Absent on every document written
     * before the field existed, which is why absence reads as `workflow`.
     * Not accepted on any request body: the creator picks it.
     */
    gate: proposalGateSchema.optional(),
    /** Gating execution to resume. Absent when no workflow is waiting. */
    workflowExecutionId: z.string().max(MAX_ID_LENGTH).optional(),
    /**
     * Stamped by `releaseGate` — the approve and dismiss routes — before it
     * resumes the gate, and refused by `revise()` from then on: the gate adopts
     * the chain head before it writes the decision, so a revision landing in
     * between would be what the approval executes. Absent on a gate resumed
     * through any other surface and on every auto-approval, so it says nothing
     * about who decided or how.
     */
    gateReleasedAt: z.string().max(MAX_TIMESTAMP_LENGTH).optional(),
    /**
     * The `system-resolve-proposal` run that approving a gateless action proposal
     * started, so a run that ends without settling the proposal can be followed
     * up on read. Absent on a gated proposal, whose gate starts that run itself.
     */
    resolveExecutionId: z.string().max(MAX_ID_LENGTH).optional(),
    /**
     * The `gateReleasedAt` of the last gateless approval whose resolve run
     * ended without deciding the proposal, and whose mark was lifted so it can
     * be decided again. Lets the approver tell its own approval was lifted
     * apart from a read that predates it.
     */
    liftedGateReleasedAt: z.string().max(MAX_TIMESTAMP_LENGTH).optional(),

    createdAt: z.string().max(MAX_TIMESTAMP_LENGTH),
    createdBy: proposalUserSchema.optional(),
  })
);
export type Proposal = z.infer<typeof proposalSchema>;

/** Catalog metadata resolved on read. */
export interface ProposalWithMetadata extends Proposal {
  action?: ActionMetadata;
}

export const createProposalRequestSchema = lazySchema(() =>
  z.object({
    conversationId: z.string().max(MAX_ID_LENGTH),
    /**
     * Short plain-text label. Same precedence as `category` — the caller wins,
     * because it knows the situation the proposal came out of, which the action's
     * own metadata cannot. Optional here only: omitting it stores the action's
     * name, or `DEFAULT_PROPOSAL_TITLE` when the action has none either.
     */
    title: z.string().max(MAX_TITLE_LENGTH).optional(),
    comment: z.string().max(MAX_COMMENT_LENGTH),
    actionWorkflowId: z.string().max(MAX_ID_LENGTH).optional(),
    actionInput: boundedActionInput.optional(),
    /**
     * Optional rather than defaulted so "the caller omitted it" stays
     * distinguishable from "the caller said low": a supplied impact takes
     * precedence over the action's own, and only a genuine omission falls back.
     */
    impact: proposalImpactSchema.optional(),
    /**
     * Overrides the action's own declared category, and is the only way a
     * proposal carrying no action gets one at all — consumers group the queue by
     * category, so without it a non-action proposal has nowhere to appear.
     */
    category: proposalCategorySchema.optional(),
    /**
     * Waives the discard reason: declining the proposal is recorded without asking why, and a
     * close that drops only such proposals asks nothing at all. Defaults to whether the proposal
     * is a to-do, which the analyst carries out themselves.
     */
    skipDiscardReason: z.boolean().optional(),
    confidence: proposalConfidenceSchema.default('medium'),
    /**
     * Required, and undefaulted on purpose: a default would attribute every
     * caller that forgot it to whichever system the default named, and the queue
     * filtering on it would show another solution's proposals as its own.
     */
    origin: proposalOriginSchema,
    expiresAt: z.string().max(MAX_TIMESTAMP_LENGTH).optional(),
    workflowExecutionId: z.string().max(MAX_ID_LENGTH).optional(),
    /**
     * The id to create the proposal under, instead of a random one. For a caller
     * that derives the id from what it is proposing, so that two calls for the same
     * thing meet at the same id and Elasticsearch's `op_type: 'create'` — not a
     * check-then-create in application code — decides which one creates it.
     *
     * An id that already exists is refused with `ProposalAlreadyExistsError`; the
     * service reads and returns nothing. What a duplicate means, and whether a
     * settled proposal should be followed by a new one under another id, is the
     * caller's to decide.
     *
     * The index is shared across spaces and the service does not scope the id, so
     * the caller must put the space (and its own producer) into whatever the id is
     * derived from. Omitting `id` mints a random one, exactly as before.
     */
    id: z.uuid().optional(),
  })
);
export type CreateProposalRequest = z.infer<typeof createProposalRequestSchema>;

export const approveProposalRequestSchema = z.object({
  /**
   * The action input the approver was shown. Rejected with a conflict when it
   * no longer matches the record, so an approval can never apply to values the
   * decider never saw.
   */
  actionInput: boundedActionInput.optional(),
  rationale: z.string().max(MAX_RATIONALE_LENGTH).optional(),
});
export type ApproveProposalRequest = z.infer<typeof approveProposalRequestSchema>;

export const dismissProposalRequestSchema = z.object({
  dismissReason: dismissReasonSchema,
  rationale: z.string().max(MAX_RATIONALE_LENGTH).optional(),
});
export type DismissProposalRequest = z.infer<typeof dismissProposalRequestSchema>;

/**
 * `from + size` must stay within Elasticsearch's default result window of
 * 10,000. Deep paging past that needs `search_after`, which this list does not
 * expose yet.
 */
export const MAX_PROPOSALS_PAGE_SIZE = 100;
export const MAX_PROPOSALS_PAGE_OFFSET = 10_000 - MAX_PROPOSALS_PAGE_SIZE;

/**
 * The filter vocabulary every read shares, applied as a conjunction. Both list
 * shapes understand all of it identically; they differ only in how they page
 * and in whether they union a second set on top.
 *
 * "Awaiting a human" is `status: 'pending'` and needs no filter of its own:
 * `pending` is only ever valid while undecided, so the status already says it.
 * The complementary query — "no human ever answered", which also takes in
 * `expired` and `aborted` — is not expressible here, because nothing needs it yet.
 */
export const proposalFiltersSchema = z.object({
  status: proposalStatusSchema.optional(),
  decision: proposalDecisionSchema.optional(),
  conversationId: z.string().max(MAX_ID_LENGTH).optional(),
  /**
   * Restricts the read to one producing system. A queue that serves a single
   * solution passes its own constant, so another solution's proposals — which
   * share the index — do not appear in it.
   */
  origin: proposalOriginSchema.optional(),
  /** Drops proposals that were replaced, so a chain shows only its live head. */
  excludeSuperseded: z.stringbool().default(false),
  /**
   * Drops proposals whose deadline has passed, by date rather than by status.
   * Distinct from `status: 'expired'`: between the deadline passing and the
   * gate workflow settling the record there is task lag during which it still
   * reads `pending`, and a queue wants it gone for that whole interval. Off by
   * default so the list stays a faithful view of the index.
   */
  excludeExpired: z.stringbool().default(false),
});
export type ProposalFilters = z.infer<typeof proposalFiltersSchema>;

export const listProposalsQuerySchema = lazySchema(() =>
  proposalFiltersSchema.extend({
    /** Filters to proposals in the given action category. */
    category: proposalCategorySchema.optional(),
    /** Comma-separated action workflow ids; matches proposals for any of them. */
    actionWorkflowIds: ArrayFromString(z.string().min(1).max(MAX_ID_LENGTH))
      .pipe(z.array(z.string()).min(1).max(MAX_ACTION_WORKFLOW_IDS))
      .optional(),
    /** Bounds the closed queue to a recency window rather than all decided history. */
    decidedWithinHours: z.coerce.number().int().min(1).max(168).optional(),
    /**
     * `priority` (the default) ranks by impact, confidence and deadline, for a queue of open
     * proposals. `newest` orders a conversation's history by creation time, newest first.
     * Paging uses an offset, so a write between two page reads can skip or repeat a row: a
     * decision drops a row from a filtered read, and a supersession changes a sort key.
     */
    order: z.enum(['priority', 'newest']).optional(),
    /**
     * `false` leaves out the action metadata of each proposal. That metadata costs one workflow
     * lookup for each distinct action on the page, at every read. A caller that only needs the state
     * of the proposals asks for this. Omitted means `true`, so existing callers do not change.
     */
    includeActionMetadata: z.stringbool().optional(),
    size: z.coerce.number().int().min(1).max(MAX_PROPOSALS_PAGE_SIZE).default(50),
    from: z.coerce.number().int().min(0).max(MAX_PROPOSALS_PAGE_OFFSET).default(0),
  })
);
export type ListProposalsQuery = z.infer<typeof listProposalsQuerySchema>;

export interface ListProposalsResponse {
  proposals: ProposalWithMetadata[];
  total: number;
}

export const proposalChartsSummaryQuerySchema = z
  .object({
    /** The 168h ceiling keeps the ES|QL queries cheap. */
    windowHours: z.coerce.number().int().min(1).max(168).default(24),
    /** The 5 minute floor bounds the response size. */
    bucketMinutes: z.coerce.number().int().min(5).max(1440).default(30),
    /**
     * Scopes the counts to one producing feature, matching what its queues
     * already filter on. Absent counts every producer in the space, which is
     * only right for a consumer that shows them all.
     */
    origin: proposalOriginSchema.optional(),
  })
  /**
   * The two bounds are independently valid but not jointly: 168h at 5-minute
   * granularity is ~2 000 buckets, and one row per (bucket, category) crosses
   * the ES|QL result ceiling. Rejecting is the honest answer — a truncated
   * result silently drops the newest buckets rather than erroring.
   */
  .refine(
    ({ windowHours, bucketMinutes }) =>
      Math.ceil((windowHours * 60) / bucketMinutes) <= MAX_CHARTS_SUMMARY_BUCKETS,
    {
      message:
        `windowHours and bucketMinutes must not resolve to more than ` +
        `${MAX_CHARTS_SUMMARY_BUCKETS} buckets`,
    }
  );
export type ProposalChartsSummaryQuery = z.infer<typeof proposalChartsSummaryQuerySchema>;

export interface ProposalChartsSummaryBucket {
  /** Unix ms, start of the bucket. */
  timestamp: number;
  /** Per category, how many proposals were open at any point during the bucket. */
  counts: Record<string, number>;
}

export interface ProposalChartsSummaryResponse {
  /** One entry per slot, zero-filled, oldest first. */
  buckets: ProposalChartsSummaryBucket[];
  /** Proposals in this space still awaiting a decision right now, across all categories. */
  currentOpen: number;
}

/**
 * Whether a human can still act on this proposal.
 *
 * Reads the status, not the decision: `pending` is the only status valid while
 * undecided *and* unsettled, so it is the whole condition. The decision is the
 * wrong axis here because an `expired` or `aborted` proposal has none either —
 * it was settled by a deadline or a stopped workflow rather than a person — and
 * treating that as "still open" puts a decision nobody can make back in the
 * queue.
 */
export const isAwaitingDecision = (proposal: Pick<Proposal, 'status'>): boolean =>
  proposal.status === 'pending';

/**
 * Manual work for the analyst (`category: todo`): approving records that they did it.
 * UI offers "Mark as applied" (with Decline). Keyed on category, not missing action —
 * a proposal without an action can still ask for permission and keep Approve/Decline.
 */
export const isTodoProposal = (proposal: Pick<Proposal, 'category'>): boolean =>
  proposal.category === PROPOSAL_CATEGORY_TODO;

/**
 * No gate workflow owns this proposal: the service wrote it and the service
 * decides it, synchronously. Only an explicit `none` qualifies, so an older
 * document stays gated rather than being read as gateless by omission.
 */
export const isGatelessProposal = (proposal: Pick<Proposal, 'gate'>): boolean =>
  proposal.gate === 'none';

/**
 * Approved, but the action it triggers has not finished running yet — `executing`, or briefly
 * still `pending` while the gate workflow's post-gate write is catching up with an approve call
 * that already returned. Declining has no action to run, so a decline never reads this; it
 * settles as soon as it is decided.
 *
 * Meant for a query's own `refetchInterval`: while true, the proposal is worth re-checking on a
 * short cadence, since whatever shows it (a badge, a modal) is actively watching for the moment
 * it finishes.
 */
export const isProposalSettling = (proposal: Pick<Proposal, 'decision' | 'status'>): boolean =>
  proposal.decision === 'approved' &&
  (proposal.status === 'pending' || proposal.status === 'executing');

/**
 * The action failed and its retry does not exist yet. Poll until the original is superseded.
 */
export const isAwaitingRetry = (
  proposal: Pick<Proposal, 'decision' | 'status' | 'supersededBy'>
): boolean =>
  proposal.decision === 'approved' &&
  proposal.status === 'failed' &&
  proposal.supersededBy === undefined;

/** Settled by a deadline rather than a person.
 * `pending` reads as live even past `expiresAt` until the gate workflow sweeps it,
 * so this is not a substitute for comparing `expiresAt` to `now`. */
export const isExpired = (proposal: Pick<Proposal, 'status'>): boolean =>
  proposal.status === 'expired';

/** Settled because the workflow behind it stopped before anyone decided and before its deadline. */
export const isAborted = (proposal: Pick<Proposal, 'status'>): boolean =>
  proposal.status === 'aborted';

/**
 * The terminal status for an undecided proposal that is settled without an explicit one:
 * `expired` once its deadline has passed, `aborted` before it. No deadline means none can
 * pass, so a proposal without `expiresAt` is `aborted`.
 */
export const undecidedEndStatus = (
  proposal: Pick<Proposal, 'expiresAt'>,
  now: number
): 'expired' | 'aborted' =>
  proposal.expiresAt !== undefined && Date.parse(proposal.expiresAt) <= now ? 'expired' : 'aborted';

/**
 * Gives the phase of each status. It is a `Record` over every `ProposalStatus`. If you add a
 * status and do not place it here, the compiler reports an error. The groups below come from this
 * map, so they cannot drift from it.
 *
 * - `open`: can still change. `pending` waits for a decision. `executing` is approved and running.
 * - `settled`: the result is known. Nothing runs again.
 * - `replaced`: not decided, but it cannot change. A superseded proposal is not the live
 *   revision. A caller can still hold its id (a stale workflow variable or a retried step).
 *   That caller must not revive it through `update()`.
 */
const PROPOSAL_STATUS_PHASE = {
  pending: 'open',
  executing: 'open',
  succeeded: 'settled',
  failed: 'settled',
  expired: 'settled',
  aborted: 'settled',
  no_action: 'settled',
  superseded: 'replaced',
} as const satisfies Record<ProposalStatus, 'open' | 'settled' | 'replaced'>;

type ProposalStatusPhase = (typeof PROPOSAL_STATUS_PHASE)[ProposalStatus];

const statusesInPhase = (phase: ProposalStatusPhase): ProposalStatus[] =>
  proposalStatusSchema.options.filter((status) => PROPOSAL_STATUS_PHASE[status] === phase);

/** Statuses that can still change: waiting for a decision, or approved and running. */
export const OPEN_PROPOSAL_STATUSES = statusesInPhase('open');

/** Statuses with a known result. `superseded` is not here: its successor represents it. */
export const SETTLED_PROPOSAL_STATUSES = statusesInPhase('settled');

/** Returns true for a settled or replaced status. Only `pending` and `executing` return false. */
export const isTerminal = (status: ProposalStatus): boolean =>
  PROPOSAL_STATUS_PHASE[status] !== 'open';
