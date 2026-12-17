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
import { buildProposalSummaryBullets, decidePackageReport } from './decide_package_report';
import {
  buildCleanInvestigationSummary,
  buildInvestigationSummary,
} from './build_investigation_summary';
import {
  dedupeCoverageGaps,
  describeGaps,
  gapCountPhrase,
  isHuntUnfinished,
} from './dedupe_coverage_gaps';
import { buildCoverageSubject } from './coverage_ki_id';
import { parseNoDataGapDetail } from '../common/no_data_gap_detail';
import { deriveCleanCoverageSubjects } from './derive_clean_coverage_subjects';
import { deriveCoverageSubjects } from './derive_coverage_subjects';
import type { EsReportContextClient } from './load_report_hunt_context';
import { loadReportHuntContext } from './load_report_hunt_context';
import { readCurrentRunState } from './read_current_run_state';
import type { RehydrateProcessSelectors } from './rehydrate_process_selectors';
import type {
  CoordinatorInputs,
  CoverageSubject,
  CoverageWriteResult,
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
  unfinished,
  nothingSearched,
  noDataForTechnology,
  gapPhrase,
  gapDescription,
}: {
  reportId: string;
  dismissHold: DismissHold;
  retired: boolean;
  unfinished: boolean;
  /** The run recorded that no search ran at all, whatever else it also could not search. */
  nothingSearched: boolean;
  /** The technology the run skipped Behavior Hunt for because the environment has no data for it. */
  noDataForTechnology?: string;
  gapPhrase?: string;
  /** What was not searched, bounded; this closure summary is the Investigation's own summary. */
  gapDescription?: string;
}): string => {
  const found = unfinished
    ? `Hunt for report ${reportId} did not finish, so it is unknown whether the environment has a hit`
    : `Hunt for report ${reportId} found no confirmed hits`;
  if (dismissHold !== 'none') {
    const held =
      dismissHold === 'open_proposal'
        ? 'it still has a pending or executing Proposal from an earlier run.'
        : 'could not verify whether it has an open Proposal.';
    const unsearchedClause = unfinished
      ? ''
      : nothingSearched
        ? ', but no search ran'
        : retired
          ? ', but part of the report could not be searched'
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
    const why =
      noDataForTechnology === undefined
        ? ''
        : ` Behavior Hunt was skipped because this environment has no data for ${noDataForTechnology}.`;
    return `Hunt Watch searched nothing for this report.${why} This is not a statement that the environment is clean.`;
  }
  const unsearched = gapPhrase
    ? `${gapPhrase} left part of the report unsearched`
    : 'part of the report could not be searched';
  const named = gapDescription ? ` Not searched: ${gapDescription}.` : '';
  return `${found}, but ${unsearched}.${named} Closing: the report is retired without a full search.`;
};

/**
 * Orchestrates packaging for one Investigation run. Throws
 * {@link PackageReportIdentityError} when the conversation id does not match the report
 * binding; returns typed `run_incomplete` when the run claimed a hit whose current-run SSE
 * state cannot be read, when fewer current-run SSEs were found than the hunt prepared (a
 * partial `attach_sse` foreach), and when a hunt that did not complete and will be retried left
 * nothing to package. A no-hit hunt that settled packages as a dismissal: `success` as a clean
 * one, `retired_incomplete` as one that names what was never searched.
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
      const hasGaps = unsearched !== undefined && unsearched.gaps.length > 0;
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
          unfinished: isHuntUnfinished(unsearched),
          nothingSearched:
            unsearched?.gaps.some(({ reason }) => reason === 'nothing_searched') ?? false,
          noDataForTechnology: noDataGap
            ? (parseNoDataGapDetail(noDataGap.detail)?.technology ??
              'the technology the report is about')
            : undefined,
          gapPhrase: hasGaps ? gapCountPhrase(unsearched) : undefined,
          gapDescription: hasGaps ? describeGaps(unsearched, MAX_CLOSURE_GAP_CHARS) : undefined,
        }),
        expectedProposalCount: 0,
        mintSuppression: 'none',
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
  if (expectedSseCount !== undefined && state.sseCount < expectedSseCount) {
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
  const dismissHold: DismissHold = decided.dismiss
    ? await resolveDismissHold(deps.hasOpenProposal, investigationConversationId)
    : 'none';

  // Only a run that would otherwise mint something needs the lookup: a dismissal (no confirmed
  // hit) has no proposals to suppress, and `decidePackageReport` never returns `dismiss: false`
  // with an empty `proposals` (the analyst-recommendation fallback always fills it).
  const resolved: ResolvedProposals<UnresolvedMintPayload> = decided.dismiss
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
        candidates: decided.proposals,
        investigationConversationId,
        spaceId,
        deps,
      });
  const { proposals, converged, alreadyOpenCount, mintSuppression } = resolved;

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
        decided: { dismiss: decided.dismiss, proposals },
        mintSuppression,
        dismissHold,
        converged,
        alreadyOpen: alreadyOpenCount,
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
    dismiss: decided.dismiss && dismissHold === 'none',
    dismissHold,
    // The Investigation's own summary once its Proposals settle. A retired run says so here
    // too, the way the no-hit closure does, or the closed Investigation reads as a full search.
    closureSummary:
      unsearched && unsearched.gaps.length > 0
        ? `${decided.closureSummary} ${gapCountPhrase(
            unsearched
          )} left part of the report unsearched, so the report is retired without a full search. Not searched: ${describeGaps(
            unsearched,
            MAX_CLOSURE_GAP_CHARS
          )}.`
        : decided.closureSummary,
    expectedProposalCount,
    mintSuppression,
  };
};
