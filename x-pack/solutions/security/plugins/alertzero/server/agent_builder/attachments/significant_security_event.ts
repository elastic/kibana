/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AttachmentTypeDefinition } from '@kbn/agent-builder-server/attachments';
import {
  findingMatchStatus,
  isUnconfirmedStatus,
  isUnlinkedExecution,
} from '@kbn/alertzero-common';
import { ALERTZERO_ATTACHMENT_TYPES } from '../../../common/constants';
import {
  significantSecurityEventAttachmentDataSchema,
  significantSecurityEventAttachmentReadSchema,
  type SignificantSecurityEventAttachmentData,
} from '../../../common/significant_security_event_schema';
import { createReadonlyAttachmentType } from './create_readonly_attachment_type';

export const SIGNIFICANT_SECURITY_EVENT_ATTACHMENT_ID =
  ALERTZERO_ATTACHMENT_TYPES.significantSecurityEvent;

/**
 * Characters each list section may spend. Every list in this payload is bounded by the schema
 * in item count but not in size — 50 evidence items of 2000 characters each is a valid
 * `evidence_for` — and at those bounds the whole representation runs past 900K characters.
 * `maxContentLength` alone cannot cover that: it cuts the string at one point, so the sections
 * that happen to come last (evidence, the proposal, the evaluation record) are dropped in
 * full, mid-entry, with nothing in the text saying they existed. Spending the budget per
 * section instead keeps every section present and names what it left out.
 *
 * Sized so the sum of all sections, plus one over-budget item each and the fixed header,
 * stays inside `maxContentLength`. Real payloads carry short items and never reach it.
 */
const HIT_SOURCE_LABELS = { tier1: 'IOC Hunt', tier2: 'Behavior Hunt' } as const;

const SECTION_CHAR_BUDGET = 8_000;

/**
 * Appends `items` until the section budget is spent, then names how many it left out. Always
 * emits at least one item, so a single over-long entry still reaches the agent.
 */
const pushBoundedSection = <T>(
  lines: string[],
  items: readonly T[],
  render: (item: T) => string
): void => {
  let spent = 0;
  let shown = 0;
  for (const item of items) {
    const line = render(item);
    if (shown > 0 && spent + line.length > SECTION_CHAR_BUDGET) {
      break;
    }
    lines.push(line);
    spent += line.length + 1;
    shown += 1;
  }
  if (shown < items.length) {
    lines.push(`  … ${items.length - shown} more not shown (section size limit reached)`);
  }
};

/** Names what the run left out, so a bounded list does not read as the complete set. */
const truncationNote = (truncated: boolean | undefined): string =>
  truncated ? ' (truncated by the producer: not the complete set)' : '';

type HuntResult = NonNullable<SignificantSecurityEventAttachmentData['hunt_result']>;
type HuntBehavior = NonNullable<HuntResult['tier2']>['behaviors'][number];

const isMatchRow = ({ execution }: HuntBehavior): boolean => isUnlinkedExecution(execution);

const formatBehaviorExecution = ({ execution, unlinked_match: match }: HuntBehavior): string => {
  // Absence is not a verdict: the producer reported no result for this behavior, which must
  // not read as "did not run".
  if (!execution) {
    return ' — execution not reported';
  }
  if (!execution.executed) {
    return ' — not executed';
  }
  if (execution.hit) {
    return ` — executed, hit (${execution.row_limit_reached ? 'at least ' : ''}${
      execution.row_count
    } row(s) in required indices)`;
  }
  if (isUnlinkedExecution(execution)) {
    const matched = `executed and matched ${execution.row_limit_reached ? 'at least ' : ''}${
      execution.row_count
    } row(s) in required indices, none tied to this report (unlinked_to_report).`;
    // The model's severity and outcome only. Its reason stays on the card.
    return match?.validation?.outcome === 'suspected'
      ? `, suspected hit at ${match.validation.severity} severity: ${matched} A model read at least one row as attack activity. This is not confirmed.`
      : `, needs review: ${matched} This is not evidence the environment is clean.`;
  }
  // `hit: false` with a reason means nothing was learned, not that nothing is there. Said
  // plainly, because only the reasonless case is evidence of a clean environment.
  return execution.inconclusive_reason
    ? ` — executed, no verdict (${execution.inconclusive_reason}); this is not evidence the environment is clean`
    : ` — executed, no rows in required indices (clean)`;
};

/** A match line names only the technique and tactics, not the extraction confidence. */
const formatBehavior = (behavior: HuntBehavior): string => {
  const tactics = behavior.tactic_ids.join(', ');
  const meta = isMatchRow(behavior)
    ? tactics
      ? ` (${tactics})`
      : ''
    : ` (${tactics}, confidence ${behavior.confidence})`;
  return `  ${behavior.technique_id}${meta}: ${behavior.title}${formatBehaviorExecution(behavior)}`;
};

const formatIocHuntLine = (tier1: HuntResult['tier1'], needsReview: boolean): string => {
  const { counts } = tier1;
  const returned =
    counts.returned_hits < counts.total_hits ? ` (${counts.returned_hits} returned)` : '';
  const figures = `${counts.total_hits} total hits${returned}, ${counts.affected_hosts} affected hosts, ${counts.affected_users} affected users`;
  if (needsReview) {
    return `IOC Hunt, for the whole report: ${tier1.status}, ${figures}.${
      counts.total_hits > 0 ? ' None of them is tied to this match.' : ''
    }`;
  }
  return `IOC Hunt: ${tier1.status} — ${figures}`;
};

const formatSignificantSecurityEventForAgent = (
  data: SignificantSecurityEventAttachmentData
): string => {
  const matchStatus = data.hunt_result ? findingMatchStatus(data.hunt_result) : undefined;
  const needsReview = isUnconfirmedStatus(matchStatus);
  const suspected = matchStatus === 'suspected';
  const matchTechniques = new Set(
    (data.hunt_result?.tier2?.behaviors ?? [])
      .filter(isMatchRow)
      .map(({ technique_id: techniqueId }) => techniqueId)
  );
  const lines: string[] = [
    `Significant security event: ${data.title}`,
    ...(suspected
      ? [
          `Finding: suspected hit, ${data.severity} severity. A model read at least one row a Behavior Hunt query matched as attack activity, but nothing ties the rows to this report, so nothing here is confirmed yet.`,
        ]
      : needsReview
        ? [
            'Finding: needs review. A Behavior Hunt query matched rows that nothing ties to this report, so nothing here is confirmed yet.',
          ]
        : []),
    // A review finding's confidence is a placeholder.
    needsReview
      ? `Severity: ${data.severity}`
      : `Severity: ${data.severity} (confidence ${data.confidence})`,
    `Status: ${data.status}`,
    `Source watch: ${data.source_watch} / Capability: ${data.capability} / Run: ${data.run_id}`,
    `Threat report: ${data.report_id}`,
    '',
    `Hypothesis tested: ${data.hypothesis_tested}`,
  ];

  // The hit-centric fields are what the card leads with; the agent reads the same story.
  if (data.summary) {
    lines.push(`Summary: ${data.summary}`);
  }
  if (data.basis) {
    lines.push(`Basis: ${data.basis}`);
  }
  if (data.detections && data.detections.length > 0) {
    lines.push('', 'Detections (what matched):');
    pushBoundedSection(lines, data.detections, (detection) => {
      const what =
        detection.kind === 'behavior'
          ? `behavior ${detection.technique_id ?? ''}${
              detection.technique_name ? ` ${detection.technique_name}` : ''
            }`
          : `ioc ${detection.matched_on[0]?.value ?? detection.id}${
              detection.field ? ` on ${detection.field}` : ''
            }`;
      const scope = [
        `${detection.total} event(s)`,
        detection.host_count !== undefined
          ? `${detection.host_count}${detection.hosts_truncated ? '+' : ''} host(s)`
          : undefined,
        detection.user_count !== undefined
          ? `${detection.user_count}${detection.users_truncated ? '+' : ''} user(s)`
          : undefined,
        detection.from_sample ? 'from sampled hits' : undefined,
      ]
        .filter((part): part is string => part !== undefined)
        .join(', ');
      return `  - ${what} [${detection.basis}]: ${scope}`;
    });
  }

  if (data.hunt_result) {
    const { tier1, tier2, hit_sources: hitSources } = data.hunt_result;
    const outcome = data.hunt_result.has_confirmed_hit
      ? 'confirmed hit'
      : suspected
        ? 'suspected hit, not confirmed'
        : needsReview
          ? 'needs review'
          : 'no confirmed hit';
    lines.push(
      '',
      `Hunt result: ${outcome} (${data.hunt_result.time_range.from} to ${data.hunt_result.time_range.to})`,
      // Which tier confirmed *this* finding. The tier statuses below are report-scoped, so a
      // Tier 1 status of `environment_hits_found` can accompany a finding Tier 1 never
      // corroborated; without this line the model attributes the hit to the wrong tier.
      `Confirmed by: ${
        hitSources.length > 0
          ? hitSources.map((source) => HIT_SOURCE_LABELS[source]).join(', ')
          : needsReview
            ? `nothing yet (${suspected ? 'suspected hit' : 'needs review'})`
            : 'nothing (no confirmed hit)'
      }`,
      formatIocHuntLine(tier1, needsReview)
    );
    if (tier1.per_index.length > 0) {
      lines.push(`  Per index${truncationNote(tier1.per_index_truncated)}:`);
      pushBoundedSection(
        lines,
        tier1.per_index,
        (entry) =>
          `    ${entry.index}: ${entry.hit_count} hit(s)${entry.required ? ' (required)' : ''}`
      );
    }
    const resolvedIocs = tier1.resolved_iocs ?? [];
    if (resolvedIocs.length > 0) {
      lines.push(`  Resolved IOCs${truncationNote(tier1.resolved_iocs_truncated)}:`);
      pushBoundedSection(lines, resolvedIocs, (ioc) => `    ${ioc.type}: ${ioc.value}`);
    }
    if (tier2) {
      lines.push(`Behavior Hunt: ${tier2.status}${truncationNote(tier2.behaviors_truncated)}`);
      pushBoundedSection(lines, tier2.behaviors, formatBehavior);
    }
  }

  lines.push('', 'Security knowledge indicators (taxonomy labels, not Discover IOCs):');
  if (data.security_knowledge_indicators.length === 0) {
    lines.push('  no indicators recorded');
  } else {
    pushBoundedSection(lines, data.security_knowledge_indicators, (indicator) => {
      const isMatchTechnique =
        indicator.technique_id !== undefined && matchTechniques.has(indicator.technique_id);
      const confidence =
        indicator.confidence != null && !isMatchTechnique
          ? ` (confidence ${indicator.confidence})`
          : '';
      const detail =
        indicator.type === 'technique' && indicator.technique_id
          ? ` [${indicator.technique_id}]`
          : indicator.type === 'ioc' && indicator.ioc
            ? ` [${indicator.ioc.type}: ${indicator.ioc.value}]`
            : '';
      return `  ${indicator.type}: ${indicator.value}${detail}${confidence}`;
    });
  }

  lines.push('', 'Entities:');
  if (data.entities.length === 0) {
    lines.push('  no entities recorded');
  } else {
    pushBoundedSection(lines, data.entities, (entity) => `  ${entity.field}: ${entity.value}`);
  }

  if (data.alerts && data.alerts.length > 0) {
    lines.push('', 'Alerts:');
    pushBoundedSection(lines, data.alerts, (alert) => {
      const timestamp = alert.timestamp ? ` @ ${alert.timestamp}` : '';
      return `  ${alert.alert_id} (${alert.index})${timestamp}`;
    });
  }

  if (data.events && data.events.length > 0) {
    lines.push('', 'Events:');
    pushBoundedSection(lines, data.events, (event) => {
      const matched = event.matched
        ? ` [matched: ${
            event.matched.ioc
              ? `ioc ${event.matched.ioc.value}`
              : event.matched.technique_id
                ? `technique ${event.matched.technique_id}`
                : 'unspecified'
          } on ${event.matched.field}]`
        : '';
      return `  ${event.event_id} (${event.source_index})${matched}`;
    });
  }

  lines.push('', 'Evidence for:');
  if (data.evidence_for.length === 0) {
    lines.push('  none recorded');
  } else {
    pushBoundedSection(lines, data.evidence_for, (item) => `  - ${item}`);
  }

  lines.push('', 'Evidence against:');
  if (data.evidence_against.length === 0) {
    lines.push('  none recorded');
  } else {
    pushBoundedSection(lines, data.evidence_against, (item) => `  - ${item}`);
  }

  if (data.evaluation_record_ref) {
    lines.push('', `Evaluation record: ${data.evaluation_record_ref}`);
  }

  if (data.truncated) {
    lines.push(
      `Note: this payload was truncated${
        data.truncated_original_count != null
          ? ` from ${data.truncated_original_count} original entries`
          : ''
      }; the counts above reflect only the retained entries.`
    );
  }

  return lines.join('\n');
};

const describePayload = `This attachment carries a Hunt-owned Significant Security Event.
The payload contains:
- title, severity, confidence, status: the headline classification of the event
- source_watch, capability, run_id, report_id: provenance of the hunt run that produced this event; report_id names the triggering threat report
- unconfirmed_technique_id: set only on an unconfirmed finding, whose technique's query matched rows that nothing ties to the report. It is a "Suspected hit" when a model read at least one row as attack activity, at the model's severity, and "Needs review" otherwise. Nothing on it is confirmed, and its rows still need a person to review them
- security_knowledge_indicators: typed taxonomy labels (technology/threat/risk/technique/ioc); technique entries carry technique_id, ioc entries carry a typed ioc value.
  These are NOT Discover IOCs by default (technology/threat/risk labels). Do not invent logs-* field mappings from \`type\`.
- entities: ECS \`{ field, value }\` refs (allowlisted entity fields only)
- alerts: \`{ alert_id, index, timestamp? }\` — always include the concrete alerts index
- events: \`{ event_id, source_index, timestamp?, matched? }\` — matched names the IOC or technique that produced the hit; source_index must be the hit's concrete _index (the .ds-... backing name for a data stream), never the data stream or alias searched
- summary, basis, detections: the hit-centric headline, the graded basis for the hit (ioc_strong, ioc_weak, behavior_only, ioc_and_behavior) and one entry per IOC or behavior that matched, with the field it matched on and its event/host/user scope. Old payloads may lack them.
- hunt_result: structured IOC Hunt / Behavior Hunt findings (status, counts, per-index hit detail, resolved IOCs, derived behaviors). Prefer these numbers over evidence_for/evidence_against when both are present.
  "Confirmed by" names the hunt(s) that corroborated this finding; the hunt statuses are report-scoped, so attribute the hit to that line and not to a hunt status. A behavior with "no verdict" learned nothing and is not evidence of a clean environment.
- hypothesis_tested, evidence_for, evidence_against: the hunt's working hypothesis and its analyst narrative on top of hunt_result
- evaluation_record_ref: link into the evaluation subsystem

Rendering this attachment inline displays the finding as a card: the headline with its basis, what matched and where, the hosts and users involved, related events with links to Discover, and the hypothesis with its evidence for and against.`;

export const createSignificantSecurityEventAttachmentType = (): AttachmentTypeDefinition =>
  createReadonlyAttachmentType({
    id: SIGNIFICANT_SECURITY_EVENT_ATTACHMENT_ID,
    schema: significantSecurityEventAttachmentDataSchema,
    readSchema: significantSecurityEventAttachmentReadSchema,
    formatForAgent: formatSignificantSecurityEventForAgent,
    describePayload,
    // Backstop only. The real bound is `SECTION_CHAR_BUDGET` per list section, which keeps a
    // payload at the schema's caps inside this limit; reaching it here would mean a section
    // grew unbounded, and the cut drops whole sections without saying so.
    maxContentLength: 150_000,
  });
