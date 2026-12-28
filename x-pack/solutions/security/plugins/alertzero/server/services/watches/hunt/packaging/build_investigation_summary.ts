/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isUnlinkedExecution } from '@kbn/alertzero-common';
import { techniqueLabel } from './coverage_text';
import {
  describeGapLists,
  gapConsequencePhrase,
  retiredPhrase,
  isHuntUnfinished,
  type DedupedCoverageGaps,
} from './dedupe_coverage_gaps';
import type { ReportHuntContext } from './load_report_hunt_context';
import { toCoverageBehaviors } from './select_coverage_behavior';
import type { CoordinatorInputs, CurrentRunState, DecidePackageReportResult } from './types';

/** CE's attribute string cap. */
export const MAX_INVESTIGATION_SUMMARY_CHARS = 10_000;
/** Cap on the "Not searched" gap list so a long list cannot crowd the rest of the summary. */
const MAX_NOT_SEARCHED_CHARS = 800;

const formatWindow = (window?: { from: string; to: string }): string =>
  window ? ` Window: ${window.from.slice(0, 10)} → ${window.to.slice(0, 10)}.` : '';

/**
 * Joins complete sections in priority order and stops at the CE cap. A section that does not
 * fit is dropped whole, and so is an evidence line, and the cut is counted in a trailing note
 * rather than hidden behind an ellipsis: nothing kept is ever cut mid-string.
 */
const assembleSummary = ({
  sections,
  evidenceLines,
  evidenceIndex,
}: {
  sections: string[];
  /** Evidence lines, appended as their own section at `evidenceIndex`. */
  evidenceLines: string[];
  evidenceIndex: number;
}): string => {
  const budget = MAX_INVESTIGATION_SUMMARY_CHARS - 80; // room for the omission note
  // Evidence is the only part that can run long, so it fills what the sections after it leave
  // free rather than crowding them out.
  const reservedAfterEvidence = sections
    .slice(evidenceIndex)
    .reduce((total, text) => total + text.length + 1, 0);
  const kept: string[] = [];
  let used = 0;
  let omittedSections = 0;
  let omittedEvidence = 0;

  const ordered: Array<{ kind: 'text'; text: string } | { kind: 'evidence' }> = [
    ...sections.slice(0, evidenceIndex).map((text) => ({ kind: 'text' as const, text })),
    ...(evidenceLines.length > 0 ? [{ kind: 'evidence' as const }] : []),
    ...sections.slice(evidenceIndex).map((text) => ({ kind: 'text' as const, text })),
  ];

  for (const entry of ordered) {
    if (entry.kind === 'text') {
      if (used + entry.text.length + 1 > budget) {
        omittedSections += 1;
      } else {
        kept.push(entry.text);
        used += entry.text.length + 1;
      }
      continue;
    }
    const header = 'Evidence:';
    if (used + header.length + 1 > budget) {
      omittedSections += 1;
      continue;
    }
    const lines: string[] = [header];
    used += header.length + 1;
    for (const line of evidenceLines) {
      const bullet = `- ${line}`;
      if (used + bullet.length + 1 + reservedAfterEvidence > budget) {
        omittedEvidence += 1;
      } else {
        lines.push(bullet);
        used += bullet.length + 1;
      }
    }
    kept.push(lines.join('\n'));
  }

  const notes = [
    ...(omittedEvidence > 0 ? [`(+${omittedEvidence} evidence lines omitted)`] : []),
    ...(omittedSections > 0 ? [`(+${omittedSections} sections omitted)`] : []),
  ];
  return [...kept, ...notes].join('\n');
};

/**
 * The packaging outcome, from what was actually minted rather than what was decided: a run whose
 * look-up failed proposed nothing, one whose findings a live Proposal already covers proposed
 * nothing new, and one held open was not dismissed.
 */
const packagingLine = ({
  decided,
  mintSuppression,
  dismissHold,
  proposalTitles,
  convergedTitles,
  alreadyOpen,
}: {
  decided: Pick<DecidePackageReportResult, 'dismiss' | 'proposals'>;
  mintSuppression: 'none' | 'check_failed';
  dismissHold: 'none' | 'open_proposal' | 'check_failed';
  proposalTitles: string[];
  /** Titles of the proposals another Investigation already holds, which this run did not repeat. */
  convergedTitles: Array<string | undefined>;
  /** Findings a live Proposal this Investigation already holds covers, so none was created. */
  alreadyOpen: number;
}): string => {
  const converged = convergedTitles.length;
  const convergedNote =
    converged > 0
      ? `${converged} already raised by another Investigation${
          convergedTitles.some(Boolean) ? ` (${convergedTitles.filter(Boolean).join('; ')})` : ''
        }`
      : undefined;
  const alreadyOpenNote =
    alreadyOpen > 0 ? `${alreadyOpen} already open on this Investigation` : undefined;
  const covered = [convergedNote, alreadyOpenNote].filter(Boolean).join('; ');
  if (mintSuppression === 'check_failed') {
    return 'Packaging: no new proposals, existing proposals could not be checked';
  }
  if (decided.dismiss && dismissHold === 'open_proposal') {
    return 'Packaging: no new proposals, left open for a pending proposal from an earlier run';
  }
  if (decided.dismiss && dismissHold === 'check_failed') {
    return 'Packaging: no new proposals, left open because existing proposals could not be checked';
  }
  if (decided.dismiss) return 'Packaging: dismissed, no proposals';
  if (decided.proposals.length === 0) {
    return covered
      ? `Packaging: no new proposals, ${covered}`
      : 'Packaging: dismissed, no proposals';
  }
  const count = decided.proposals.length;
  return `Packaging: proposed ${count} ${count === 1 ? 'action' : 'actions'}${
    proposalTitles.length > 0 ? `: ${proposalTitles.join('; ')}` : ''
  }${covered ? `; ${covered}` : ''}`;
};

/**
 * Appearing in an attack says nothing about how much an identity matters to the organization, so
 * asset criticality is the customer's to set. AlertZero never proposes changing it; it only points
 * the analyst at the rating.
 */
const ASSET_CRITICALITY_NOTE =
  'Asset criticality: the identities above are involved in this attack. AlertZero does not change asset criticality. Review their ratings in Entity Analytics if they are out of date.';

const rowsPhrase = (count: number): string => `${count} ${count === 1 ? 'row' : 'rows'}`;

/**
 * What this hunt run did, for a run that confirmed a hit. Unlike the Investigation's closing
 * line it keeps every deduped evidence line and the full host and user names.
 */
export const buildInvestigationSummary = ({
  state,
  decided,
  mintSuppression = 'none',
  dismissHold = 'none',
  converged = [],
  alreadyOpen = 0,
  unsearched,
}: {
  state: CurrentRunState;
  decided: Pick<DecidePackageReportResult, 'dismiss' | 'proposals'>;
  /** Why this run minted nothing even though it found something to propose. */
  mintSuppression?: 'none' | 'check_failed';
  /** What this run found that another Investigation's live Proposal already covers. */
  converged?: Array<{ title?: string }>;
  /** What a live Proposal this Investigation already holds covers, so none was created. */
  alreadyOpen?: number;
  /** Why a run that would dismiss left the Investigation open instead. */
  dismissHold?: 'none' | 'open_proposal' | 'check_failed';
  /** Gaps a retired run could not search; named when the hit path still left coverage incomplete. */
  unsearched?: DedupedCoverageGaps;
}): string => {
  const hitSources = [
    ...((state.evidence.tier1HitCount ?? 0) > 0 ? ['tier1'] : []),
    ...(state.evidence.tier2Confirmed.length > 0 ? ['tier2'] : []),
  ];
  const gapLists = unsearched
    ? describeGapLists(unsearched, { maxChars: MAX_NOT_SEARCHED_CHARS })
    : [];
  const retiredNote =
    unsearched && unsearched.gaps.length > 0
      ? ` ${gapConsequencePhrase(unsearched)}; ${retiredPhrase(unsearched)}.`
      : '';
  const outcome = state.hasConfirmedHit
    ? `Outcome: confirmed hit${
        hitSources.length > 0 ? ` (${hitSources.join(', ')})` : ''
      }.${formatWindow(state.window)}${retiredNote}`
    : `Outcome: no confirmed hits.${formatWindow(state.window)}`;

  const corroborated = state.corroboratedTechniques.map((id) =>
    techniqueLabel(id, state.techniqueNames[id])
  );
  const hosts = state.hosts.map((host) => host.name);
  const proposalTitles = decided.proposals.flatMap((proposal) =>
    proposal.title ? [proposal.title] : []
  );

  const identities = [...state.users, ...state.services];
  const sections = [
    outcome,
    ...(corroborated.length > 0 ? [`Techniques corroborated: ${corroborated.join(', ')}`] : []),
    ...(hosts.length > 0 ? [`Hosts: ${hosts.join(', ')}`] : []),
    ...(state.users.length > 0 ? [`Users: ${state.users.join(', ')}`] : []),
    ...(state.services.length > 0 ? [`Services: ${state.services.join(', ')}`] : []),
    ...(state.hasConfirmedHit && identities.length > 0 ? [ASSET_CRITICALITY_NOTE] : []),
    ...gapLists,
    packagingLine({
      decided,
      mintSuppression,
      dismissHold,
      proposalTitles,
      convergedTitles: converged.map((entry) => entry.title),
      alreadyOpen,
    }),
  ];
  // Evidence sits after the entity sections and before the packaging line.
  return assembleSummary({
    sections,
    evidenceLines: state.evidenceLines,
    evidenceIndex: sections.length - 1,
  });
};

/** What packaging did with the review recommendation of a run with no confirmed hit. */
interface MatchReviewPackaging {
  minted: number;
  converged: Array<{ title?: string }>;
  alreadyOpen: number;
  mintSuppression: 'none' | 'check_failed';
}

const matchReviewPackagingLine = ({
  minted,
  converged,
  alreadyOpen,
  mintSuppression,
}: MatchReviewPackaging): string =>
  minted > 0
    ? 'Packaging: proposed an Analyst recommendation to review the matches'
    : packagingLine({
        decided: { dismiss: false, proposals: [] },
        mintSuppression,
        dismissHold: 'none',
        proposalTitles: [],
        convergedTitles: converged.map(({ title }) => title),
        alreadyOpen,
      });

/** What this hunt run did, for a run that cleared no hit and left no SSE behind. */
export const buildCleanInvestigationSummary = ({
  inputs,
  reportContext,
  dismissHold = 'none',
  retired = false,
  unsearched,
  matchReview,
}: {
  inputs: CoordinatorInputs;
  reportContext?: ReportHuntContext;
  dismissHold?: 'none' | 'open_proposal' | 'check_failed';
  /** The hunt retired the report after a gap no rerun can close, so "nothing matched" is not the whole story. */
  retired?: boolean;
  unsearched?: DedupedCoverageGaps;
  /** Set when the run's matches opened a review recommendation instead of a dismissal. */
  matchReview?: MatchReviewPackaging;
}): string => {
  const executed = toCoverageBehaviors(inputs.behaviors ?? []);
  const gapLists = unsearched
    ? describeGapLists(unsearched, { maxChars: MAX_NOT_SEARCHED_CHARS })
    : [];
  const outcome = isHuntUnfinished(unsearched)
    ? 'Outcome: unknown. The hunt did not finish, so no result was recorded; the report is retired without a finished hunt.'
    : retired
      ? `Outcome: no confirmed hits, but ${
          unsearched && unsearched.gaps.length > 0
            ? gapConsequencePhrase(unsearched)
            : 'part of the report could not be searched'
        }; ${retiredPhrase(unsearched)}.`
      : 'Outcome: no confirmed hits. Nothing in this environment matched the report at the confirming-index bar.';
  const sections = [
    outcome,
    ...(reportContext?.title ? [`Report: ${reportContext.title}`] : []),
    ...(executed.length > 0
      ? [
          `Behaviors executed: ${executed
            .map(
              (behavior) =>
                `${techniqueLabel(behavior.techniqueId, behavior.techniqueName)} (${
                  isUnlinkedExecution({ inconclusive_reason: behavior.inconclusiveReason })
                    ? `${rowsPhrase(behavior.rowCount)}, not tied to the report`
                    : behavior.inconclusiveReason
                      ? 'inconclusive'
                      : rowsPhrase(behavior.rowCount)
                })`
            )
            .join(', ')}`,
        ]
      : []),
    ...(retired ? gapLists : []),
    matchReview
      ? matchReviewPackagingLine(matchReview)
      : packagingLine({
          decided: { dismiss: true, proposals: [] },
          mintSuppression: 'none',
          dismissHold,
          proposalTitles: [],
          convergedTitles: [],
          alreadyOpen: 0,
        }),
  ];
  return assembleSummary({ sections, evidenceLines: [], evidenceIndex: sections.length });
};
