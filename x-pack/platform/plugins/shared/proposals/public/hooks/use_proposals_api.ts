/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect } from 'react';
import { i18n } from '@kbn/i18n';
import type { MutationKey, QueryClient, UseInfiniteQueryResult } from '@kbn/react-query';
import {
  focusManager,
  useInfiniteQuery,
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from '@kbn/react-query';
import type { HttpSetup } from '@kbn/core-http-browser';
import { isHttpFetchError } from '@kbn/core-http-browser';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import {
  MAX_PROPOSALS_PAGE_SIZE,
  PROPOSALS_API_VERSION,
  PROPOSALS_INTERNAL_URL,
  PROPOSAL_FAST_SETTLING_POLL_INTERVAL_MS,
  PROPOSAL_FAST_SETTLING_WINDOW_MS,
  PROPOSAL_REOPEN_URL,
  PROPOSAL_SETTLING_POLL_INTERVAL_MS,
  isAwaitingDecision,
  isAwaitingRetry,
  isGatelessProposal,
  isProposalSettling,
  isTerminal,
} from '@kbn/proposals-common';
import type {
  ApproveProposalRequest,
  DismissProposalRequest,
  ListProposalsResponse,
  Proposal,
  ProposalWithMetadata,
} from '@kbn/proposals-common';
import { mutationKeys, queryKeys } from '../query_keys';
import type { DecisionKind } from './in_flight_decisions';
import { inFlightDecisions, useIsDecisionInFlight } from './in_flight_decisions';
import { proposalDecisionSignal } from './proposal_decision_signal';
import { useProposalDecisionSignal } from './use_proposal_decision_signal';

/**
 * How long to wait for the retry of a failed action. After that, the failed action is final.
 * The 30 seconds is a guess. It is long enough for a normal retry.
 * A state saved on the failed action is the better fix.
 * FIXME: https://github.com/elastic/security-team/issues/2050
 */
export const RETRY_WAIT_MS = 30_000;

const APPROVAL_LIFTED_ERROR = i18n.translate('xpack.proposals.decision.approvalLiftedError', {
  defaultMessage:
    'The approval did not go through. Check its current status and try again if it is still open.',
});

const awaitingRetrySince = new Map<string, number>();

type LiftableProposal = Pick<Proposal, 'id'> &
  Partial<Pick<Proposal, 'gate' | 'gateReleasedAt' | 'liftedGateReleasedAt'>>;

/**
 * Whether this read shows that the gateless approval which stamped `releasedAt` will not decide
 * the proposal: the server lifted that mark, or a later approval's, because its resolve run ended
 * without deciding it. Only the latest lift is kept, and a later approval can only be stamped once
 * this one is over, so a later lift ends this one too. A read from before the approval cannot show
 * either.
 */
const isApprovalLifted = (
  { gate, gateReleasedAt, liftedGateReleasedAt }: Omit<LiftableProposal, 'id'>,
  releasedAt: string | undefined
): boolean =>
  isGatelessProposal({ gate }) &&
  gateReleasedAt === undefined &&
  releasedAt !== undefined &&
  liftedGateReleasedAt !== undefined &&
  Date.parse(liftedGateReleasedAt) >= Date.parse(releasedAt);

/**
 * Whether this read of the proposal shows its decision, or no decision can follow: the unseen
 * approval of a gateless proposal was lifted (see `isApprovalLifted`).
 */
export const isDecisionShown = (
  proposal: (Pick<Proposal, 'decision' | 'status' | 'supersededBy'> & LiftableProposal) | undefined
): boolean =>
  proposal !== undefined &&
  (Boolean(proposal.decision) ||
    isTerminal(proposal.status) ||
    proposal.supersededBy !== undefined ||
    isApprovalLifted(proposal, inFlightDecisions.unseenReleasedAt(proposal.id)));

/**
 * Whether this read of the proposal shows that it can no longer be decided as it was shown. A
 * gateless proposal's mark counts, since its own query polls it from there (see `isBeingDecided`);
 * a gated one's does not, since a gate keeps its mark while its decision is still on its way.
 */
const hasMovedOn = (
  proposal: Pick<Proposal, 'decision' | 'status' | 'supersededBy' | 'gate' | 'gateReleasedAt'>
): boolean =>
  Boolean(proposal.decision) ||
  isTerminal(proposal.status) ||
  proposal.supersededBy !== undefined ||
  (isGatelessProposal(proposal) && proposal.gateReleasedAt !== undefined);

/**
 * A gateless proposal someone approved whose decision is not written yet. Reading it again is what
 * settles an approval whose run died, so polling it always ends. Gated proposals are left out: a
 * gate keeps its mark across a re-park, so there it does not mean a decision is on its way.
 */
const isBeingDecided = (proposal: Pick<Proposal, 'gate' | 'status' | 'gateReleasedAt'>): boolean =>
  isGatelessProposal(proposal) &&
  proposal.status === 'pending' &&
  proposal.gateReleasedAt !== undefined;

const hasUnseenDecision = (
  proposal: Pick<
    Proposal,
    | 'id'
    | 'decision'
    | 'status'
    | 'supersededBy'
    | 'gate'
    | 'gateReleasedAt'
    | 'liftedGateReleasedAt'
  >
): boolean => inFlightDecisions.hasUnseen(proposal.id) && !isDecisionShown(proposal);

/**
 * Running, or failed with no retry yet for up to `RETRY_WAIT_MS`. Poll while this is true. A failed
 * gateless action is never retried, so it does not wait.
 */
export const isInFlux = (
  proposal: Pick<
    Proposal,
    | 'id'
    | 'decision'
    | 'status'
    | 'supersededBy'
    | 'gate'
    | 'gateReleasedAt'
    | 'liftedGateReleasedAt'
  >
): boolean => {
  if (hasUnseenDecision(proposal) || isProposalSettling(proposal) || isBeingDecided(proposal)) {
    return true;
  }
  if (isGatelessProposal(proposal) || !isAwaitingRetry(proposal)) {
    return false;
  }
  const since = awaitingRetrySince.get(proposal.id) ?? Date.now();
  awaitingRetrySince.set(proposal.id, since);
  return Date.now() - since < RETRY_WAIT_MS;
};

/**
 * How often to poll while one of `proposals` is in flux, or `false` when none is. A proposal this
 * tab approved polls faster for `PROPOSAL_FAST_SETTLING_WINDOW_MS`, because the analyst who clicked
 * is waiting on its result.
 */
export const getSettlingPollInterval = (
  proposals: Iterable<Parameters<typeof isInFlux>[0]>
): number | false => {
  const listed = [...proposals];
  if (
    listed.some(
      (proposal) =>
        inFlightDecisions.approvedWithin(proposal.id, PROPOSAL_FAST_SETTLING_WINDOW_MS) &&
        isInFlux(proposal)
    )
  ) {
    return PROPOSAL_FAST_SETTLING_POLL_INTERVAL_MS;
  }
  return listed.some(isInFlux) ? PROPOSAL_SETTLING_POLL_INTERVAL_MS : false;
};

const isConflict = (error: unknown): boolean =>
  isHttpFetchError(error) && error.response?.status === 409;

const isReplacedProposal = (
  proposal: Pick<ProposalWithMetadata, 'supersededBy' | 'status'> | undefined
): boolean => Boolean(proposal?.supersededBy) || proposal?.status === 'superseded';

/**
 * A single call scans the cache once. `cancelRefetch: false` joins a request already in flight, so a
 * decision that waits for its own refresh is not interrupted.
 */
const refreshDetails = (queryClient: QueryClient, hashes: Set<string>): Promise<void> =>
  queryClient.invalidateQueries(
    {
      queryKey: queryKeys.proposals.details,
      predicate: ({ queryHash }) => hashes.has(queryHash),
    },
    { cancelRefetch: false }
  );

/**
 * A revision supersedes its predecessors without any event reaching their cards, and a pending
 * card does not poll. When a later revision shows up, refetch the earlier ones so they read as
 * replaced (with buttons disabled).
 */
const useRefreshEarlierRevisions = (proposal: ProposalWithMetadata | undefined): void => {
  const queryClient = useQueryClient();
  const id = proposal?.id;
  const rootProposalId = proposal?.rootProposalId;
  const revision = proposal?.revision ?? 1;
  const isRevision = revision > 1;

  useEffect(() => {
    if (!isRevision || !id || !rootProposalId) {
      return;
    }
    // Cards of the chain that still read as open, or that show a load error.
    const findStaleQueries = () =>
      queryClient
        .getQueriesData<ProposalWithMetadata>({ queryKey: queryKeys.proposals.details })
        .flatMap(([queryKey, cached]) => {
          // A retry keeps the revision number of the proposal it copies, so only a strictly
          // later revision is safe to skip. An earlier proposal never has a later number.
          const isLater = (cached?.revision ?? 1) > revision;
          const isOtherInChain =
            cached?.rootProposalId === rootProposalId && cached.id !== id && !isLater;
          const isReplaced = isReplacedProposal(cached);
          // A failed refetch keeps the old data, but the card shows a load error instead of it.
          const query = queryClient.getQueryCache().find(queryKey, { exact: true });
          const isShowingError = query?.state.status === 'error';
          const isShowingReplacement = isReplaced && !isShowingError;
          return query && isOtherInChain && !isShowingReplacement ? [query] : [];
        });
    const hashesOf = (queries: ReturnType<typeof findStaleQueries>): Set<string> =>
      new Set(queries.map(({ queryHash }) => queryHash));

    const stale = findStaleQueries();
    if (stale.length === 0) {
      return;
    }
    // A joined request can return a state that the server read before this revision existed.
    // Check those cards once more after the refresh. Do not repeat, so the number of requests
    // stays bounded. A card that got a new request already shows the current server state.
    const joined = hashesOf(stale.filter(({ state }) => state.fetchStatus === 'fetching'));
    void refreshDetails(queryClient, hashesOf(stale)).then(() => {
      const stillOpen = hashesOf(
        findStaleQueries().filter(({ queryHash }) => joined.has(queryHash))
      );
      return stillOpen.size > 0 ? refreshDetails(queryClient, stillOpen) : undefined;
    });
  }, [queryClient, id, rootProposalId, revision, isRevision]);
};

/**
 * The other side of `useRefreshEarlierRevisions`: that one only finds earlier cards that already
 * have data. A card whose first read was still loading then, and reads open when it arrives,
 * checks once for a cached later proposal of its chain. The revision between them can be missing
 * from the cache, so a later revision number counts, not only a direct successor. A retry keeps
 * the revision number, so it never counts. The check does not repeat, so requests stay bounded.
 */
const useRefreshWhenSuperseded = (proposal: ProposalWithMetadata | undefined): void => {
  const queryClient = useQueryClient();
  const id = proposal?.id;
  const rootProposalId = proposal?.rootProposalId;
  const revision = proposal?.revision ?? 1;
  const isOpen = !!proposal && !isReplacedProposal(proposal);

  useEffect(() => {
    if (!id || !isOpen) {
      return;
    }
    const hasCachedSuccessor = queryClient
      .getQueriesData<ProposalWithMetadata>({ queryKey: queryKeys.proposals.details })
      .some(
        ([, cached]) =>
          cached?.supersedes === id ||
          (!!rootProposalId &&
            cached?.rootProposalId === rootProposalId &&
            (cached?.revision ?? 1) > revision)
      );
    if (hasCachedSuccessor) {
      void queryClient.invalidateQueries(
        { queryKey: queryKeys.proposals.detail(id), exact: true },
        { cancelRefetch: false }
      );
    }
  }, [queryClient, id, rootProposalId, revision, isOpen]);
};

/** How often the proposals of a conversation are read while one of its cards is open. */
export const CONVERSATION_POLL_INTERVAL_MS = 15_000;

const hasChangedState = (cached: ProposalWithMetadata, listed: ProposalWithMetadata): boolean =>
  cached.status !== listed.status ||
  cached.decision !== listed.decision ||
  cached.supersededBy !== listed.supersededBy;

/**
 * Refreshes the cached details that differ from the list. A detail read at or after the start of
 * the list request can be newer than the list, so the list cannot correct it.
 *
 * A replaced card means that the server attached a card for the replacement to the conversation.
 * The chat shows that card only after it refetches the conversation, and it does so on its own
 * only for a shared conversation. So the conversation is refetched too, after the details, which
 * leaves the server time to attach the card.
 */
const refreshChangedDetails = (
  queryClient: QueryClient,
  conversationId: string,
  list: ListProposalsResponse,
  requestedAt: number
): void => {
  const cache = queryClient.getQueryCache();
  const changed = new Set<string>();
  let hasNewReplacement = false;
  for (const listed of list.proposals) {
    const query = cache.find<ProposalWithMetadata>(queryKeys.proposals.detail(listed.id), {
      exact: true,
    });
    const cached = query?.state.data;
    if (
      query &&
      cached &&
      query.state.dataUpdatedAt < requestedAt &&
      hasChangedState(cached, listed)
    ) {
      changed.add(query.queryHash);
      hasNewReplacement =
        hasNewReplacement || (isReplacedProposal(listed) && !isReplacedProposal(cached));
    }
  }
  if (changed.size > 0) {
    void refreshDetails(queryClient, changed).then(() =>
      hasNewReplacement
        ? queryClient.invalidateQueries(
            { queryKey: queryKeys.proposals.agentBuilderConversation(conversationId), exact: true },
            { cancelRefetch: false }
          )
        : undefined
    );
  }
};

/** How long a pending read blocks the next one, so that one stuck request cannot stop polling. */
const CONVERSATION_POLL_IN_FLIGHT_LIMIT_MS = CONVERSATION_POLL_INTERVAL_MS * 2;

interface PollState {
  startedAt: number;
  isInFlight: boolean;
}

/** The state of the latest list read of each conversation, for each query client. */
const pollStates = new WeakMap<QueryClient, Map<string, PollState>>();

/**
 * Lets only one timer of a conversation start a list read for each interval. A read that is
 * still pending blocks the next one, but only for two intervals. The window starts with the
 * attempt, not with its response. So a slow response does not skip the next interval, and a
 * failed attempt does not let the other cards retry at once. The caller releases the returned
 * state when its read ends. A read that was replaced releases only its own state.
 */
const claimPollSlot = (queryClient: QueryClient, conversationId: string): PollState | undefined => {
  const states = pollStates.get(queryClient) ?? new Map<string, PollState>();
  pollStates.set(queryClient, states);
  const state = states.get(conversationId);
  const age = state ? Date.now() - state.startedAt : Infinity;
  const blockedFor = state?.isInFlight
    ? CONVERSATION_POLL_IN_FLIGHT_LIMIT_MS
    : CONVERSATION_POLL_INTERVAL_MS - 1000;
  if (age < blockedFor) {
    return undefined;
  }
  const claimed = { startedAt: Date.now(), isInFlight: true };
  states.set(conversationId, claimed);
  return claimed;
};

/**
 * An open card does not poll its own proposal, so a decision made elsewhere never reaches it.
 * Instead, the conversation of the card is polled. One list reads all proposals of the
 * conversation. Polling runs while a card of the conversation is open and the tab is visible.
 * Each open card has a timer, and `claimPollSlot` lets only one of them read the list for each
 * interval, with at most one read in flight. The read compares the list with the cached details
 * once, however many cards share it. A failed read changes nothing, and the next interval tries
 * again.
 */
const usePollConversationDecisions = (proposal: ProposalWithMetadata | undefined): void => {
  const { services } = useKibana();
  const queryClient = useQueryClient();
  const { http } = services;
  const conversationId = proposal?.conversationId;
  const isOpen = !!proposal && isAwaitingDecision(proposal) && !proposal.decision;

  useEffect(() => {
    if (!http || !conversationId || !isOpen) {
      return;
    }
    const poll = async (): Promise<void> => {
      const slot = focusManager.isFocused() && claimPollSlot(queryClient, conversationId);
      if (!slot) {
        return;
      }
      const requestedAt = Date.now();
      try {
        const list = await http
          .get<ListProposalsResponse>(PROPOSALS_INTERNAL_URL, {
            version: PROPOSALS_API_VERSION,
            query: {
              conversationId,
              size: MAX_PROPOSALS_PAGE_SIZE,
              order: 'newest',
              includeActionMetadata: false,
            },
          })
          .catch(() => undefined);
        if (list) {
          refreshChangedDetails(queryClient, conversationId, list, requestedAt);
        }
      } finally {
        slot.isInFlight = false;
      }
    };
    const timer = setInterval(() => void poll(), CONVERSATION_POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [queryClient, http, conversationId, isOpen]);
};

/**
 * Retries on transient failures (network errors and 5xx responses), stops
 * after 3 attempts. 4xx errors are not transient — they indicate a caller
 * or server-configuration problem that a retry cannot fix. 501 is excluded
 * explicitly because it signals that the feature is not available on this
 * deployment (not a network blip).
 */
export const retryOnTransientError = (failureCount: number, error: unknown): boolean => {
  if (failureCount >= 3) {
    return false;
  }
  if (isHttpFetchError(error)) {
    const status = error.response?.status;
    if (status === 501) {
      return false;
    }
    return !status || status >= 500;
  }
  return true;
};

/**
 * Proposals awaiting a human, already grouped and ranked by the API (category,
 * then impact, confidence and deadline).
 *
 * `status: 'pending'` is the whole "awaiting" condition, since that status is
 * only ever valid while undecided. `excludeExpired` is still needed alongside
 * it, because it filters on the deadline *date*: between a deadline passing and
 * the gate workflow settling the record there is task lag during which it still
 * reads `pending`, and a decision nobody can make any more has no business in
 * the queue. `excludeSuperseded` drops the earlier attempts of a retried
 * proposal, so a chain of failures appears once rather than once per attempt.
 */
export const usePendingProposals = (conversationId?: string) => {
  const { services } = useKibana();
  useProposalDecisionSignal();

  return useQuery({
    queryKey: queryKeys.proposals.list(conversationId),
    queryFn: async (): Promise<ListProposalsResponse> =>
      services.http!.get<ListProposalsResponse>(PROPOSALS_INTERNAL_URL, {
        version: PROPOSALS_API_VERSION,
        query: {
          status: 'pending',
          excludeExpired: true,
          excludeSuperseded: true,
          ...(conversationId ? { conversationId } : {}),
        },
      }),
    keepPreviousData: true,
    // No baseline poll otherwise — only while a row is settling, so the badge notices the
    // action finish without the analyst having to reopen the modal to find out.
    refetchInterval: (data) => getSettlingPollInterval(data?.proposals ?? []),
    retry: retryOnTransientError,
  });
};

/**
 * The accumulated row count rather than `pages.length * size`, which is what lets a shrunk last
 * page (see `MAX_PROPOSALS_PAGE_OFFSET`) still end paging correctly. `undefined` stops it.
 */
const nextConversationProposalsOffset = (
  lastPage: ListProposalsResponse,
  pages: ListProposalsResponse[]
): number | undefined => {
  const loaded = pages.reduce((count, page) => count + page.proposals.length, 0);
  return loaded >= lastPage.total ? undefined : loaded;
};

/**
 * Every proposal on one conversation, decided or not — the investigation flyout's own proposal
 * history, as opposed to `usePendingProposals`'s cross-conversation "awaiting a human" queue.
 * Superseded rows are dropped: an earlier revision's successor carries the same ask, and a
 * failed attempt's retry carries its error as `previousExecutionError`.
 *
 * Paged rather than a single fixed-size read: the list API caps a page at
 * `MAX_PROPOSALS_PAGE_SIZE`, so an investigation with more proposals than that would otherwise
 * silently lose its oldest ones. Requesting the largest page the API allows means the common case
 * (an investigation with under 100 proposals) still resolves in one request; only a longer history
 * needs `fetchNextPage`.
 */
export const useConversationProposals = (
  conversationId: string
): UseInfiniteQueryResult<ListProposalsResponse, unknown> => {
  const { services } = useKibana();
  useProposalDecisionSignal();

  return useInfiniteQuery({
    queryKey: queryKeys.proposals.forConversation(conversationId),
    queryFn: async ({ pageParam }: { pageParam?: number }): Promise<ListProposalsResponse> =>
      services.http!.get<ListProposalsResponse>(PROPOSALS_INTERNAL_URL, {
        version: PROPOSALS_API_VERSION,
        query: {
          conversationId,
          excludeSuperseded: true,
          order: 'newest',
          size: MAX_PROPOSALS_PAGE_SIZE,
          from: pageParam ?? 0,
        },
      }),
    getNextPageParam: nextConversationProposalsOffset,
    // No `keepPreviousData`: unlike `usePendingProposals`'s cross-conversation queue, every row
    // here is actionable against `conversationId`. Showing the previous conversation's proposals
    // — un-flagged as stale — while this one loads would let an approve/dismiss click land on a
    // proposal from the investigation the analyst just navigated away from.
    refetchInterval: (data) =>
      getSettlingPollInterval((data?.pages ?? []).flatMap(({ proposals }) => proposals)),
    retry: retryOnTransientError,
  });
};

export const useProposal = (id: string | undefined) => {
  const { services } = useKibana();
  useProposalDecisionSignal();

  const query = useQuery({
    queryKey: queryKeys.proposals.detail(id),
    queryFn: async (): Promise<ProposalWithMetadata> => {
      if (!id) {
        throw new Error('proposal id is required');
      }
      return services.http!.get<ProposalWithMetadata>(
        `${PROPOSALS_INTERNAL_URL}/${encodeURIComponent(id)}`,
        {
          version: PROPOSALS_API_VERSION,
        }
      );
    },
    enabled: Boolean(id),
    refetchInterval: (data) => (data ? getSettlingPollInterval([data]) : false),
    retry: retryOnTransientError,
  });

  useRefreshEarlierRevisions(query.data);
  useRefreshWhenSuperseded(query.data);
  usePollConversationDecisions(query.data);

  return query;
};

/**
 * Both decision mutations refetch rather than reading the response body: the
 * route only releases the gating workflow, and the decision is written by that
 * workflow's post-gate steps, which run after the resume call has returned.
 *
 * Invalidating the root key (`proposals.all`) in one call sweeps every derived
 * view — platform `list`/`detail` and AlertZero `grouped`/`charts-summary` —
 * because those keys all share this prefix. A refetch that beats the post-gate
 * write reads `pending` once more; that is expected while the gate workflow
 * settles and is not a sign of a failed invalidation.
 *
 * Awaited, not fired-and-forgotten: `invalidateQueries` also refetches every
 * active matching query, and returning that promise from `onSuccess` keeps the
 * mutation itself — and therefore `useIsMutating` for it — pending until that
 * refetch lands. Without this, a submission could read as "done" the instant
 * the HTTP call returns, before the UI has any fresher data to show instead.
 *
 * Also bumps `proposalDecisionSignal`, so a host with its own isolated `QueryClient` (the
 * investigation flyout's, say, when the decision was made from the queue page's) invalidates
 * its cache too — see `useProposalDecisionSignal`.
 */
const invalidateProposals = (
  queryClient: ReturnType<typeof useQueryClient>,
  decidedInConversationId?: string
) => {
  proposalDecisionSignal.bump(decidedInConversationId);
  if (decidedInConversationId) {
    // The decision is noted in its conversation: refetch the chat so the note shows at once,
    // rather than at the chat's next poll. Not awaited, so the decision does not wait on it.
    void queryClient.invalidateQueries(
      {
        queryKey: queryKeys.proposals.agentBuilderConversation(decidedInConversationId),
        exact: true,
      },
      { cancelRefetch: false }
    );
  }
  return queryClient.invalidateQueries({ queryKey: queryKeys.proposals.all });
};

/** How often, and for how long, to poll for the decision before giving up on it. */
const DECISION_POLL_INTERVAL_MS = 750;
const DECISION_POLL_MAX_ATTEMPTS = 8;

/**
 * Polls the proposal until a read of it satisfies `isDone`, for at most
 * `DECISION_POLL_MAX_ATTEMPTS` reads. A failed read counts as not done yet.
 * Returns the read that satisfied `isDone`, if any.
 */
const pollProposal = async (
  http: HttpSetup,
  id: string,
  isDone: (proposal: ProposalWithMetadata) => boolean
): Promise<ProposalWithMetadata | undefined> => {
  for (let attempt = 0; attempt < DECISION_POLL_MAX_ATTEMPTS; attempt++) {
    try {
      const proposal = await http.get<ProposalWithMetadata>(
        `${PROPOSALS_INTERNAL_URL}/${encodeURIComponent(id)}`,
        { version: PROPOSALS_API_VERSION }
      );
      if (isDone(proposal)) {
        return proposal;
      }
    } catch {
      // Treated the same as "not done yet".
    }
    await new Promise((resolve) => setTimeout(resolve, DECISION_POLL_INTERVAL_MS));
  }
  return undefined;
};

/**
 * A 409 means the proposal moved on without this read of it: someone else decided it, or it
 * settled. Nothing polls a proposal this tab did not decide, so the stale copy would keep offering
 * a decision that can no longer be made. The refetch is awaited, so the mutation's error is shown
 * beside the current state rather than ahead of it. The write that won can still be unsearchable
 * then, so the proposal is polled until a read shows it moved on, and refetched once more.
 */
const refreshOnConflict = async (
  http: HttpSetup,
  queryClient: ReturnType<typeof useQueryClient>,
  error: unknown,
  id: string,
  hasSettled: (proposal: ProposalWithMetadata) => boolean = hasMovedOn
): Promise<void> => {
  if (!isConflict(error)) {
    return;
  }
  await invalidateProposals(queryClient);
  void pollProposal(http, id, hasSettled).then(() => invalidateProposals(queryClient));
};

/**
 * `/approve` and `/dismiss` only resume the gate — see their route handlers for why the decision
 * itself is written by the gate workflow's own post-gate step, asynchronously, after the resume
 * call already returned. Polling the proposal directly, before invalidating anything, is what
 * lets the mutation itself — and therefore `useIsMutating` everywhere `isSubmitting` reads it —
 * bridge that specific gap, rather than settling on the first refetch, which can beat the write
 * and read `pending` once more with no decision to fall back on either.
 *
 * The wait stops after `DECISION_POLL_MAX_ATTEMPTS` tries, so a slow write cannot hang the
 * mutation. `settleDecision` then marks the decision as unseen.
 *
 * Best-effort: the decide POST already succeeded by the time this runs, so a read failure here
 * (a transient network blip, a 5xx) is not a decision failure and must not be treated as one —
 * swallow it and keep polling on the same schedule rather than rejecting, which would otherwise
 * surface "could not be recorded" for a decision the gate had already released.
 */
const waitForDecision = async (http: HttpSetup, id: string): Promise<void> => {
  await pollProposal(http, id, (proposal) => Boolean(proposal.decision));
};

/**
 * Waits for the decision, then marks it unseen until a read of the proposal shows it. An approval
 * the server lifted while this waited is not marked: no read of it would ever show a decision, and
 * a row whose data already shows the lift is not rendered again to notice the mark. Returns whether
 * it was lifted.
 */
const settleDecision = async (
  http: HttpSetup,
  kind: DecisionKind,
  id: string,
  decided?: Proposal
): Promise<boolean> => {
  const releasedAt =
    kind === 'approve' && decided !== undefined && isGatelessProposal(decided)
      ? decided.gateReleasedAt
      : undefined;
  const settled = await pollProposal(
    http,
    id,
    (proposal) => Boolean(proposal.decision) || isApprovalLifted(proposal, releasedAt)
  );
  if (settled !== undefined && isApprovalLifted(settled, releasedAt)) {
    return true;
  }
  inFlightDecisions.markUnseen(kind, id, releasedAt);
  return false;
};

/**
 * Approving submits the action input the analyst was shown, so the API can
 * refuse an approval that no longer matches the record. An approval the server
 * lifted while it settled rejects once the proposal is refetched, so the card
 * shows the failure beside the proposal's current state.
 */
export const useApproveProposal = () => {
  const { services } = useKibana();
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: mutationKeys.proposals.approve,
    mutationFn: ({ id, body }: { id: string; body: ApproveProposalRequest }): Promise<Proposal> =>
      services.http!.post<Proposal>(`${PROPOSALS_INTERNAL_URL}/${encodeURIComponent(id)}/approve`, {
        version: PROPOSALS_API_VERSION,
        body: JSON.stringify(body),
      }),
    onMutate: ({ id }) => inFlightDecisions.start('approve', id),
    onSuccess: async (approved, { id }) => {
      inFlightDecisions.recordApproval(id);
      const lifted = await settleDecision(services.http!, 'approve', id, approved);
      await invalidateProposals(queryClient, lifted ? undefined : approved.conversationId);
      if (lifted) {
        throw new Error(APPROVAL_LIFTED_ERROR);
      }
    },
    onError: (error, { id }) => refreshOnConflict(services.http!, queryClient, error, id),
    onSettled: (_data, _error, { id }) => inFlightDecisions.end('approve', id),
  });
};

export const useDismissProposal = () => {
  const { services } = useKibana();
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: mutationKeys.proposals.decline,
    mutationFn: ({ id, body }: { id: string; body: DismissProposalRequest }): Promise<Proposal> =>
      services.http!.post<Proposal>(`${PROPOSALS_INTERNAL_URL}/${encodeURIComponent(id)}/dismiss`, {
        version: PROPOSALS_API_VERSION,
        body: JSON.stringify(body),
      }),
    onMutate: ({ id }) => inFlightDecisions.start('decline', id),
    onSuccess: async (dismissed, { id }) => {
      await settleDecision(services.http!, 'decline', id);
      await invalidateProposals(queryClient, dismissed.conversationId);
    },
    onError: (error, { id }) => refreshOnConflict(services.http!, queryClient, error, id),
    onSettled: (_data, _error, { id }) => inFlightDecisions.end('decline', id),
  });
};

/**
 * Marks a to-do proposal that was marked as applied as not applied. The server re-offers it as a
 * pending successor before it answers, so the proposals are refetched right away.
 */
export const useReopenProposal = () => {
  const { services } = useKibana();
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: mutationKeys.proposals.reopen,
    mutationFn: ({ id }: { id: string }): Promise<{ proposalId: string }> =>
      services.http!.post<{ proposalId: string }>(
        PROPOSAL_REOPEN_URL.replace('{id}', encodeURIComponent(id)),
        { version: PROPOSALS_API_VERSION }
      ),
    onMutate: ({ id }) => inFlightDecisions.clearUnseen(id),
    onSuccess: async ({ proposalId }) => {
      // The response names only the successor; it lives in the same conversation.
      const successor = await pollProposal(services.http!, proposalId, () => true);
      await invalidateProposals(queryClient, successor?.conversationId);
    },
    // The to-do was terminal before either reopen started, so only the successor's link shows
    // that the one that won has landed.
    onError: (error, { id }) =>
      refreshOnConflict(services.http!, queryClient, error, id, isReplacedProposal),
  });
};

/**
 * Tracks a decline that was issued elsewhere — a bulk close of an investigation releases each
 * pending proposal's gate server-side — until its decision lands. Shares the decline
 * `mutationKey`, so `useIsDecliningProposal` reads "Declining" for the row while it settles.
 * Resolves once the decision is recorded or the bounded wait gives up; it never rejects.
 *
 * Takes the `QueryClient` to track it on, since the surface that closes (the flyout's status
 * toggle) can run in a different client than the one the cards read `Declining` from. Defaults
 * to the one in context.
 *
 * `afterDecision` runs once the decision is recorded. The tracker stays open until it finishes.
 * Use it to refresh the data first, so the row never reads old data after "Declining" ends.
 */
export const useSettleDeclinedProposal = () => {
  const { services } = useKibana();
  const contextClient = useQueryClient();

  return useCallback(
    async (
      id: string,
      queryClient: QueryClient = contextClient,
      afterDecision?: () => Promise<void>
    ): Promise<void> => {
      // Built on the cache rather than through a `MutationObserver`: an observer stays attached
      // to the mutation it started, which keeps it out of garbage collection for the life of a
      // long-lived shared client. Nothing observes this one, so it is removed once settled.
      const mutationCache = queryClient.getMutationCache();
      const mutation = mutationCache.build(queryClient, {
        mutationKey: mutationKeys.proposals.decline,
        mutationFn: async ({ id: proposalId }: { id: string }): Promise<void> => {
          await waitForDecision(services.http!, proposalId);
          await afterDecision?.();
        },
        variables: { id },
      });
      try {
        await mutation.execute();
      } finally {
        mutationCache.remove(mutation);
      }
    },
    [contextClient, services.http]
  );
};

const useIsDecisionRunning = (
  kind: DecisionKind,
  mutationKey: MutationKey,
  id: string | undefined,
  decisionShown: boolean
): boolean => {
  const inThisClient =
    useIsMutating({
      mutationKey,
      predicate: (mutation) => id !== undefined && mutation.state.variables?.id === id,
    }) > 0;
  const inAnyClient = useIsDecisionInFlight(kind, id, decisionShown);
  return inThisClient || inAnyClient;
};

/**
 * Whether *this* proposal's approve/decline is currently in flight, read from the shared
 * mutation cache rather than component state — so the answer is the same for the flyout row and
 * the modal alike, and survives the modal being closed and reopened mid-submission (a local
 * `useState` tracking this would not: it dies with the component that owned it).
 *
 * `useIsMutating` only ever returns a count, so the predicate is what actually scopes it to one
 * proposal — every approve (or decline) shares the same `mutationKey`, and `variables` is the
 * `{ id, body }` a specific `mutate`/`mutateAsync` call was made with.
 *
 * The shared store adds the decisions that another `QueryClient` started, and the decisions whose
 * request ended but whose result the data of this row (`decisionShown`, see `isDecisionShown`) does
 * not show yet. This applies to the decline hook too.
 */
export const useIsApprovingProposal = (id: string | undefined, decisionShown: boolean): boolean =>
  useIsDecisionRunning('approve', mutationKeys.proposals.approve, id, decisionShown);

export const useIsReopeningProposal = (id: string | undefined): boolean =>
  useIsMutating({
    mutationKey: mutationKeys.proposals.reopen,
    predicate: (mutation) => id !== undefined && mutation.state.variables?.id === id,
  }) > 0;

export const useIsDecliningProposal = (id: string | undefined, decisionShown: boolean): boolean =>
  useIsDecisionRunning('decline', mutationKeys.proposals.decline, id, decisionShown);
