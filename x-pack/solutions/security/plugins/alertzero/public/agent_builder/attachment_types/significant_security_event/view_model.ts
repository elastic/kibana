/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Attachment } from '@kbn/agent-builder-common/attachments';
import type { ActionButton, HeaderBadge } from '@kbn/agent-builder-browser/attachments';
import {
  findingMatchStatus,
  isUnconfirmedStatus,
  isUnlinkedExecution,
  type HuntUnlinkedMatchValidation,
} from '@kbn/alertzero-common';
import { i18n } from '@kbn/i18n';
import type { AttachmentNavigationDeps } from '../navigation';
import { buildAlertsLookupEsql, buildEventsLookupEsql } from '../navigation';
import { buildDiscoverActionButton, joinSubtitle } from '../shared/attachment_definition_helpers';
import { significantSecurityEventAttachmentReadSchema } from '../../../../common/significant_security_event_schema';
import type { SignificantSecurityEventAttachmentData } from '../../../../common/significant_security_event_schema';
import {
  buildSummary,
  classifyBasis,
  deriveDetections,
  findingMatchValidation,
  groupEventsByDetection,
  iocOfDetection,
  reconcileIocDetectionFields,
  type SseBasis,
  type SseDetection,
  type SseEventGroup,
} from '../../../../common/sse_view';

export const OPEN_EVENTS_LABEL = i18n.translate(
  'xpack.alertzero.agentBuilder.attachments.sse.openEventsInDiscover',
  { defaultMessage: 'Open cited events' }
);

export const OPEN_ALERTS_LABEL = i18n.translate(
  'xpack.alertzero.agentBuilder.attachments.sse.openAlertsInDiscover',
  { defaultMessage: 'Open alerts in Discover' }
);

export type { SignificantSecurityEventAttachmentData } from '../../../../common/significant_security_event_schema';

export type SignificantSecurityEventAttachment = Attachment<
  string,
  SignificantSecurityEventAttachmentData
>;

/** Convenience view-model aliases for the renderer, all inferred from the zod schema. */
export type SecurityKnowledgeIndicator =
  SignificantSecurityEventAttachmentData['security_knowledge_indicators'][number];
export type SignificantSecurityEventRef = NonNullable<
  SignificantSecurityEventAttachmentData['events']
>[number];
export type SignificantSecurityAlertRef = NonNullable<
  SignificantSecurityEventAttachmentData['alerts']
>[number];
export type HuntResult = NonNullable<SignificantSecurityEventAttachmentData['hunt_result']>;
export type HuntResultBehavior = NonNullable<HuntResult['tier2']>['behaviors'][number];
export type HuntResultBehaviorExecution = NonNullable<HuntResultBehavior['execution']>;
export type SseEntityRef = SignificantSecurityEventAttachmentData['entities'][number];

/**
 * Validates the raw attachment payload against the zod schema. The server already
 * validates on write with the identical schema, so a payload that fails here is one
 * the server would have rejected; the renderer falls back to its empty state.
 */
export const parseSignificantSecurityEventData = (
  candidate: unknown
): SignificantSecurityEventAttachmentData | undefined => {
  const result = significantSecurityEventAttachmentReadSchema.safeParse(candidate);
  return result.success ? result.data : undefined;
};

const FROM_REPORT_LABEL = (reportId: string) =>
  i18n.translate('xpack.alertzero.agentBuilder.attachments.sse.subtitleFromReport', {
    defaultMessage: 'From {reportId}',
    values: { reportId },
  });

const BASIS_BADGE_LABELS: Record<SseBasis, string> = {
  ioc_strong: i18n.translate('xpack.alertzero.agentBuilder.attachments.sse.basisIocStrong', {
    defaultMessage: 'Strong IOC',
  }),
  ioc_weak: i18n.translate('xpack.alertzero.agentBuilder.attachments.sse.basisIocWeak', {
    defaultMessage: 'Weak IOC',
  }),
  behavior_only: i18n.translate('xpack.alertzero.agentBuilder.attachments.sse.basisBehaviorOnly', {
    defaultMessage: 'Behavior only',
  }),
  ioc_and_behavior: i18n.translate(
    'xpack.alertzero.agentBuilder.attachments.sse.basisIocAndBehavior',
    { defaultMessage: 'IOC and behavior' }
  ),
};

/** Hollow header badge for a graded SSE basis (chrome + inline fallback). */
export const basisHeaderBadge = (basis: SseBasis): HeaderBadge => ({
  label: BASIS_BADGE_LABELS[basis],
  color: 'hollow',
});

export const NEEDS_REVIEW_LABEL = i18n.translate(
  'xpack.alertzero.agentBuilder.attachments.sse.needsReview',
  { defaultMessage: 'Needs review' }
);

export const SUSPECTED_HIT_LABEL = i18n.translate(
  'xpack.alertzero.agentBuilder.attachments.sse.suspectedHit',
  { defaultMessage: 'Suspected hit' }
);

const SUSPECTED_HIT_NOTE = i18n.translate(
  'xpack.alertzero.agentBuilder.attachments.sse.suspectedHitNote',
  {
    defaultMessage:
      'A model read at least one row as attack activity. Nothing ties the rows to this report, so a person still has to confirm it.',
  }
);

/** An attack read settles as a Suspected hit, so it never needs a "Needs review" note. */
type NeedsReviewReasonCode = Exclude<HuntUnlinkedMatchValidation['reason_code'], 'attack'>;

/** Why a match is still "Needs review" after a model's read. None of them clears it. */
const NEEDS_REVIEW_NOTES: Record<NeedsReviewReasonCode, string> = {
  not_validated: i18n.translate(
    'xpack.alertzero.agentBuilder.attachments.sse.needsReviewNotValidated',
    {
      defaultMessage:
        'No model checked these rows in the time the hunt allows. A person still has to look at them.',
    }
  ),
  check_failed: i18n.translate(
    'xpack.alertzero.agentBuilder.attachments.sse.needsReviewCheckFailed',
    {
      defaultMessage: 'The model check on these rows failed. A person still has to look at them.',
    }
  ),
  row_limit: i18n.translate('xpack.alertzero.agentBuilder.attachments.sse.needsReviewRowLimit', {
    defaultMessage:
      'The query matched more rows than a model can read in full, so no model verdict applies. A person still has to look at them.',
  }),
  read_as_routine: i18n.translate(
    'xpack.alertzero.agentBuilder.attachments.sse.needsReviewReadAsRoutine',
    {
      defaultMessage:
        'A model read these rows as routine activity. A person still has to look at them.',
    }
  ),
  inconclusive: i18n.translate(
    'xpack.alertzero.agentBuilder.attachments.sse.needsReviewInconclusive',
    {
      defaultMessage:
        'A model could not tell whether these rows are an attack. A person still has to look at them.',
    }
  ),
};

const needsReviewNoteOf = ({
  reason_code: reasonCode,
}: HuntUnlinkedMatchValidation): string | undefined =>
  reasonCode === 'attack' ? undefined : NEEDS_REVIEW_NOTES[reasonCode];

/** Whether a behavior's query matched rows that nothing ties to the report. */
export const isMatchRow = ({ execution }: HuntResultBehavior): boolean =>
  isUnlinkedExecution(execution);

/** Entity-line chips ordered host → user → service. */
const ENTITY_FIELD_ORDER = ['host.name', 'user.name', 'service.name'] as const;

const entityFieldRank = (field: string): number => {
  const index = (ENTITY_FIELD_ORDER as readonly string[]).indexOf(field);
  return index === -1 ? ENTITY_FIELD_ORDER.length : index;
};

export interface SseEntityLine {
  /** Entities ordered host.name, user.name, then service.name for chip rendering. */
  entities: SseEntityRef[];
  /** max(unique host names in entities, tier1.counts.affected_hosts), entities alone when it needs review. */
  hostCount: number;
  /** max(unique user names in entities, tier1.counts.affected_users), entities alone when it needs review. */
  userCount: number;
}

/** What the card says about a finding whose Behavior Hunt rows nothing ties to the report. */
export interface SseUnconfirmedView {
  status: 'suspected' | 'needs_review';
  /** One sentence on what a model made of the rows, absent when no model looked at them. */
  note?: string;
  /** The model's own words, on a Suspected hit only. The card is the one surface that shows them. */
  reason?: string;
}

/**
 * Hit-centric fields the renderer reads after parse. Old payloads without
 * `summary` / `basis` / `detections` are derived here via `alertzero/common/sse_view/`
 * never from `resolved_iocs` or knowledge indicators.
 */
export interface SseViewModel {
  summary: string;
  basis?: SseBasis;
  detections: SseDetection[];
  eventGroups: SseEventGroup[];
  /** Display string for the Hypothesis section. */
  hypothesisDisplay: string;
  entityLine: SseEntityLine;
  /** Set when the hunt confirmed nothing and a Behavior Hunt query matched rows nothing ties to the report. */
  unconfirmed?: SseUnconfirmedView;
}

const toUnconfirmedView = (huntResult: HuntResult): SseUnconfirmedView | undefined => {
  const status = findingMatchStatus(huntResult);
  if (!isUnconfirmedStatus(status)) {
    return undefined;
  }
  const validation = findingMatchValidation(huntResult);
  if (status === 'suspected') {
    return {
      status,
      note: SUSPECTED_HIT_NOTE,
      ...(validation?.reason ? { reason: validation.reason } : {}),
    };
  }
  const note = validation ? needsReviewNoteOf(validation) : undefined;
  return { status: 'needs_review', ...(note ? { note } : {}) };
};

const uniqueNamesForField = (entities: readonly SseEntityRef[], field: string): number =>
  new Set(entities.filter((entity) => entity.field === field).map((entity) => entity.value)).size;

/**
 * Entity line under the headline: chips from the stored `entities` array
 * (already the cross-tier union), ordered host → user → service, with host/user
 * counts as the larger of the unique names in that array and Tier 1's wide counts.
 * No second rollup from `detections[]`.
 */
const buildEntityLine = (
  entities: readonly SseEntityRef[],
  tier1Counts: HuntResult['tier1']['counts'] | undefined
): SseEntityLine => {
  const ordered = [...entities].sort((a, b) => entityFieldRank(a.field) - entityFieldRank(b.field));

  const hostNames = uniqueNamesForField(entities, 'host.name');
  const userNames = uniqueNamesForField(entities, 'user.name');

  return {
    entities: ordered,
    hostCount: Math.max(hostNames, tier1Counts?.affected_hosts ?? 0),
    userCount: Math.max(userNames, tier1Counts?.affected_users ?? 0),
  };
};

/**
 * Grades an old payload that has no stored `basis`. Prefers IOC
 * values on the cited events; only when no IOC event exists does it fall back
 * to `hit_sources` for `behavior_only` / `ioc_and_behavior`.
 */
/**
 * Grades an old payload (no stored `basis`) the way the mapper grades a new one: from the
 * derived detections' IOCs plus whether a Tier 2 behavior hit. Without any IOC detection
 * the IOC strength is unknown: a behavior hit still grades (`hit_sources` says whether
 * Tier 1 hit too), but a Tier 1 hit alone gets no badge rather than a misleading "weak" one.
 */
const classifyBasisFromDetections = (
  detections: readonly SseDetection[],
  huntResult: HuntResult | undefined
): SseBasis | undefined => {
  if (!huntResult) {
    return undefined;
  }
  const iocs = detections
    .map(iocOfDetection)
    .filter((ioc): ioc is NonNullable<typeof ioc> => ioc !== undefined);
  const hasBehaviorHit =
    huntResult.hit_sources.includes('tier2') ||
    (huntResult.tier2?.behaviors ?? []).some((behavior) => behavior.execution?.hit === true);
  if (iocs.length > 0) {
    return classifyBasis(iocs, hasBehaviorHit);
  }
  if (hasBehaviorHit) {
    return huntResult.hit_sources.includes('tier1') ? 'ioc_and_behavior' : 'behavior_only';
  }
  return undefined;
};

/**
 * Builds the hit-centric view model after parse. New payloads keep their stored
 * `summary` / `basis` / `detections`; old ones derive them via the shared helpers
 * so the card renders the same shape either way.
 *
 * A stored `detections` array is authoritative even when empty: a technique-scoped
 * entry confirmed by an attributed alert alone has nothing that matched, and the
 * mapper writes `[]` to say so. Only an absent array (a payload written before the
 * field existed) is derived, because `hunt_result.tier1.per_ioc` is report-wide and
 * deriving from it would show IOCs that another technique matched under this one.
 * For that reason a technique-scoped payload without the field derives from its cited
 * `events[]` alone, which the mapper already scoped to the technique, and not from
 * `per_ioc`, the same way the mapper derives a technique-scoped entry.
 */
export const toSseViewModel = (parsed: SignificantSecurityEventAttachmentData): SseViewModel => {
  const events = parsed.events ?? [];
  const huntResult = parsed.hunt_result;
  const techniqueId = parsed.corroborated_technique_id;
  const derivationSource =
    huntResult && techniqueId
      ? { ...huntResult, tier1: { ...huntResult.tier1, per_ioc: undefined } }
      : huntResult;
  const rawDetections =
    parsed.detections ?? deriveDetections(derivationSource, events, { techniqueId });
  // Stored `per_ioc.field` can name the first searched slot rather than the field that
  // actually hit; reconcile against cited events so What matched + Discover pivots agree.
  const detections = reconcileIocDetectionFields(rawDetections, events);

  const summary =
    parsed.summary ?? buildSummary(detections, { techniqueId: parsed.corroborated_technique_id });

  const basis = parsed.basis ?? classifyBasisFromDetections(detections, huntResult);

  const eventGroups = groupEventsByDetection(events, detections, huntResult);

  const unconfirmed = huntResult ? toUnconfirmedView(huntResult) : undefined;

  return {
    summary: summary || parsed.title,
    ...(basis ? { basis } : {}),
    detections,
    eventGroups,
    hypothesisDisplay: parsed.hypothesis_tested,
    entityLine: buildEntityLine(
      parsed.entities,
      unconfirmed ? undefined : huntResult?.tier1.counts
    ),
    ...(unconfirmed ? { unconfirmed } : {}),
  };
};

/** The status badge of an unconfirmed finding. */
export const unconfirmedLabel = ({ status }: SseUnconfirmedView): string =>
  status === 'suspected' ? SUSPECTED_HIT_LABEL : NEEDS_REVIEW_LABEL;

const headerBadgeFor = ({ basis, unconfirmed }: SseViewModel): HeaderBadge | undefined => {
  if (basis) {
    return basisHeaderBadge(basis);
  }
  return unconfirmed ? { label: unconfirmedLabel(unconfirmed), color: 'warning' } : undefined;
};

/**
 * Chrome title / subtitle / basis badge for an SSE attachment. Severity, status,
 * and confidence stay in the card body; the chrome header carries basis, or
 * "Suspected hit" or "Needs review" on a finding that has none.
 */
export const buildSignificantSecurityEventHeadline = (
  parsed: SignificantSecurityEventAttachmentData | undefined,
  data: { source_watch?: string; capability?: string } | undefined
): { title: string; subtitle?: string; basisBadge?: HeaderBadge } => {
  const viewModel = parsed ? toSseViewModel(parsed) : undefined;
  const title = viewModel?.summary ?? '';

  const subtitle = parsed?.report_id
    ? joinSubtitle(FROM_REPORT_LABEL(parsed.report_id), parsed.capability)
    : joinSubtitle(data?.source_watch, data?.capability);

  const basisBadge = viewModel ? headerBadgeFor(viewModel) : undefined;

  return {
    title,
    ...(subtitle ? { subtitle } : {}),
    ...(basisBadge ? { basisBadge } : {}),
  };
};

/**
 * The single Discover exit the SSE header offers: all of its referenced events at once, or
 * its alerts when it carries no events. Shared with inline content, which renders the
 * headline fields itself when this yields no button (Agent Builder then omits the chrome
 * header entirely, so title/severity/status/confidence would otherwise be invisible).
 */
export const buildSignificantSecurityEventActionButtons = ({
  parsed,
  navigation,
}: {
  parsed: SignificantSecurityEventAttachmentData | undefined;
  navigation: AttachmentNavigationDeps;
}): ActionButton[] => {
  if (!parsed) {
    return [];
  }

  const events = parsed.events ?? [];
  const alerts = parsed.alerts ?? [];
  const exit =
    events.length > 0
      ? { esql: buildEventsLookupEsql({ events }), label: OPEN_EVENTS_LABEL }
      : {
          esql: buildAlertsLookupEsql({ alerts, spaceId: navigation.spaceId }),
          label: OPEN_ALERTS_LABEL,
        };

  return buildDiscoverActionButton({
    share: navigation.share,
    esql: exit.esql,
    label: exit.label,
  });
};
