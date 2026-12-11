/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { partition } from 'lodash';
import type { HuntIncompleteReason } from '@kbn/alertzero-common';
import type { PackageReportCoverageGap } from '../../../../../common/step_types/package_report';
import { isUnlinkedMatch } from '../common/completeness';
import { MAX_HUNT_TECHNIQUE_IDS } from '../common/hunt_technique_limit';
import { MAX_UNSEARCHED_DETAIL_CHARS } from '../common/unsearched_patterns';
import { truncateAtWord } from './coverage_text';

const MAX_GAP_DETAIL_CHARS = 200;
const MAX_GAP_TECHNIQUE_CHARS = 64;

/** Plain-English name for every reason a hunt can report a gap for. */
export const GAP_REASON_PHRASES: Record<HuntIncompleteReason, string> = {
  search_partial: 'search partially failed',
  index_unavailable: 'index unavailable',
  generation_failed: 'query generation failed',
  execute_failed: 'query execution failed',
  generation_budget: 'generation budget exhausted',
  collapsed: 'collapsed',
  query_out_of_scope: 'query out of scope',
  query_ungrounded: 'query not grounded in the report',
  quote_ungrounded: 'quote not grounded in the report',
  unknown_technique_id: 'unknown technique id',
  catalog_unavailable: 'ATT&CK catalog unavailable',
  catalog_disabled: 'ATT&CK catalog disabled',
  rows_unclassifiable: 'rows could not be classified',
  refs_unavailable: 'references unavailable',
  unlinked_to_report: 'matched events not tied to the report',
  nothing_searched: 'no searchable indicator',
  input_truncated: 'input truncated',
  extraction_pending: 'extraction pending',
  index_not_searched: 'index not searched',
  hunt_unfinished: 'hunt did not finish',
};

const isKnownReason = (reason: string): reason is HuntIncompleteReason =>
  Object.hasOwn(GAP_REASON_PHRASES, reason);

const reasonPhrase = (reason: string): string =>
  isKnownReason(reason) ? GAP_REASON_PHRASES[reason] : reason.replace(/_/g, ' ');

export interface DedupedCoverageGaps {
  gaps: PackageReportCoverageGap[];
  /** True when the input arrived at the cap, so more gaps than these may exist. */
  atLeast: boolean;
}

/**
 * Dedupes on reason, detail and technique (the narrative does the same), keeping order, and cuts
 * the two free-text fields: `detail` and `technique_id` are unbounded upstream, so the bound lives
 * here at render time rather than as a step input cap that would fail a long value.
 */
export const dedupeCoverageGaps = (
  gaps: readonly PackageReportCoverageGap[] | undefined
): DedupedCoverageGaps => {
  const input = gaps ?? [];
  const seen = new Set<string>();
  const deduped: PackageReportCoverageGap[] = [];
  for (const gap of input) {
    const key = `${gap.reason}|${gap.detail}|${gap.technique_id ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    // An `index_not_searched` detail is the line's subject and the coordinator already bounds it,
    // so it keeps that bound: the shorter cut dropped names and the "and N more" count.
    const detail = truncateAtWord(
      gap.detail,
      gap.reason === 'index_not_searched' ? MAX_UNSEARCHED_DETAIL_CHARS : MAX_GAP_DETAIL_CHARS
    );
    const techniqueId =
      gap.technique_id === undefined
        ? undefined
        : truncateAtWord(gap.technique_id, MAX_GAP_TECHNIQUE_CHARS);
    deduped.push({
      reason: gap.reason,
      detail,
      ...(techniqueId ? { technique_id: techniqueId } : {}),
    });
  }
  return { gaps: deduped, atLeast: input.length >= MAX_HUNT_TECHNIQUE_IDS };
};

const isUnlinked = ({ reason }: PackageReportCoverageGap): boolean =>
  isKnownReason(reason) && isUnlinkedMatch(reason);

/**
 * Whether every gap is a match the hunt could not tie to the report. Those queries ran, so the
 * run left nothing unsearched and the prose must not say it did.
 */
export const onlyUnlinkedGaps = ({ gaps }: DedupedCoverageGaps): boolean =>
  gaps.length > 0 && gaps.every(isUnlinked);

/**
 * The gaps as the lists the prose names apart: what was not searched, then what matched but was
 * not tied to the report. A run can leave both, and a match must not be listed as unsearched.
 */
const gapGroups = ({ gaps, atLeast }: DedupedCoverageGaps): DedupedCoverageGaps[] => {
  const [unlinked, unsearched] = partition(gaps, isUnlinked);
  return [unsearched, unlinked]
    .filter((group) => group.length > 0)
    .map((group) => ({ gaps: group, atLeast }));
};

/**
 * `3 gaps`, `1 gap`, or `at least 100 gaps`. Counts gaps, not techniques. When every search ran
 * the gaps are matches, and it counts them as that.
 */
export const gapCountPhrase = (deduped: DedupedCoverageGaps): string => {
  const { gaps, atLeast } = deduped;
  const [one, many] = onlyUnlinkedGaps(deduped) ? ['match', 'matches'] : ['gap', 'gaps'];
  return `${atLeast ? 'at least ' : ''}${gaps.length} ${gaps.length === 1 ? one : many}`;
};

/**
 * What the gaps cost the run, e.g. `2 gaps left part of the report unsearched`, and for a run
 * that left both kinds, `1 gap left part of the report unsearched and 2 matches could not be tied
 * to the report`.
 */
export const gapConsequencePhrase = (deduped: DedupedCoverageGaps): string =>
  gapGroups(deduped)
    .map(
      (group) =>
        `${gapCountPhrase(group)} ${
          onlyUnlinkedGaps(group)
            ? 'could not be tied to the report'
            : 'left part of the report unsearched'
        }`
    )
    .join(' and ');

/** `2 matches could not be tied to the report`, or undefined when the run left no such match. */
export const unlinkedConsequencePhrase = (deduped: DedupedCoverageGaps): string | undefined => {
  const unlinked = gapGroups(deduped).find(onlyUnlinkedGaps);
  return unlinked ? gapConsequencePhrase(unlinked) : undefined;
};

/** How a retired run says so. Only a run that left a search undone retired without a full one. */
export const retiredPhrase = (deduped?: DedupedCoverageGaps): string =>
  deduped && onlyUnlinkedGaps(deduped)
    ? 'the report is retired'
    : 'the report is retired without a full search';

/** Whether the hunt did not finish, so no result was recorded and its outcome is unknown. */
export const isHuntUnfinished = (deduped: DedupedCoverageGaps | undefined): boolean =>
  deduped?.gaps.some(({ reason }) => reason === 'hunt_unfinished') ?? false;

/**
 * One gap as prose. `detail` is shown when it is the only thing that names what was missed:
 * an unknown technique id, or an index this hunt never searched. For every other reason the
 * phrase says enough.
 */
export const describeGap = ({
  reason,
  detail,
  technique_id: techniqueId,
}: PackageReportCoverageGap) => {
  const phrase = reasonPhrase(reason);
  const subject =
    techniqueId ??
    (reason === 'unknown_technique_id' || reason === 'index_not_searched' ? detail : undefined);
  return subject ? `${subject} (${phrase})` : phrase;
};

/**
 * The gap list as one line of prose, or undefined when nothing was reported. Identical phrases
 * collapse (several techniques can each carry `input truncated`; the count says how many gaps
 * there were). With `maxChars` the list is cut at an item boundary and the rest counted, so a
 * long list never ends mid-phrase. An `index_not_searched` gap goes first: it is the only item
 * that names what was missed, so it is the last one a cut should cost.
 */
export const describeGaps = (
  deduped: DedupedCoverageGaps,
  maxChars?: number
): string | undefined => {
  const isIndexGap = ({ reason }: PackageReportCoverageGap) => reason === 'index_not_searched';
  const ordered = [
    ...deduped.gaps.filter(isIndexGap),
    ...deduped.gaps.filter((gap) => !isIndexGap(gap)),
  ];
  // Under the "Not tied to the report" label the technique id says it all.
  const describe = onlyUnlinkedGaps(deduped)
    ? ({ technique_id: techniqueId, reason }: PackageReportCoverageGap) =>
        techniqueId ?? reasonPhrase(reason)
    : describeGap;
  const items = [...new Set(ordered.map(describe))];
  if (items.length === 0) return undefined;
  if (maxChars === undefined) return items.join(', ');
  const kept: string[] = [];
  let used = 0;
  for (const item of items) {
    const note = ` (+${items.length - kept.length - 1} more)`;
    const isLast = kept.length === items.length - 1;
    const next = used + (kept.length > 0 ? 2 : 0) + item.length;
    if (next + (isLast ? 0 : note.length) > maxChars) break;
    kept.push(item);
    used = next;
  }
  if (kept.length === 0) {
    const note = items.length > 1 ? ` (+${items.length - 1} more)` : '';
    const first = truncateAtWord(items[0], Math.max(0, maxChars - note.length));
    return first ? `${first}${note}` : undefined;
  }
  const more = items.length - kept.length;
  return `${kept.join(', ')}${more > 0 ? ` (+${more} more)` : ''}`;
};

/**
 * The gaps as labelled lines, one per kind: `Not searched: …` and `Not tied to the report: …`.
 * `maxChars` is shared between the lines. With `counted` each label carries its count
 * (`Not searched by Hunt Watch (2 gaps)`) and is part of what `maxChars` bounds.
 */
export const describeGapLists = (
  deduped: DedupedCoverageGaps,
  { maxChars, counted = false }: { maxChars?: number; counted?: boolean } = {}
): string[] => {
  const groups = gapGroups(deduped);
  return groups.flatMap((group) => {
    const unlinked = onlyUnlinkedGaps(group);
    const label = counted
      ? `${
          unlinked ? 'Matched but not tied to the report' : 'Not searched by Hunt Watch'
        } (${gapCountPhrase(group)})`
      : unlinked
        ? 'Not tied to the report'
        : 'Not searched';
    const share = maxChars === undefined ? undefined : Math.floor(maxChars / groups.length);
    const described = describeGaps(
      group,
      share === undefined ? undefined : share - (counted ? label.length + 2 : 0)
    );
    return described ? [`${label}: ${described}`] : [];
  });
};
