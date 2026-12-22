/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { omit, partition } from 'lodash';
import {
  isUnlinkedExecution,
  type HuntForThreatResult,
  type HuntIncompleteness,
  type HuntIoc,
} from '@kbn/alertzero-common';
import type {
  HuntCoordinatorCoreResult,
  HuntCoordinatorTier2SkipReason,
} from '../hunt_coordinator';
import { SEVERITY_LEVELS } from '../../../../../common/attachment_enums';
import type { HuntModelTier } from '../types';
import type { ValidatedBehavior } from '../tier2/types';
import { isRetryableIncompleteReason, isUnlinkedMatch } from './completeness';
import { tier1SearchedEnvironment } from './searched_environment';
import { TIER2_MODEL_TIERS, describeModelTiers } from './hunt_model_tiers';
import { MAX_LISTED, code, codeList, listOf, plural } from './text_lists';
import type { Tier2TargetSource } from './resolve_tier2_targets';
import { matchOutcomeLabel, unlinkedMatchGapDetail } from '../validation/unlinked_match_text';

/**
 * Report facts the coordinator learns while it runs, which the result payload
 * itself does not carry but the Investigation narrative cites. The hunt's scope
 * (`index_patterns`, `tier2_targets`, `tier2_target_sources`) is read off the result.
 */
export interface HuntNarrativeContext {
  reportTitle?: string;
  /** The scope was blocked because the default data view held only hidden or alerts indices. */
  blockedByPolicyOnly?: boolean;
  /** Resolving the index scope threw, so no search of any kind ran and no gap was recorded. */
  scopeResolutionFailed?: boolean;
}

const MAX_BEHAVIORS_NARRATED = 8;
/** Under journal_note.yaml's `message` maxLength (8000) with headroom for the caller's suffix. */
export const MAX_HUNT_NARRATIVE_CHARS = 7000;

const describeIocs = (iocs: HuntIoc[]): string => {
  const byType = new Map<string, string[]>();
  for (const ioc of iocs) {
    const values = byType.get(ioc.type) ?? [];
    values.push(ioc.value);
    byType.set(ioc.type, values);
  }
  return [...byType.entries()].map(([type, values]) => `${type} ${codeList(values)}`).join('; ');
};

const describeReport = (result: HuntCoordinatorCoreResult, ctx: HuntNarrativeContext): string => {
  if (!result.report_id) return 'the supplied indicators';
  return ctx.reportTitle
    ? `threat report **"${ctx.reportTitle}"** (${code(result.report_id)})`
    : `threat report ${code(result.report_id)}`;
};

const TIER2_TARGET_SOURCE_LABELS: Record<Tier2TargetSource, string> = {
  report_match: "the report's vendor or product",
  tier1_hits: 'IOC Hunt hits',
  model: 'a model match',
  actionable: 'process telemetry',
};

const describeTier2Skip = (
  reason: HuntCoordinatorTier2SkipReason,
  unavailableTiers: readonly HuntModelTier[] = [],
  detail?: string
): string => {
  const missingTier2Tiers = unavailableTiers.filter((tier) => TIER2_MODEL_TIERS.includes(tier));
  switch (reason) {
    case 'configured_never':
      return 'Behavior Hunt was turned off for this run.';
    case 'no_environment_hits':
      return 'Behavior Hunt was skipped because IOC Hunt found no environment hits and this run only escalates to Behavior Hunt on a hit.';
    case 'no_inference':
      // A model was selected for dataset matching and its call failed; naming a missing tier or
      // connector here would send the operator to fix configuration that is fine.
      if (detail) {
        return `Behavior Hunt was skipped because the model call that chooses where to hunt failed (${detail}). The next sweep retries it.`;
      }
      if (missingTier2Tiers.length > 0) {
        return `Behavior Hunt was skipped because no model was available for the ${describeModelTiers(
          missingTier2Tiers
        )}.`;
      }
      // Both Tier 2 tiers resolved, so the Efficient tier is what was missing: it chooses the
      // dataset to hunt when nothing else points at one.
      return unavailableTiers.includes('efficient')
        ? 'Behavior Hunt was skipped because the Efficient tier had no model to choose where to hunt.'
        : 'Behavior Hunt was skipped because no GenAI connector was available.';
    case 'no_tier2_targets':
      return 'Behavior Hunt was skipped because no index could be chosen for it: the report matched no dataset, IOC Hunt hit no index, and no index in the default data view carries process telemetry.';
    case 'no_report_text':
      return 'Behavior Hunt was skipped because the report has no body text to derive behaviors from.';
    case 'no_searchable_input':
      return 'Behavior Hunt was skipped because the report exposed nothing to search for.';
    case 'tier2_failed':
      return 'Behavior Hunt failed before it could finish.';
    case 'extraction_pending':
      return 'Behavior Hunt was skipped because the report has not been enriched yet.';
    case 'report_not_found':
    case 'scope_blocked':
      return '';
  }
};

/** How many matches need review, as a clause for the headline and the summary. */
const matchesNeedReview = (count: number): string =>
  `${plural(count, 'match', 'matches')} ${count === 1 ? 'needs' : 'need'} review`;

/**
 * A run a later sweep retries attaches no finding, and the retry can read the match differently,
 * so its narrative describes each match as if no model had checked it.
 */
const withoutChecksToRepeat = (result: HuntCoordinatorCoreResult): HuntCoordinatorCoreResult => {
  const { completeness, tier2 } = result;
  if (completeness !== 'incomplete_retryable' || !tier2) return result;
  const checked = tier2.behaviors.filter(({ unlinked_match: match }) => match?.validation);
  if (checked.length === 0) return result;
  const behaviors = tier2.behaviors.map((behavior) =>
    behavior.unlinked_match?.validation
      ? { ...behavior, unlinked_match: omit(behavior.unlinked_match, 'validation') }
      : behavior
  );
  const incomplete = tier2.incomplete?.map((gap) => {
    const match = checked.find(({ technique_id: techniqueId }) => techniqueId === gap.technique_id);
    if (!match?.execution || !isUnlinkedMatch(gap.reason)) return gap;
    return {
      ...gap,
      detail: unlinkedMatchGapDetail({
        techniqueId: match.technique_id,
        rowCount: match.execution.row_count,
        rowLimitReached: match.execution.row_limit_reached,
      }),
    };
  });
  return { ...result, tier2: { ...tier2, behaviors, ...(incomplete ? { incomplete } : {}) } };
};

const describeSuspectedHits = (result: HuntCoordinatorCoreResult): string => {
  const severities = (result.tier2?.behaviors ?? []).flatMap(({ unlinked_match: match }) =>
    match?.validation?.outcome === 'suspected' ? [match.validation.severity] : []
  );
  if (severities.length === 0) return '';
  const highest = [...SEVERITY_LEVELS].reverse().find((severity) => severities.includes(severity));
  return severities.length === 1
    ? ` The model reads 1 match as a Suspected hit, ${highest}.`
    : ` The model reads ${severities.length} matches as Suspected hits, the highest ${highest}.`;
};

const describeBehavior = (behavior: ValidatedBehavior): string => {
  const label = `**${behavior.technique_id} ${behavior.technique_name}**`.trim();
  const { execution } = behavior;
  // Extraction severity and confidence made the false criticals, so a match line gives only the title.
  if (execution?.executed && isUnlinkedExecution(execution)) {
    const title = behavior.title ? ` ("${behavior.title}")` : '';
    const validation = behavior.unlinked_match?.validation;
    const outcome = validation ? matchOutcomeLabel(validation) : 'needs review';
    return `- ${label}${title}: ${outcome}. Its query matched ${
      execution.row_limit_reached ? 'at least ' : ''
    }${plural(
      execution.row_count,
      'row'
    )}, and nothing ties them to this report (the query filters on no extracted indicator and no row is on a host or user where IOC Hunt matched an indicator).`;
  }
  const confidence = `confidence ${Math.round(behavior.confidence * 100)}%`;
  const meta = behavior.title
    ? ` ("${behavior.title}", ${behavior.severity}, ${confidence})`
    : ` (${behavior.severity}, ${confidence})`;
  if (!execution || !execution.executed) {
    return `- ${label}${meta}: validated but not executed against the environment.`;
  }
  const matched = `${execution.row_limit_reached ? 'at least ' : ''}${plural(
    execution.row_count,
    'row'
  )}`;
  if (!execution.hit) {
    return `- ${label}${meta}: executed and matched no rows in the hunt window.`;
  }
  const hosts = behavior.affected_hosts ?? [];
  const users = behavior.affected_users ?? [];
  const where: string[] = [];
  if (hosts.length > 0) {
    where.push(`${hosts.length === 1 ? 'host' : 'hosts'} ${codeList(hosts)}`);
  }
  if (users.length > 0) {
    where.push(`${users.length === 1 ? 'user' : 'users'} ${codeList(users)}`);
  }
  const whereText = where.length > 0 ? ` involving ${where.join(' and ')}` : '';
  return `- ${label}${meta}: executed and matched ${matched}${whereText}.`;
};

const describeTier2 = (result: HuntCoordinatorCoreResult): string[] => {
  const lines: string[] = ['**Behavior Hunt: behaviors derived from the report**'];
  const { tier2 } = result;
  if (!tier2) {
    if (result.tier2_skipped_reason) {
      const skip = describeTier2Skip(
        result.tier2_skipped_reason,
        result.unavailable_model_tiers,
        result.tier2_skip_detail
      );
      lines.push(
        result.tier2_skipped_reason === 'tier2_failed' ? `${skip} ${result.message}` : skip
      );
    }
    return lines;
  }

  if (tier2.status === 'no_behaviors_found') {
    lines.push('Behavior Hunt read the report text and derived no behaviors to hunt.');
    return lines;
  }
  if (tier2.status === 'no_behaviors_validated') {
    lines.push(
      'Behavior Hunt derived behaviors from the report text, but none survived ATT&CK catalog validation.'
    );
    return lines;
  }

  const behaviors = tier2.behaviors;
  const confirmed = behaviors.filter((b) => b.execution?.hit === true);
  const executed = behaviors.filter((b) => b.execution?.executed === true);
  const unlinked = behaviors.filter((b) => isUnlinkedExecution(b.execution));
  lines.push(
    `Behavior Hunt derived ${plural(
      behaviors.length,
      'behavior'
    )} from the report text and validated ${
      behaviors.length === 1 ? 'it' : 'them'
    } against the ATT&CK catalog; ${
      executed.length
    } executed as ES|QL against the Behavior Hunt targets and ${
      confirmed.length
    } matched live activity${
      unlinked.length > 0
        ? `, not counting ${unlinked.length} that ${
            unlinked.length === 1 ? 'needs' : 'need'
          } review because nothing ties ${unlinked.length === 1 ? 'its' : 'their'} rows to this report`
        : ''
    }.`
  );
  for (const behavior of behaviors.slice(0, MAX_BEHAVIORS_NARRATED)) {
    lines.push(describeBehavior(behavior));
  }
  if (behaviors.length > MAX_BEHAVIORS_NARRATED) {
    const rest = behaviors.length - MAX_BEHAVIORS_NARRATED;
    lines.push(
      `- ${plural(rest, 'further behavior')} ${
        rest === 1 ? 'is' : 'are'
      } recorded on the attached findings.`
    );
  }
  return lines;
};

const describeTier1Heading = (tier1: HuntForThreatResult): string =>
  (tier1.searched_ioc_count ?? 0) === 0 && tier1.resolved_techniques.length > 0
    ? '**IOC Hunt: technique lookup on alerts**'
    : '**IOC Hunt: indicator search**';

const describeTier1 = (tier1: HuntForThreatResult, excludedIocCount = 0): string[] => {
  const lines: string[] = [describeTier1Heading(tier1)];
  if (!tier1SearchedEnvironment(tier1)) {
    if (tier1.resolved_techniques.length > 0) {
      lines.push(
        "IOC Hunt had no indicator to search. It looked up the report's ATT&CK techniques on alert fields, which is not an indicator search."
      );
      if (excludedIocCount > 0) {
        lines.push(
          `${plural(excludedIocCount, 'indicator')} ${
            excludedIocCount === 1 ? 'was' : 'were'
          } excluded by adjudication.`
        );
      }
      return lines;
    }
    lines.push(
      excludedIocCount > 0
        ? `IOC Hunt had nothing to search: no eligible indicators remained (${plural(
            excludedIocCount,
            'indicator'
          )} excluded by adjudication) and the report exposed no searchable techniques.`
        : 'IOC Hunt had nothing to search: the report exposed no indicators or techniques that map to a searchable field.'
    );
    return lines;
  }
  if (tier1.counts.total_hits === 0) {
    lines.push('IOC Hunt found no documents matching those indicators in the window.');
    return lines;
  }

  lines.push(
    `IOC Hunt matched ${plural(tier1.counts.total_hits, 'document')} across ${plural(
      tier1.per_index.length,
      'index',
      'indices'
    )}, which confirms the hit.`
  );
  for (const entry of tier1.per_index
    .slice()
    .sort((a, b) => b.hit_count - a.hit_count)
    .slice(0, MAX_LISTED)) {
    lines.push(`- ${code(entry.index)}: ${entry.hit_count}`);
  }
  if (tier1.per_index.length > MAX_LISTED) {
    lines.push(`- ${plural(tier1.per_index.length - MAX_LISTED, 'more index', 'more indices')}`);
  }

  const matchedIocs = new Set<string>();
  const matchedTechniques = new Set<string>();
  for (const hit of tier1.hits) {
    if (hit.matched?.iocs && hit.matched.iocs.length > 0) {
      for (const ioc of hit.matched.iocs) {
        if (ioc.value) matchedIocs.add(ioc.value);
      }
    } else if (hit.matched?.ioc?.value) {
      matchedIocs.add(hit.matched.ioc.value);
    }
    if (hit.matched?.technique_id) matchedTechniques.add(hit.matched.technique_id);
  }
  if (matchedIocs.size > 0) {
    lines.push(`- **Indicators seen in the sample:** ${codeList([...matchedIocs])}`);
  }
  if (matchedTechniques.size > 0) {
    lines.push(`- **Alerts tagged with:** ${codeList([...matchedTechniques])}`);
  }

  const nameAssets = (items: Array<{ name: string; hit_count: number }>): string =>
    listOf(items.map((asset) => `${code(asset.name)} (${asset.hit_count})`));
  if (tier1.affected_assets.hosts.length > 0) {
    lines.push(`- **Affected hosts:** ${nameAssets(tier1.affected_assets.hosts)}`);
  }
  if (tier1.affected_assets.users.length > 0) {
    lines.push(`- **Affected users:** ${nameAssets(tier1.affected_assets.users)}`);
  }
  if (tier1.affected_assets.services.length > 0) {
    lines.push(`- **Affected services:** ${nameAssets(tier1.affected_assets.services)}`);
  }
  return lines;
};

const describeSearch = (result: HuntCoordinatorCoreResult): string[] => {
  const { tier1 } = result;
  const lines: string[] = ['**What was searched**'];
  lines.push(`- **Window:** ${tier1.time_range.from} to ${tier1.time_range.to}`);
  if (result.index_patterns.length > 0) {
    lines.push(`- **Indices:** ${codeList(result.index_patterns)}`);
  }
  if (result.tier2_targets.length > 0) {
    const sources = result.tier2_target_sources.map((source) => TIER2_TARGET_SOURCE_LABELS[source]);
    lines.push(
      `- **Behavior Hunt targets:** ${codeList(result.tier2_targets)}${
        sources.length > 0 ? ` (from ${listOf(sources)})` : ''
      }`
    );
  }
  const iocs = tier1.resolved_iocs;
  lines.push(
    iocs.length > 0
      ? `- **Indicators (${iocs.length}):** ${describeIocs(iocs)}`
      : '- **Indicators:** none searchable'
  );
  const excludedCount = result.excluded_report_iocs?.count ?? 0;
  if (excludedCount > 0) {
    lines.push(`- **Not searched (adjudicated out):** ${plural(excludedCount, 'indicator')}`);
  }
  const techniques = tier1.resolved_techniques;
  lines.push(
    techniques.length > 0
      ? `- **ATT&CK techniques on the report (${
          techniques.length
        }, looked up on alert fields only):** ${codeList(techniques)}`
      : '- **ATT&CK techniques:** none'
  );
  return lines;
};

/** Every gap the run recorded, wherever it sits, with repeats dropped. */
const distinctGaps = (result: HuntCoordinatorCoreResult): HuntIncompleteness[] => {
  const seen = new Set<string>();
  return [
    ...(result.incomplete ?? []),
    ...(result.tier1.incomplete ?? []),
    ...(result.tier2?.incomplete ?? []),
  ].filter(({ reason, detail }) => {
    const key = `${reason}:${detail}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

const isUnlinked = ({ reason }: HuntIncompleteness): boolean => isUnlinkedMatch(reason);

/** The run's gaps, read once for each narrative or headline. */
interface RunGaps {
  unlinked: HuntIncompleteness[];
  unsearched: HuntIncompleteness[];
  /** Whether the run is final and all it left open is matches it could not tie to the report. */
  onlyUnlinkedMatchesLeft: boolean;
}

const readGaps = (result: HuntCoordinatorCoreResult): RunGaps => {
  const [unlinked, unsearched] = partition(distinctGaps(result), isUnlinked);
  return {
    unlinked,
    unsearched,
    onlyUnlinkedMatchesLeft:
      result.completeness === 'incomplete_final' && unlinked.length > 0 && unsearched.length === 0,
  };
};

/**
 * The coverage gaps the coordinator recorded (main's `completeness` model): a
 * zero-hit run is only a statement about the environment when every requested
 * search ran, so the narrative says plainly what this run could not look at.
 */
const describeCoverage = (
  result: HuntCoordinatorCoreResult,
  { unlinked, unsearched, onlyUnlinkedMatchesLeft }: RunGaps
): string[] => {
  if (result.completeness === 'complete') return [];
  const unlinkedLines =
    unlinked.length > 0
      ? [
          '**Needs review.** These queries ran and matched rows that nothing ties to this report. A review item opens for them if a run that retires the report finds them. They do not bring the report back on their own. A sweep that retries it for another reason looks at them again.',
          ...unlinked.map(({ detail }) => `- ${detail}`),
        ]
      : [];
  if (onlyUnlinkedMatchesLeft) return unlinkedLines;
  // Only gaps a later run picks up belong under the transient heading, not final ones.
  const retryable = result.completeness === 'incomplete_retryable';
  const carriedForward =
    result.pending_technique_ids === undefined ? undefined : new Set(result.pending_technique_ids);
  const isRetried = ({ reason, technique_id: techniqueId }: HuntIncompleteness): boolean =>
    isRetryableIncompleteReason(reason) &&
    (techniqueId === undefined || carriedForward === undefined || carriedForward.has(techniqueId));
  const [retried, notRetried] = retryable ? partition(unsearched, isRetried) : [unsearched, []];
  const bullet = ({ reason, detail }: HuntIncompleteness): string =>
    `- ${reason.replace(/_/g, ' ')}: ${detail}`;
  const lines: string[] = [
    retryable
      ? result.has_confirmed_hit
        ? '**Coverage: incomplete, retryable.** The confirmed hit stands, but part of the search did not run for a transient reason, so this run is not a statement about everything the report describes.'
        : '**Coverage: incomplete, retryable.** Part of the search did not run for a transient reason, so the report is not marked as hunted, stays eligible for a later sweep, and this run is not a statement that the environment is clean.'
      : result.has_confirmed_hit
        ? '**Coverage: incomplete.** The confirmed hit stands, but part of the search did not run, and repeating the run is not expected to change that; the report is retired without a full search.'
        : '**Coverage: incomplete.** Part of the search did not run, and repeating the run is not expected to change that; the report is retired, but this run is not a statement that the environment is clean.',
  ];
  lines.push(...retried.map(bullet));
  const stillToSearch = [
    ...new Set(
      retried.flatMap(({ technique_id: techniqueId }) => (techniqueId ? [techniqueId] : []))
    ),
  ];
  if (retryable && stillToSearch.length > 0) {
    lines.push(
      `**Still to be searched (${stillToSearch.length}):** ${codeList(
        stillToSearch
      )}. A later sweep continues with these while the report is still inside the sweep's publish-date window; techniques this run already searched are not repeated.`
    );
  }
  if (notRetried.length > 0) {
    lines.push(
      '',
      '**Not retried.** These are final for this report, so a later sweep does not repeat them.',
      ...notRetried.map(bullet)
    );
  }
  if (unlinkedLines.length > 0) lines.push('', ...unlinkedLines);
  return lines;
};

const tier2Confirmed = (result: HuntCoordinatorCoreResult): ValidatedBehavior[] =>
  (result.tier2?.behaviors ?? []).filter((b) => b.execution?.hit === true);

/** Outcome wording for IOC Hunt that matches the headline, not the wire status enum. */
const describeTier1Outcome = (tier1: HuntForThreatResult): string => {
  if (!tier1SearchedEnvironment(tier1)) {
    return 'IOC Hunt had no indicator to search';
  }
  if (tier1.counts.total_hits === 0) {
    return 'IOC Hunt found no matches';
  }
  return `IOC Hunt matched ${plural(tier1.counts.total_hits, 'document')}`;
};

/** Outcome wording for Behavior Hunt that matches the headline, not the wire status enum. */
const describeTier2Outcome = (result: HuntCoordinatorCoreResult): string => {
  const { tier2 } = result;
  if (tier2) {
    const confirmed = tier2Confirmed(result).length;
    return tier2.behaviors.length === 0
      ? 'Behavior Hunt derived no behaviors'
      : `Behavior Hunt confirmed ${confirmed} of ${plural(tier2.behaviors.length, 'behavior')}`;
  }
  if (result.tier2_skipped_reason === 'tier2_failed') {
    return 'Behavior Hunt failed';
  }
  return 'Behavior Hunt skipped';
};

/**
 * IOC Hunt hit line: `per_ioc` only holds indicators that matched, so a report with both
 * indicators and techniques only claims an indicator match when one actually hit.
 */
const describeTier1HitMatch = (tier1: HuntForThreatResult): string =>
  (tier1.per_ioc?.length ?? 0) > 0 || tier1.resolved_techniques.length === 0
    ? "IOC Hunt matched the report's indicators in the environment"
    : "IOC Hunt matched alerts tagged with the report's ATT&CK techniques";

const describeOutcome = (
  result: HuntCoordinatorCoreResult,
  ctx: HuntNarrativeContext,
  gaps: RunGaps
): { heading: string; summary: string } => {
  const report = describeReport(result, ctx);
  const confirmedBehaviors = tier2Confirmed(result);
  const tier1Hit = result.tier1.has_confirmed_hit;
  const tier2Hit = confirmedBehaviors.length > 0;

  if (result.status === 'blocked') {
    return {
      heading: 'Hunt Watch could not hunt this report',
      summary: ctx.blockedByPolicyOnly
        ? `Hunt Watch could not hunt ${report}: the space's default data view names only hidden or alerts indices, which Hunt does not search, so nothing was searched.`
        : `Hunt Watch could not hunt ${report}: no index in the space's default data view is visible to this hunt, so nothing was searched.`,
    };
  }
  if (result.tier2_skipped_reason === 'report_not_found') {
    return {
      heading: 'Hunt Watch could not hunt this report',
      summary: `Hunt Watch could not hunt ${report}: the report is not visible in this space, so nothing was searched.`,
    };
  }
  if (result.tier2_skipped_reason === 'extraction_pending') {
    return {
      heading: 'Hunt Watch did not hunt this report yet',
      summary: `Hunt Watch did not hunt ${report}: the report has not been enriched yet, so nothing was searched. It is not marked as hunted, so a later sweep can pick it up once enrichment finishes.`,
    };
  }
  if (
    !result.completed_successfully &&
    !result.has_confirmed_hit &&
    !gaps.onlyUnlinkedMatchesLeft
  ) {
    const matches = gaps.unlinked.length;
    return {
      heading: 'Hunt Watch did not complete the hunt',
      summary: `Hunt Watch did not complete the hunt for ${report}: ${describeTier1Outcome(
        result.tier1
      )}; ${describeTier2Outcome(result)}.${
        matches > 0 ? ` ${matchesNeedReview(matches)}.${describeSuspectedHits(result)}` : ''
      }`,
    };
  }
  if (tier1Hit && tier2Hit) {
    return {
      heading: 'Hunt Watch confirmed a hit',
      summary: `Hunt Watch confirmed a hit for ${report}: ${describeTier1HitMatch(
        result.tier1
      )} and Behavior Hunt confirmed ${plural(
        confirmedBehaviors.length,
        'behavior'
      )} derived from the report text.`,
    };
  }
  if (tier1Hit) {
    const tier2Note = result.tier2
      ? result.tier2.status === 'behaviors_proposed'
        ? gaps.unlinked.length > 0
          ? `Behavior Hunt derived behaviors from the report text, and what they matched needs review because nothing ties it to this report.${describeSuspectedHits(
              result
            )}`
          : 'Behavior Hunt derived behaviors from the report text but none matched live activity.'
        : 'Behavior Hunt derived no executable behaviors from the report text.'
      : result.tier2_skipped_reason
        ? describeTier2Skip(
            result.tier2_skipped_reason,
            result.unavailable_model_tiers,
            result.tier2_skip_detail
          )
        : '';
    return {
      heading: 'Hunt Watch confirmed a hit',
      summary: `Hunt Watch confirmed a hit for ${report}: ${describeTier1HitMatch(
        result.tier1
      )}. ${tier2Note}`.trim(),
    };
  }
  if (tier2Hit) {
    const tier1Miss = !tier1SearchedEnvironment(result.tier1)
      ? 'IOC Hunt had no indicator to search'
      : 'IOC Hunt found no indicator matches';
    return {
      heading: 'Hunt Watch confirmed a hit',
      summary: `Hunt Watch confirmed a hit for ${report}: ${tier1Miss}, but Behavior Hunt confirmed ${plural(
        confirmedBehaviors.length,
        'behavior'
      )} derived from the report text.`,
    };
  }
  const unlinked = gaps.unlinked.length;
  return {
    heading: 'Hunt Watch found no confirmed hits',
    summary: `Hunt Watch found no confirmed hits for ${report}.${
      unlinked > 0
        ? ` Behavior Hunt matched rows for ${plural(
            unlinked,
            'technique'
          )} that nothing ties to this report. They need review.${describeSuspectedHits(result)}`
        : ''
    }`,
  };
};

/** Whether the run recorded that nothing reached the environment, in any of the places a gap can sit. */
const hasNothingSearchedGap = ({ unsearched }: RunGaps): boolean =>
  unsearched.some(({ reason }) => reason === 'nothing_searched');

const describeNothingSearchedIocs = (result: HuntCoordinatorCoreResult): string => {
  const excluded = result.excluded_report_iocs?.count ?? 0;
  const lookedUpTechniques = result.tier1.resolved_techniques.length > 0;
  // Techniques-only: Tier 1 looked ATT&CK ids up on alert fields, which is not an indicator
  // search. Say so here, because this short narrative skips `describeTier1`.
  const techniqueClause = lookedUpTechniques
    ? "it looked up the report's ATT&CK techniques on alert fields, which is not an indicator search"
    : undefined;
  if (excluded > 0) {
    const excludedClause = `IOC Hunt had nothing left to search after ${plural(
      excluded,
      'indicator'
    )} ${excluded === 1 ? 'was' : 'were'} excluded as not worth searching`;
    return techniqueClause ? `${excludedClause}; ${techniqueClause}` : excludedClause;
  }
  if (techniqueClause) {
    return `IOC Hunt had no indicator to search (${techniqueClause})`;
  }
  return 'The report has no indicator IOC Hunt could search';
};

const describeNothingSearchedBehaviors = (result: HuntCoordinatorCoreResult): string => {
  const { tier2 } = result;
  if (tier2 && tier2.behaviors.length > 0 && !tier2.behaviors.some((b) => b.execution?.executed)) {
    const derived = `Behavior Hunt derived ${plural(
      tier2.behaviors.length,
      'behavior'
    )} from the report`;
    // A query that reached Elasticsearch and failed is recorded as not executed too; say so, so
    // the reader does not go looking for a query that was never generated.
    return tier2.behaviors.some((b) => b.execution?.inconclusive_reason === 'execute_failed')
      ? `${derived}, but running the query in Elasticsearch failed`
      : `${derived}, but none produced a query that could run`;
  }
  if (tier2 && tier2.behaviors.length === 0 && (tier2.incomplete?.length ?? 0) > 0) {
    return 'Behavior Hunt could not derive a searchable behavior from the report';
  }
  if (tier2?.status === 'no_behaviors_validated') {
    return 'Behavior Hunt had no new behavior to hunt: what it derived from the report either failed ATT&CK catalog validation or was already searched by an earlier run';
  }
  switch (result.tier2_skipped_reason) {
    case 'configured_never':
      return 'Behavior Hunt was turned off for this run';
    case 'no_inference':
      return result.tier2_skip_detail
        ? 'the model call that chooses where Behavior Hunt runs failed'
        : 'no model was available for Behavior Hunt';
    case 'no_tier2_targets':
      return 'Behavior Hunt could not select a data source to run on';
    case 'no_report_text':
      return 'the report has no body text for Behavior Hunt';
    case 'tier2_failed':
      return 'Behavior Hunt failed before running a query';
    case 'no_searchable_input':
      return 'the report gave Behavior Hunt nothing to work from';
    case undefined:
    case 'no_environment_hits':
    case 'scope_blocked':
    case 'report_not_found':
    case 'extraction_pending':
      return 'Behavior Hunt found no behavior in the report to search for';
  }
};

/**
 * The short form for a hunt whose searches returned nothing because none ran. It names the reason
 * once and makes no statement about retries or the raw error, which the Investigation carries.
 */
const buildNothingSearchedNarrative = (
  result: HuntCoordinatorCoreResult,
  ctx: HuntNarrativeContext
): string => {
  const reason =
    ctx.scopeResolutionFailed === true
      ? 'Hunt Watch could not work out which indices to search.'
      : `${describeNothingSearchedIocs(result)}, and ${describeNothingSearchedBehaviors(result)}.`;
  const retry =
    result.completeness === 'incomplete_retryable'
      ? ' The report stays eligible for a later sweep.'
      : '';
  return [
    `### Hunt Watch searched nothing for this report\n${reason} This is not a statement that the environment is clean.${retry}`,
    `_Hunt run ${code(result.run_id)}._`,
  ].join('\n\n');
};

/** One short clause for the run conclusion, e.g. "confirmed hit: Tier 1 matched 121 documents; Tier 2 confirmed 2 of 5 behaviors". */
export const buildHuntHeadline = (
  result: HuntCoordinatorCoreResult,
  ctx: HuntNarrativeContext = {}
): string => {
  if (result.status === 'blocked') {
    return ctx.blockedByPolicyOnly
      ? "hunt blocked, the space's default data view names only hidden or alerts indices"
      : "hunt blocked, no index in the space's default data view is visible to this hunt";
  }
  if (result.tier2_skipped_reason === 'report_not_found') {
    return 'hunt failed, the report is not visible in this space';
  }
  if (result.tier2_skipped_reason === 'extraction_pending') {
    return 'hunt skipped, the report has not been enriched yet';
  }
  const outcome = result.has_confirmed_hit ? 'confirmed hit' : 'no confirmed hits';
  const { unlinked, onlyUnlinkedMatchesLeft } = readGaps(result);
  const matches = unlinked.length > 0 ? `; ${matchesNeedReview(unlinked.length)}` : '';
  const coverage =
    result.completeness === 'complete'
      ? ''
      : onlyUnlinkedMatchesLeft
        ? matches
        : `; coverage incomplete${matches}`;
  return `${outcome}: ${describeTier1Outcome(result.tier1)}; ${describeTier2Outcome(
    result
  )}${coverage}`;
};

const isTerminalResult = (result: HuntCoordinatorCoreResult): boolean =>
  result.status === 'blocked' ||
  result.tier2_skipped_reason === 'report_not_found' ||
  result.tier2_skipped_reason === 'extraction_pending';

/** Short "searched nothing" narrative: no environment query ran and there is no hit to report. */
const hasNoQueryExecuted = (
  result: HuntCoordinatorCoreResult,
  ctx: HuntNarrativeContext,
  gaps: RunGaps
): boolean =>
  !isTerminalResult(result) &&
  Boolean(result.report_id) &&
  !result.has_confirmed_hit &&
  (hasNothingSearchedGap(gaps) || ctx.scopeResolutionFailed === true);

/**
 * The deterministic hunt results narrative the hunt child writes to the
 * Investigation, as markdown: a heading with the outcome, then "What was
 * searched", "Tier 1", and "Tier 2" sections with bullet lists. It tells the
 * whole story (what was hunted, where and when, what each tier found, and why
 * a tier did not run) and is self-sufficient because the SSE attachment may
 * not render in every UI yet.
 */
export const buildHuntNarrative = (
  huntResult: HuntCoordinatorCoreResult,
  ctx: HuntNarrativeContext = {}
): string => {
  const result = withoutChecksToRepeat(huntResult);
  const terminal = isTerminalResult(result);
  const gaps = readGaps(result);
  if (hasNoQueryExecuted(result, ctx, gaps)) {
    return buildNothingSearchedNarrative(result, ctx);
  }
  const { heading, summary } = describeOutcome(result, ctx, gaps);
  const blocks: string[] = [`### ${heading}`, summary];
  if (!terminal) {
    blocks.push(describeCoverage(result, gaps).join('\n'));
    blocks.push(describeSearch(result).join('\n'));
    blocks.push(describeTier1(result.tier1, result.excluded_report_iocs?.count ?? 0).join('\n'));
    blocks.push(describeTier2(result).join('\n'));
  }
  blocks.push(`_Hunt run ${code(result.run_id)}._`);
  const narrative = blocks.filter((block) => block.length > 0).join('\n\n');
  return narrative.length > MAX_HUNT_NARRATIVE_CHARS
    ? `${narrative.slice(0, MAX_HUNT_NARRATIVE_CHARS - 1)}…`
    : narrative;
};
