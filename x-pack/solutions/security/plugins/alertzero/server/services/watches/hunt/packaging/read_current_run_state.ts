/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { VersionedAttachment } from '@kbn/agent-builder-common';
import { findingMatchValidation } from '@kbn/alertzero-common';
import type { HuntUnlinkedMatchValidation } from '@kbn/alertzero-common';
import type { significantSecurityEventAttachmentDataSchema } from '../../../../../common/significant_security_event_schema';
import { significantSecurityEventAttachmentReadSchema } from '../../../../../common/significant_security_event_schema';
import { splitRemoteCluster } from '../../../../../common/remote_cluster';
import type { ResolveHostEnrollment } from '../../../fleet/resolve_host_enrollment';
import { HostOrigins, toEntityOrigin } from '../common/host_origin';
import { buildMatchesRequired } from '../common/matches_required';
import type { RehydrateProcessSelectors } from './rehydrate_process_selectors';
import type {
  CurrentRunFinding,
  CurrentRunHost,
  CurrentRunState,
  HuntEvidenceSummary,
  HuntEvidenceTechnique,
  UnconfirmedFinding,
} from './types';

/** Rank order for picking the single most severe current-run SSE severity. Higher wins. */
const SEVERITY_RANK: Record<string, number> = { low: 0, medium: 1, high: 2, critical: 3 };

/** Highest-ranked severity across current-run SSEs; every SSE carries one, so this is never empty. */
const pickHighestSeverity = (severities: string[]): string | undefined =>
  severities.reduce<string | undefined>((highest, candidate) => {
    if (highest === undefined) {
      return candidate;
    }
    return (SEVERITY_RANK[candidate] ?? 0) > (SEVERITY_RANK[highest] ?? 0) ? candidate : highest;
  }, undefined);

const SSE_ATTACHMENT_TYPE = 'security.significant_security_event';

type ParsedSse = ReturnType<typeof significantSecurityEventAttachmentReadSchema.parse>;

/** The sentence the SSE mapper falls back to when no behavior supplied a hypothesis. */
const GENERIC_HYPOTHESIS_PREFIX = 'Hunt Watch evaluated report';

/** `T1078.004 (Cloud Accounts)`, the SKI value for a technique. */
const TECHNIQUE_LABEL = /^(T\d{4}(?:\.\d{3})?) \((.+)\)$/;

const toFinding = (sse: ParsedSse): CurrentRunFinding => ({
  title: sse.title,
  ...(sse.hypothesis_tested.startsWith(GENERIC_HYPOTHESIS_PREFIX)
    ? {}
    : { hypothesis: sse.hypothesis_tested }),
  severity: sse.severity,
  ...(sse.corroborated_technique_id
    ? { corroboratedTechniqueId: sse.corroborated_technique_id }
    : {}),
  eventRefs: (sse.events ?? []).map((event) => ({
    index: event.source_index,
    ...(event.matched?.technique_id ? { techniqueId: event.matched.technique_id } : {}),
  })),
  tier1Indices: (sse.hunt_result?.tier1.per_index ?? []).map((entry) => entry.index),
  behaviors: (sse.hunt_result?.tier2?.behaviors ?? []).flatMap((behavior) =>
    behavior.execution?.executed === true && behavior.validated_esql
      ? [
          {
            techniqueId: behavior.technique_id,
            ...(behavior.technique_name ? { techniqueName: behavior.technique_name } : {}),
            title: behavior.title,
            confidence: behavior.confidence,
            validatedEsql: behavior.validated_esql,
            rowCount: behavior.execution.row_count,
            hit: behavior.execution.hit,
            ...(behavior.execution.inconclusive_reason
              ? { inconclusiveReason: behavior.execution.inconclusive_reason }
              : {}),
          },
        ]
      : []
  ),
  ...(sse.hunt_result?.time_range ? { window: sse.hunt_result.time_range } : {}),
  evidenceLines: [...sse.evidence_for, ...sse.evidence_against],
  hosts: sse.entities
    .filter((e) => e.field === 'host.name' || e.field === 'host.hostname')
    .map((e) => e.value),
  users: sse.entities.filter((e) => e.field === 'user.name').map((e) => e.value),
});

const collectTechniqueNames = (currentRun: ParsedSse[]): Record<string, string> => {
  const names: Record<string, string> = {};
  for (const sse of currentRun) {
    for (const ski of sse.security_knowledge_indicators) {
      if (ski.type !== 'technique') continue;
      const match = TECHNIQUE_LABEL.exec(ski.value);
      if (match) names[match[1]] = match[2];
    }
    for (const behavior of sse.hunt_result?.tier2?.behaviors ?? []) {
      if (behavior.technique_name) names[behavior.technique_id] = behavior.technique_name;
    }
  }
  return names;
};

const currentVersionData = (attachment: VersionedAttachment): unknown => {
  const version = attachment.versions.find((v) => v.version === attachment.current_version);
  return version?.data;
};

/** Every SSE attachment of this run and report that parses, confirmed and "Needs review" alike. */
const readCurrentRunFindings = ({
  attachments,
  reportId,
  runId,
}: {
  attachments: VersionedAttachment[] | undefined;
  reportId: string;
  runId: string;
}): ParsedSse[] =>
  (attachments ?? []).flatMap((attachment) => {
    if (attachment.type !== SSE_ATTACHMENT_TYPE) {
      return [];
    }
    const parsed = significantSecurityEventAttachmentReadSchema.safeParse(
      currentVersionData(attachment)
    );
    return parsed.success && parsed.data.run_id === runId && parsed.data.report_id === reportId
      ? [parsed.data]
      : [];
  });

/** The check returned no answer: its call failed or timed out, or the hunt ran out of time first. */
const NO_ANSWER_REASON_CODES: ReadonlySet<HuntUnlinkedMatchValidation['reason_code']> = new Set([
  'check_failed',
  'not_validated',
]);

/** Each current-run unconfirmed finding's host names and outcome, keyed by its technique. */
export const readUnconfirmedFindings = (args: {
  attachments: VersionedAttachment[] | undefined;
  reportId: string;
  runId: string;
}): Record<string, UnconfirmedFinding> => {
  const findings: Record<string, UnconfirmedFinding> = {};
  for (const sse of readCurrentRunFindings(args)) {
    const techniqueId = sse.unconfirmed_technique_id;
    if (techniqueId === undefined) {
      continue;
    }
    const names = sse.entities.filter((e) => e.field === 'host.name').map((e) => e.value);
    const read = findings[techniqueId];
    const validation = sse.hunt_result ? findingMatchValidation(sse.hunt_result) : undefined;
    const suspectedSeverity =
      validation?.outcome === 'suspected' ? validation.severity : read?.suspectedSeverity;
    const checkFailed = validation
      ? NO_ANSWER_REASON_CODES.has(validation.reason_code)
      : read?.checkFailed;
    findings[techniqueId] = {
      hosts: [...new Set([...(read?.hosts ?? []), ...names])],
      ...(suspectedSeverity ? { suspectedSeverity } : {}),
      ...(checkFailed ? { checkFailed: true } : {}),
    };
  }
  return findings;
};

/**
 * Structured Tier 1 / Tier 2 evidence for the current run, extracted once from
 * `hunt_result` rather than quoting each SSE's `evidence_for`/`evidence_against` verbatim
 * (which repeats the same sentence once per SSE).
 */
const extractEvidenceSummary = (
  currentRun: Array<ReturnType<typeof significantSecurityEventAttachmentDataSchema.parse>>
): HuntEvidenceSummary => {
  let tier1HitCount: number | undefined;
  const tier2ByTechnique = new Map<string, HuntEvidenceTechnique>();

  for (const sse of currentRun) {
    const totalHits = sse.hunt_result?.tier1.counts.total_hits;
    if (totalHits !== undefined) {
      tier1HitCount = tier1HitCount === undefined ? totalHits : Math.max(tier1HitCount, totalHits);
    }
    for (const behavior of sse.hunt_result?.tier2?.behaviors ?? []) {
      if (behavior.execution?.hit !== true) {
        continue;
      }
      const existing = tier2ByTechnique.get(behavior.technique_id);
      const rowCount = behavior.execution.row_count;
      if (!existing || rowCount > existing.rowCount) {
        tier2ByTechnique.set(behavior.technique_id, {
          techniqueId: behavior.technique_id,
          techniqueName: behavior.technique_name,
          rowCount,
        });
      }
    }
  }

  return {
    tier1HitCount,
    tier2Confirmed: [...tier2ByTechnique.values()],
  };
};

/** Min `from` / max `to` across every SSE that carried a `hunt_result.time_range`. */
const extractHuntWindow = (
  currentRun: Array<ReturnType<typeof significantSecurityEventAttachmentDataSchema.parse>>
): CurrentRunState['huntWindow'] => {
  let window: { from: string; to: string } | undefined;
  for (const sse of currentRun) {
    const range = sse.hunt_result?.time_range;
    if (!range) {
      continue;
    }
    window = window
      ? {
          from: Date.parse(range.from) < Date.parse(window.from) ? range.from : window.from,
          to: Date.parse(range.to) > Date.parse(window.to) ? range.to : window.to,
        }
      : { from: range.from, to: range.to };
  }
  return window;
};

/**
 * Reads the current run's confirmed SSE attachments and builds packaging state from them.
 * Returns undefined when no confirmed current-run SSE is present.
 */
export const readCurrentRunState = async ({
  attachments,
  reportId,
  runId,
  resolveHostEnrollment,
  rehydrateProcessSelectors,
}: {
  attachments: VersionedAttachment[] | undefined;
  reportId: string;
  runId: string;
  resolveHostEnrollment: ResolveHostEnrollment;
  rehydrateProcessSelectors: RehydrateProcessSelectors;
}): Promise<CurrentRunState | undefined> => {
  const currentRun = readCurrentRunFindings({ attachments, reportId, runId }).filter(
    (sse) => sse.unconfirmed_technique_id === undefined
  );

  if (currentRun.length === 0) {
    return undefined;
  }

  const hasConfirmedHit = currentRun.some((sse) => sse.hunt_result?.has_confirmed_hit === true);
  const titles = [...new Set(currentRun.map((sse) => sse.title))];
  const evidenceLines = [
    ...new Set(currentRun.flatMap((sse) => [...sse.evidence_for, ...sse.evidence_against])),
  ];
  const evidence = extractEvidenceSummary(currentRun);

  const techniques = [
    ...new Set(
      currentRun.flatMap((sse) =>
        sse.security_knowledge_indicators
          .filter((ski) => ski.type === 'technique')
          .map((ski) => ski.technique_id ?? ski.value)
      )
    ),
  ];

  const findings = currentRun.map(toFinding);
  const techniqueNames = collectTechniqueNames(currentRun);
  const users = [...new Set(findings.flatMap((finding) => finding.users))];
  const window = findings.find((finding) => finding.window)?.window;

  const severity = pickHighestSeverity(currentRun.map((sse) => sse.severity));

  const corroboratedTechniques = [
    ...new Set(
      currentRun
        .map((sse) => sse.corroborated_technique_id)
        .filter((techniqueId): techniqueId is string => techniqueId !== undefined)
    ),
  ];

  const entityValues = (matches: (field: string) => boolean): string[] => [
    ...new Set(
      currentRun.flatMap((sse) => sse.entities.filter((e) => matches(e.field)).map((e) => e.value))
    ),
  ];
  const hostNames = entityValues((field) => field === 'host.name' || field === 'host.hostname');
  // `users` above (from `findings`) already covers `user.name`. `services` is the same idea
  // for `service.name`, which no other feature derives yet. `user.email`/`user.id`/`service.id`
  // stay allowlisted for an agent-written SSE, though, and have no subject of their own to be
  // named by -- rather than going silent on that evidence, `hasUnnamedIdentityEntity` below
  // keeps a generic signal for it, mirroring how `hasIocIndicator` covers evidence with no
  // subject at all.
  const services = entityValues((field) => field === 'service.name');
  const hasUnnamedIdentityEntity = currentRun.some((sse) =>
    sse.entities.some(
      (e) => e.field === 'user.email' || e.field === 'user.id' || e.field === 'service.id'
    )
  );

  const alertRefs = currentRun.flatMap((sse) => sse.alerts ?? []);
  const eventRefs = currentRun.flatMap((sse) => sse.events ?? []);

  // Enrollment is resolved by host name against this deployment's Fleet, so a remote host
  // sharing a name with a local agent (`ubuntu`, `ip-10-0-0-12`) would resolve to that
  // unrelated agent. The run-wide cut resolves only on positive local evidence: an alert ref
  // (always local), a local hit index, or a truncated `per_index` that may hide one. A run
  // with no hit index has nothing to back an action. A host's own origin only narrows that
  // cut, never widens it: whoever writes an SSE can set `local` (and `hunt_result`, so Tier
  // 2's origins can't be trusted either). A host the hunt saw locally almost always comes
  // with local evidence; the exception, Tier 2 rows whose `_id` was dropped in a run whose
  // Tier 1 hits were all remote, fails closed. A host seen only on remote clusters is
  // never resolved; one with no origin (an older SSE, an agent-written entity, a source
  // breakdown that was cut off) follows the run-wide cut.
  //
  // Origins are read off `host.name` only, which is the field the mapper writes them on. A
  // `host.hostname` entity of the same value would otherwise merge in as an unknown
  // sighting and undo a known one.
  const hostOrigins = new HostOrigins();
  for (const sse of currentRun) {
    for (const entity of sse.entities) {
      if (entity.field === 'host.name') hostOrigins.add(entity.value, toEntityOrigin(entity));
    }
  }

  const hitIndices = [
    ...currentRun.flatMap((sse) =>
      (sse.hunt_result?.tier1.per_index ?? [])
        .filter((entry) => entry.hit_count > 0)
        .map((entry) => entry.index)
    ),
    ...eventRefs.map((e) => e.source_index),
  ];
  const hasLocalEvidence =
    alertRefs.length > 0 ||
    currentRun.some((sse) => sse.hunt_result?.tier1.per_index_truncated === true) ||
    hitIndices.some((index) => splitRemoteCluster(index).cluster === undefined);

  const hosts: CurrentRunHost[] = [];
  for (const name of hostNames) {
    const origin = hostOrigins.originOf(name);
    if (origin && !origin.local) {
      hosts.push({
        name,
        enrolled: false,
        capabilities: [],
        remoteClusters: origin.remote_clusters,
      });
      continue;
    }
    const enrollment = hasLocalEvidence
      ? await resolveHostEnrollment(name)
      : { enrolled: false as const };
    if (enrollment.enrolled) {
      hosts.push({
        name,
        enrolled: true,
        agentId: enrollment.agentId,
        capabilities: enrollment.capabilities,
        capabilitiesSource: enrollment.capabilitiesSource,
      });
    } else {
      hosts.push({ name, enrolled: false, capabilities: [] });
    }
  }

  const processSelectors = await rehydrateProcessSelectors({
    alerts: alertRefs.map((a) => ({ alert_id: a.alert_id, index: a.index })),
    events: eventRefs.map((e) => {
      const matched = {
        ...(e.matched?.technique_id ? { technique_id: e.matched.technique_id } : {}),
        ...(e.matched?.ioc ? { ioc: true as const } : {}),
      };
      return {
        event_id: e.event_id,
        source_index: e.source_index,
        ...(Object.keys(matched).length > 0 ? { matched } : {}),
      };
    }),
  });

  const hasIocIndicator = currentRun.some((sse) =>
    sse.security_knowledge_indicators.some((ski) => ski.type === 'ioc')
  );
  // The hunt names where a hit can become a response action (`actionable_indices`: mappings
  // that carry `process.entity_id` or `process.pid`) on each SSE, so packaging reads the
  // evidence against what the customer's mappings say rather than a seed list. An empty
  // list means nothing in this run is host-scoped, which is the right reading when the
  // customer has no process telemetry. Remote (`<cluster>:`) patterns are left out: a
  // remote host has no local Fleet agent to act on, so its evidence is never host-scoped
  // here, even though Tier 2 still hunts those streams.
  const matchesActionable = buildMatchesRequired([
    ...new Set(
      currentRun
        .flatMap((sse) => sse.hunt_result?.actionable_indices ?? [])
        .filter((pattern) => splitRemoteCluster(pattern).cluster === undefined)
    ),
  ]);
  const allEventsActionable = eventRefs.every((e) => matchesActionable(e.source_index));
  const hasProcessBearingEvent = eventRefs.some((e) => matchesActionable(e.source_index));
  const manualRemediation = [
    ...new Set(currentRun.flatMap((sse) => sse.maps_to_proposal?.manual_remediation ?? [])),
  ];

  return {
    runId,
    reportId,
    sseCount: currentRun.length,
    hasConfirmedHit,
    confidence: Math.max(...currentRun.map((sse) => sse.confidence)),
    huntWindow: extractHuntWindow(currentRun),
    titles,
    evidenceLines,
    techniques,
    findings,
    techniqueNames,
    users,
    ...(window ? { window } : {}),
    severity,
    corroboratedTechniques,
    hasIocIndicator,
    hasUnnamedIdentityEntity,
    allEventsActionable,
    hasProcessBearingEvent,
    manualRemediation,
    hosts,
    processSelectors,
    services,
    evidence,
  };
};
