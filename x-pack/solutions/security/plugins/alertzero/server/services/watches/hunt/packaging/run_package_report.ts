/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { ActionCatalogEntry } from '@kbn/alertzero-common';
import type { VersionedAttachment } from '@kbn/agent-builder-common';
import type {
  PackageReportInput,
  PackageReportOutput,
} from '../../../../../common/step_types/package_report';
import type { ResolveHostEnrollment } from '../../../fleet/resolve_host_enrollment';
import {
  resolveProposals,
  type AppendAlsoRaisedBy,
  type CountExistingProposals,
  type ResolvedProposals,
  type ResolveProposalSlot,
} from '../../../proposals/dedup';

import { buildHuntInvestigationConversationId } from '../common/hunt_investigation_id';
import {
  buildMatchReviewProposal,
  buildProposalSummaryBullets,
  collectUnconfirmedMatches,
  decideMatchHandling,
  decidePackageReport,
} from './decide_package_report';
import {
  buildCleanInvestigationSummary,
  buildInvestigationSummary,
} from './build_investigation_summary';
import type { DedupedCoverageGaps } from './dedupe_coverage_gaps';
import {
  dedupeCoverageGaps,
  describeGapLists,
  onlyUnlinkedGaps,
  gapConsequencePhrase,
  retiredPhrase,
  unlinkedConsequencePhrase,
  isHuntUnfinished,
} from './dedupe_coverage_gaps';
import { buildCoverageSubject } from './coverage_ki_id';
import { deriveCleanCoverageSubjects } from './derive_clean_coverage_subjects';
import { deriveCoverageSubjects } from './derive_coverage_subjects';
import type { EsReportContextClient } from './load_report_hunt_context';
import { loadReportHuntContext } from './load_report_hunt_context';
import { readCurrentRunState, readUnconfirmedFindingHosts } from './read_current_run_state';
import type { RehydrateProcessSelectors } from './rehydrate_process_selectors';
import type {
  CoordinatorInputs,
  CoverageSubject,
  CoverageWriteResult,
  UnconfirmedMatch,
  UnresolvedMintPayload,
} from './types';

/** Keeps the Investigation's summary short; the report-scoped KI carries the full list. */
const MAX_CLOSURE_GAP_CHARS = 500;

export class PackageReportIdentityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PackageReportIdentityError';
  }
}

export type ListRespondActions = (
  spaceId: string
) => Promise<{ ok: true; actions: ActionCatalogEntry[] } | { ok: false; reason: 'catalog_error' }>;

export type WriteCoverageKis = (subjects: CoverageSubject[]) => Promise<CoverageWriteResult>;

/**
 * Whether the Investigation has a Proposal still open (`pending` or `executing`), i.e. one an
 * analyst or an in-flight action still depends on. Deliberately narrower than
 * {@link CountExistingProposals}: a settled Proposal is no reason to hold a clean-run dismissal.
 */
export type HasOpenProposal = (investigationConversationId: string) => Promise<boolean>;

type DismissHold = Extract<PackageReportOutput, { status: 'packaged' }>['dismissHold'];

export interface RunPackageReportDeps {
  listRespondActions: ListRespondActions;
  writeCoverageKis: WriteCoverageKis;
  resolveHostEnrollment: ResolveHostEnrollment;
  rehydrateProcessSelectors: RehydrateProcessSelectors;
  countExistingProposals: CountExistingProposals;
  /** Where each finding's Proposal goes: a free id, or the live Proposal to converge onto. */
  resolveProposalSlot: ResolveProposalSlot;
  /** Adds this Investigation to the live Proposal's comment when a finding converges onto it. */
  appendAlsoRaisedBy: AppendAlsoRaisedBy;
  /**
   * *Internal*-user ES client for the no-hit coverage `threat_summary` / severity preference
   * (`loadReportHuntContext`). Only read on the no-hit branch, which has no current-run SSE to
   * fall back to from this helper's own failure; a thin synthetic string stands in instead.
   * Optional so a caller without the threat-reports index wired up still packages. Must not be
   * the step's scoped client: the hunt worker's service-account role has no grant at all on
   * `.kibana-threat-reports`, so a scoped search there silently returns zero hits rather than
   * erroring (see `loadReportHuntContext`'s doc comment).
   */
  getEsReportContextClient?: () => EsReportContextClient;
  /** Logs a threat report load failure; absent, the failure is silent. */
  logger?: Logger;
  hasOpenProposal: HasOpenProposal;
}

/**
 * Decides whether a clean-run dismissal may proceed. `decidePackageReport` is pure and cannot do
 * this lookup, so it lives here. Fails closed: if the lookup throws, the Investigation stays open.
 *
 * Closes the steady-state case only, not the create window: the packaging workflow dispatches
 * each gate with `workflow.executeAsync` and releases its concurrency slot before any gate has
 * actually created its Proposal. A clean run that lands in that window sees no open Proposal and
 * still dismisses, stranding the decision the Proposal is about to carry. The per-subject ids
 * that keep two runs from creating one Proposal twice do not help here: this asks a different
 * question (is anything open on this Investigation), of a search that lags a write. Do not read
 * this guard as having closed the invariant.
 */
const resolveDismissHold = async (
  hasOpenProposal: HasOpenProposal,
  investigationConversationId: string
): Promise<DismissHold> => {
  try {
    return (await hasOpenProposal(investigationConversationId)) ? 'open_proposal' : 'none';
  } catch {
    return 'check_failed';
  }
};

/** The gap lists as sentences of a closure summary, each with a leading space. */
const namedGapLists = (gaps?: DedupedCoverageGaps): string =>
  gaps
    ? describeGapLists(gaps, { maxChars: MAX_CLOSURE_GAP_CHARS })
        .map((line) => ` ${line}.`)
        .join('')
    : '';

/**
 * The closing line for a run that cleared no hit. A retired run never says "nothing matched":
 * part of the report was not searched, so the claim would be false. With no gap list (a Worker that
 * does not forward one) it drops the count rather than falling back to the clean wording. A hunt
 * that did not finish recorded no result, so it claims nothing about hits at all.
 */
const buildNoHitClosureSummary = ({
  reportId,
  dismissHold,
  retired,
  unsearched,
}: {
  reportId: string;
  dismissHold: DismissHold;
  retired: boolean;
  /** The gaps of a retired run; this closure summary is the Investigation's own, so it names them. */
  unsearched?: DedupedCoverageGaps;
}): string => {
  const gaps = unsearched && unsearched.gaps.length > 0 ? unsearched : undefined;
  const unfinished = isHuntUnfinished(gaps);
  const found = unfinished
    ? `Hunt for report ${reportId} did not finish, so it is unknown whether the environment has a hit`
    : `Hunt for report ${reportId} found no confirmed hits`;
  const nothingSearched = gaps?.gaps.some(({ reason }) => reason === 'nothing_searched') ?? false;
  if (dismissHold !== 'none') {
    const unlinkedPhrase = gaps ? unlinkedConsequencePhrase(gaps) : undefined;
    const held =
      dismissHold === 'open_proposal'
        ? 'it still has a pending or executing Proposal from an earlier run.'
        : 'could not verify whether it has an open Proposal.';
    const unsearchedClause = unfinished
      ? ''
      : nothingSearched
        ? ', but no search ran'
        : retired
          ? `, but ${[
              ...(gaps && onlyUnlinkedGaps(gaps)
                ? []
                : ['part of the report could not be searched']),
              ...(unlinkedPhrase ? [unlinkedPhrase] : []),
            ].join(' and ')}`
          : '';
    return `${found}${unsearchedClause}. Leaving the Investigation open: ${held}`;
  }
  if (!retired) {
    return `${found}. Closing: nothing in this environment matched the report at the confirming-index bar.`;
  }
  if (unfinished) {
    return `${found}. Closing: the report is retired without a finished hunt.`;
  }
  if (nothingSearched) {
    return 'Hunt Watch searched nothing for this report. This is not a statement that the environment is clean.';
  }
  const consequence = gaps
    ? gapConsequencePhrase(gaps)
    : 'part of the report could not be searched';
  return `${found}, but ${consequence}.${namedGapLists(gaps)} Closing: ${retiredPhrase(gaps)}.`;
};

/** How many matches the review recommendation holds: all once it exists, none when it could not be settled. */
const flaggedMatchCount = ({
  review,
  matches,
  resolved: { proposals, converged, alreadyOpenSubjectKeys, mintSuppression },
}: {
  review: UnresolvedMintPayload;
  matches: UnconfirmedMatch[];
  resolved: Pick<
    ResolvedProposals<UnresolvedMintPayload>,
    'proposals' | 'converged' | 'alreadyOpenSubjectKeys' | 'mintSuppression'
  >;
}): number => {
  if (mintSuppression === 'check_failed') return 0;
  const exists =
    proposals.some(({ subjectKey }) => subjectKey === review.subjectKey) ||
    alreadyOpenSubjectKeys.includes(review.subjectKey) ||
    converged.some(({ title }) => title === review.title);
  return exists ? matches.length : 0;
};

/**
 * A retired run with no confirmed hit and matches nothing ties to it: one review recommendation
 * keeps the Investigation open, so it is never dismissed and never waits on an earlier Proposal.
 */
const packageMatchReview = async ({
  spaceId,
  reportId,
  investigationConversationId,
  coordinator,
  matches,
  deps,
}: {
  spaceId: string;
  reportId: string;
  investigationConversationId: string;
  coordinator: CoordinatorInputs;
  matches: UnconfirmedMatch[];
  deps: RunPackageReportDeps;
}): Promise<PackageReportOutput> => {
  const reportContext = deps.getEsReportContextClient
    ? await loadReportHuntContext({
        esClient: deps.getEsReportContextClient(),
        spaceId,
        reportId,
        logger: deps.logger,
      })
    : undefined;
  const review = buildMatchReviewProposal({ conversationId: investigationConversationId, matches });
  const resolved = await resolveProposals({
    candidates: [review],
    investigationConversationId,
    spaceId,
    deps,
  });
  const { proposals, converged, alreadyOpenCount, expectedProposalCount, mintSuppression } =
    resolved;
  const flaggedMatches = flaggedMatchCount({ review, matches, resolved });
  const unsearched = dedupeCoverageGaps(coordinator.coverageGaps);
  const subjects = deriveCleanCoverageSubjects({
    spaceId,
    reportId,
    inputs: coordinator,
    reportContext,
    severity: reportContext?.severity,
    investigationSummary: buildCleanInvestigationSummary({
      inputs: coordinator,
      reportContext,
      retired: true,
      unsearched,
      matchReview: {
        minted: proposals.length,
        converged,
        alreadyOpen: alreadyOpenCount,
        mintSuppression,
      },
    }),
    investigationConversationId,
    unsearched,
  });
  const coverage = await deps.writeCoverageKis(subjects);
  const { bullets: proposalBullets, omittedCount: omittedProposalCount } =
    buildProposalSummaryBullets(proposals);
  const flagged = flaggedMatches === 1 ? '1 match was' : `${flaggedMatches} matches were`;

  return {
    status: 'packaged',
    coverage,
    proposals,
    converged,
    alreadyOpenCount,
    proposalBullets,
    omittedProposalCount,
    dismiss: false,
    dismissHold: 'none',
    closureSummary: `${buildNoHitClosureSummary({
      reportId,
      dismissHold: 'none',
      retired: true,
      unsearched,
    })}${flaggedMatches > 0 ? ` ${flagged} flagged for review in an Analyst recommendation.` : ''}`,
    expectedProposalCount,
    mintSuppression,
    unconfirmedMatches: flaggedMatches,
  };
};

/**
 * Orchestrates packaging for one Investigation run. Throws
 * {@link PackageReportIdentityError} when the conversation id does not match the report
 * binding; returns typed `run_incomplete` when the run claimed a hit whose current-run SSE
 * state cannot be read, when fewer current-run SSEs were found than the hunt prepared (a
 * partial `attach_sse` foreach), and when a hunt that did not complete and will be retried left
 * nothing to package. A no-hit hunt that settled packages as a dismissal: `success` as a clean
 * one, `retired_incomplete` as one that names what was never searched. A `retired_incomplete` run
 * with untied Behavior Hunt matches also proposes one review recommendation and is not dismissed.
 */
export const runPackageReport = async ({
  spaceId,
  reportId,
  investigationConversationId,
  runId,
  huntStatus,
  hasConfirmedHit,
  expectedSseCount,
  coordinator = {},
  attachments,
  deps,
}: {
  spaceId: string;
  reportId: string;
  investigationConversationId: string;
  runId: string;
  huntStatus: PackageReportInput['huntStatus'];
  hasConfirmedHit: boolean;
  /**
   * Number of SSE attachments the hunt child prepared for this run (`hunt.yaml`'s `sse_count`
   * output). Compared against what `readCurrentRunState` actually found: `attach_sse`'s
   * `foreach` swallows a per-item attach failure with `continue`, so a shortfall here is
   * otherwise invisible -- packaging would read the attachments that did land and proceed as
   * if the run were complete, silently dropping whichever finding failed to attach.
   *
   * Undefined skips the check below rather than failing closed: an already-installed Worker
   * that has not yet picked up the call site supplying this field (it keeps its previous YAML
   * until it is re-rendered)
   * must not have every packaging call start erroring just because this step's own schema
   * changed out from under it -- that would turn a staleness gap into an outage.
   */
  expectedSseCount: number | undefined;
  /**
   * The coordinator result the hunt child passed along. A clean run leaves no SSE, so this is
   * the only place its Tier 2 targets and executed queries exist; absent (an older Worker) it
   * degrades the coverage KI's `data_sources` / `validated_esql`, never fails packaging.
   */
  coordinator?: CoordinatorInputs;
  attachments: VersionedAttachment[] | undefined;
  deps: RunPackageReportDeps;
}): Promise<PackageReportOutput> => {
  const expectedId = buildHuntInvestigationConversationId({ spaceId, reportId });
  if (investigationConversationId !== expectedId) {
    throw new PackageReportIdentityError(
      `investigationConversationId does not match hunt:report:${spaceId}|${reportId} binding`
    );
  }

  const state = await readCurrentRunState({
    attachments,
    reportId,
    runId,
    resolveHostEnrollment: deps.resolveHostEnrollment,
    rehydrateProcessSelectors: deps.rehydrateProcessSelectors,
  });
  const confirmedFindingsShort =
    state !== undefined && expectedSseCount !== undefined && state.sseCount < expectedSseCount;
  const findingHosts = readUnconfirmedFindingHosts({ attachments, reportId, runId });
  const matches = collectUnconfirmedMatches({
    behaviors: coordinator.behaviors,
    corroboratedTechniques: state?.corroboratedTechniques,
    findingHosts,
  });
  // `attach_unconfirmed_sse` continues on failure, so a Needs review finding can be missing
  // while the coordinator still lists its match.
  const attachedUnconfirmedCount = Object.keys(findingHosts).length;
  const reviewFindingsMissing = matches.length > attachedUnconfirmedCount;
  const matchHandling = decideMatchHandling({
    huntStatus,
    hasConfirmedHit,
    confirmedFindingsMissing: (hasConfirmedHit && state === undefined) || confirmedFindingsShort,
    matchCount: matches.length,
    reviewFindingsMissing,
  });
  // Same shortfall idea as `expectedSseCount` for confirmed findings: a no-hit run must not close
  // as reviewed when a Needs review finding never landed. Beside a hit the table above drops the
  // review recommendation instead, so the confirmed Proposals still mint.
  if (matchHandling === 'review_without_hit' && reviewFindingsMissing) {
    return {
      status: 'run_incomplete',
      reason: `Hunt prepared ${matches.length} Needs review finding(s) but only ${attachedUnconfirmedCount} were found for runId=${runId}; the remainder failed to attach`,
    };
  }

  if (matchHandling === 'review_without_hit') {
    return packageMatchReview({
      spaceId,
      reportId,
      investigationConversationId,
      coordinator,
      matches,
      deps,
    });
  }

  if (!state) {
    // The coordinator emits an SSE attachment only for a confirmed hit, so a run that
    // cleared no hit legitimately has no current-run state to read. That is the normal
    // outcome of a hunt and has to close the Investigation, not strand it: treat it as a
    // dismissal. Reaching here with a confirmed hit means the state really is missing
    // (a rerun colliding on the attachment id, or a failed attach), which stays
    // `run_incomplete` so the Worker reports the sweep as partial.
    //
    // Only a settled hunt may close, though. The hunt-once gate keys on `evidence.last_hunted_at`,
    // which the hunt writes only for a run it considers recorded. Three cases:
    //  - `success`: settled and clean; nothing matched at the confirming-index bar.
    //  - `retired_incomplete`: settled but not clean. The gate is stamped because a rerun cannot
    //    close the gap, so no later sweep comes back to this report; the dismissal says part of it
    //    was never searched rather than claiming nothing matched.
    //  - `partial` / `failed`: not settled. The report stays eligible and a later sweep hunts it
    //    again, so closing here would have that sweep write its findings -- a real hit included --
    //    into an Investigation this run had already closed.
    const retired = huntStatus === 'retired_incomplete';
    // A hunt that did not finish attaches nothing, so a hit here is one an earlier run recorded,
    // which the report kept, whether or not this attempt retired it. That run's coverage KI,
    // Proposals and open Investigation stand: overwriting the KI or closing as unknown would
    // downgrade the hit.
    if (
      hasConfirmedHit &&
      coordinator.coverageGaps?.some(({ reason }) => reason === 'hunt_unfinished')
    ) {
      return {
        status: 'packaged',
        coverage: { written: [], skipped: [] },
        proposals: [],
        converged: [],
        alreadyOpenCount: 0,
        proposalBullets: [],
        omittedProposalCount: 0,
        dismiss: false,
        dismissHold: 'none',
        closureSummary: `Hunt for report ${reportId} did not finish, and the report keeps the confirmed hit an earlier run recorded, so this run changed nothing on the Investigation.`,
        expectedProposalCount: 0,
        mintSuppression: 'none',
        unconfirmedMatches: 0,
      };
    }
    if (!hasConfirmedHit && (huntStatus === 'success' || retired)) {
      // No SSE exists here, so the coordinator result the hunt child passed along is the only
      // source for the executed Tier 2 queries and the dataset hint. The report supplies the
      // threat story; a failed or missing load degrades to what the inputs alone can say
      // instead of failing packaging.
      const reportContext = deps.getEsReportContextClient
        ? await loadReportHuntContext({
            esClient: deps.getEsReportContextClient(),
            spaceId,
            reportId,
            logger: deps.logger,
          })
        : undefined;
      const dismissHold = await resolveDismissHold(
        deps.hasOpenProposal,
        investigationConversationId
      );
      const unsearched = retired ? dedupeCoverageGaps(coordinator.coverageGaps) : undefined;
      const subjects = deriveCleanCoverageSubjects({
        spaceId,
        reportId,
        inputs: coordinator,
        reportContext,
        severity: reportContext?.severity,
        investigationSummary: buildCleanInvestigationSummary({
          inputs: coordinator,
          reportContext,
          dismissHold,
          retired,
          unsearched,
        }),
        investigationConversationId,
        unsearched,
      });
      // A report about a technology this environment holds no data for gives a rule nothing to
      // query, so the coverage item would only ask Detection Watch for a rule that cannot work.
      // The subjects are returned as skipped so the output still says what was not written.
      const noDataGap = unsearched?.gaps.find(({ reason }) => reason === 'no_data_for_technology');
      const coverage: CoverageWriteResult = noDataGap
        ? {
            written: [],
            skipped: subjects.map(({ kiId, reportId: subjectReportId, technique }) => ({
              kiId,
              subject: buildCoverageSubject({ reportId: subjectReportId, techniqueId: technique }),
              reason: 'no_data_for_technology',
            })),
          }
        : await deps.writeCoverageKis(subjects);
      return {
        status: 'packaged',
        coverage,
        proposals: [],
        converged: [],
        alreadyOpenCount: 0,
        proposalBullets: [],
        omittedProposalCount: 0,
        dismiss: dismissHold === 'none',
        dismissHold,
        closureSummary: buildNoHitClosureSummary({
          reportId,
          dismissHold,
          retired,
          unsearched,
        }),
        expectedProposalCount: 0,
        mintSuppression: 'none',
        unconfirmedMatches: 0,
      };
    }
    return {
      status: 'run_incomplete',
      reason: hasConfirmedHit
        ? `No current-run SSE attachment for runId=${runId}`
        : `Hunt did not complete (status=${huntStatus}), so there is no verdict to record for runId=${runId}${
            huntStatus === 'partial' ? '; the report stays eligible for a later sweep' : ''
          }`,
    };
  }

  // A partial `attach_sse` foreach (some items attached, some swallowed a failure via
  // `continue`) leaves a non-empty but short current-run state -- the gap the `!state`
  // branch above cannot see, since it only catches a total miss. Reported the same way as a
  // total miss: `run_incomplete`, not packaged off an incomplete finding set.
  if (confirmedFindingsShort) {
    return {
      status: 'run_incomplete',
      reason: `Hunt prepared ${expectedSseCount} significant security event attachment(s) but only ${state.sseCount} were found for runId=${runId}; the remainder failed to attach`,
    };
  }

  const catalog = await deps.listRespondActions(spaceId);
  const decided = decidePackageReport({
    conversationId: investigationConversationId,
    state,
    catalog,
  });

  // Hit path: the threat story is the finding's own hypothesis. The report is loaded only as a
  // fallback, when a finding carries no hypothesis (the mapper's generic sentence counts as
  // none). Severity always comes from the SSE, so it does not depend on whether that load ran.
  const needsReport = state.findings.some((finding) => finding.hypothesis === undefined);
  const reportContext =
    needsReport && deps.getEsReportContextClient
      ? await loadReportHuntContext({
          esClient: deps.getEsReportContextClient(),
          spaceId,
          reportId,
          logger: deps.logger,
        })
      : undefined;
  const matchReview =
    matchHandling === 'review_beside_hit'
      ? buildMatchReviewProposal({ conversationId: investigationConversationId, matches })
      : undefined;
  const dismissed = decided.dismiss && matchReview === undefined;
  const dismissHold: DismissHold = dismissed
    ? await resolveDismissHold(deps.hasOpenProposal, investigationConversationId)
    : 'none';
  const candidates = [...decided.proposals, ...(matchReview ? [matchReview] : [])];

  // Only a run that would otherwise mint something needs the lookup: a dismissal (no confirmed
  // hit) has no proposals to suppress, and `decidePackageReport` never returns `dismiss: false`
  // with an empty `proposals` (the analyst-recommendation fallback always fills it).
  const resolved: ResolvedProposals<UnresolvedMintPayload> =
    candidates.length === 0
      ? {
          proposals: [],
          converged: [],
          alreadyOpenSubjectKeys: [],
          alreadyOpenCount: 0,
          existingProposalCount: 0,
          expectedProposalCount: 0,
          mintSuppression: 'none',
        }
      : await resolveProposals({
          candidates,
          investigationConversationId,
          spaceId,
          deps,
        });
  const { proposals, converged, alreadyOpenCount, alreadyOpenSubjectKeys, mintSuppression } =
    resolved;
  const isConfirmed = (subjectKey: string): boolean => subjectKey !== matchReview?.subjectKey;

  // A confirmed hit still reaches here when the hunt retired the report
  // (`incomplete_final` stamped the gate). Name the gaps on the report-scoped subject and in
  // the Investigation summary so the SSE path does not look like a clean full search.
  const unsearched =
    huntStatus === 'retired_incomplete' ? dedupeCoverageGaps(coordinator.coverageGaps) : undefined;

  const subjects = deriveCoverageSubjects({
    spaceId,
    state: {
      ...state,
      severity: state.severity ?? reportContext?.severity,
      investigationSummary: buildInvestigationSummary({
        state,
        decided: {
          dismiss: decided.dismiss,
          proposals: proposals.filter(({ subjectKey }) => isConfirmed(subjectKey)),
        },
        mintSuppression,
        dismissHold,
        converged,
        alreadyOpen: alreadyOpenSubjectKeys.filter(isConfirmed).length,
        unsearched,
      }),
      coordinator,
      reportContext,
      unsearched,
    },
    investigationConversationId,
  });
  const coverage = await deps.writeCoverageKis(subjects);

  // Threaded through to the packaging workflow's per-Proposal gate fan-out as a plain
  // workflow input (`hunt_package_report.yaml`'s `dispatch_gate` step) — the settlement
  // barrier each gate checks before closing the Investigation. Not persisted to
  // conversation metadata: the platform `investigation` template's schema has no room
  // for it.
  const { expectedProposalCount } = resolved;

  const { bullets: proposalBullets, omittedCount: omittedProposalCount } =
    buildProposalSummaryBullets(proposals);

  return {
    status: 'packaged',
    coverage,
    proposals,
    converged,
    alreadyOpenCount,
    proposalBullets,
    omittedProposalCount,
    // Not forced to `true`: a confirmed hit is not benign, even when this run mints nothing for
    // it. Accepted consequence, not an oversight: every finding may have converged onto a live
    // Proposal (this Investigation's own, or another's), in which case no gate of this run exists
    // to close the Investigation, and it stays open until an analyst does so by hand. The journal
    // line written for each converged finding says where it went, which keeps the finding visible
    // rather than silently closed. Whether such an Investigation should close itself, with a
    // pointer to the Proposal, is a decision left for a follow-up.
    dismiss: dismissed && dismissHold === 'none',
    dismissHold,
    // The Investigation's own summary once its Proposals settle. A retired run says so here
    // too, the way the no-hit closure does, or the closed Investigation reads as a full search.
    closureSummary:
      unsearched && unsearched.gaps.length > 0
        ? `${decided.closureSummary} ${gapConsequencePhrase(unsearched)}, so ${retiredPhrase(
            unsearched
          )}.${namedGapLists(unsearched)}`
        : decided.closureSummary,
    expectedProposalCount,
    mintSuppression,
    unconfirmedMatches: matchReview
      ? flaggedMatchCount({ review: matchReview, matches, resolved })
      : 0,
  };
};
