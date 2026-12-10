/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import {
  isAccepted,
  NIGHTSHIFT_EVIDENCE_SOURCE,
  normalizeEvidenceSource,
  SEEN_IN_ELASTICSEARCH,
  teamSlug,
  type FieldMeta,
  type FieldSuggestion,
  type LastSet,
  type LinkedObservation,
  type Observation,
  type SeenInSource,
  type SeenSignal,
  type OwnershipStatus,
  type OwnershipTeam,
  type ServiceRecord,
} from '@kbn/nightshift-investigations-plugin/common';
import { recordConfidence, type RecordConfidence, type RecordConfidenceLevel } from './confidence';
import { AGENT_ID, resolveObservationSource } from './observation_source';
import { sortSignals } from './seen_in_data';
import { carrierOf, matchesLearnedIn } from '../knowledge/wiki/learned_in';

/**
 * What the Teams and Services pages show, worked out from the records the API returns. Pure, so
 * the lists, the team page and the service flyout agree, and tests need no rendering.
 */

/** One thing waiting for a person, with the call that answers it. */
export type ReviewItem =
  | {
      kind: 'field';
      key: string;
      /** The record the suggestion sits on. */
      entity: 'team' | 'service';
      id: string;
      field: string;
      current?: string;
      suggestion: FieldSuggestion;
    }
  | {
      kind: 'owner_move';
      key: string;
      service: string;
      from: string;
      to: string;
      suggestion: FieldSuggestion;
    }
  | {
      kind: 'new_service';
      key: string;
      service: string;
      team: string;
      teamName: string;
      source?: string;
    }
  | {
      kind: 'suggested_service';
      key: string;
      service: string;
      source?: string;
    };

type ServiceLike = Pick<
  ServiceRecord,
  'name' | 'status' | 'source' | 'suggestions' | 'kind' | 'telemetry_names'
>;

const isPending = (status: OwnershipStatus | undefined) => status === 'suggested';

const fieldValue = (record: object, field: string): string | undefined => {
  const value = (record as Record<string, unknown>)[field];
  return Array.isArray(value) ? value.join(', ') : typeof value === 'string' ? value : undefined;
};

/** Field suggestions on a service, with owner suggestions as moves away from `ownerName`. */
const serviceSuggestionItems = (service: ServiceLike, ownerName: string): ReviewItem[] =>
  (service.suggestions ?? []).map((suggestion) =>
    suggestion.field === 'owner'
      ? {
          kind: 'owner_move',
          key: `move:${service.name}:${suggestion.id}`,
          service: service.name,
          from: ownerName,
          to: suggestion.value,
          suggestion,
        }
      : {
          kind: 'field',
          key: `field:${service.name}:${suggestion.id}`,
          entity: 'service',
          id: service.name,
          field: suggestion.field,
          current: fieldValue(service, suggestion.field),
          suggestion,
        }
  );

/**
 * A team's "To confirm" list: values sources reported for its fields, services suggested as its
 * own, and suggestions to move its services (to another team, or to it from another team).
 */
export const teamReviewItems = (
  team: OwnershipTeam,
  allTeams: readonly OwnershipTeam[] = []
): ReviewItem[] => {
  const fields: ReviewItem[] = (team.suggestions ?? []).map((suggestion) => ({
    kind: 'field',
    key: `field:${team.slug}:${suggestion.id}`,
    entity: 'team',
    id: team.slug,
    field: suggestion.field,
    current: fieldValue(team, suggestion.field),
    suggestion,
  }));
  const services: ReviewItem[] = team.services
    .filter(({ status }) => isPending(status))
    .map((service) => ({
      kind: 'new_service',
      key: `service:${team.slug}:${service.name}`,
      service: service.name,
      team: team.slug,
      teamName: team.name,
      source: service.source,
    }));
  const movesAway = team.services
    .filter(({ status }) => isAccepted(status))
    .flatMap((service) => serviceSuggestionItems(service, team.name));
  // Another team's service that a source says belongs here.
  const movesHere: ReviewItem[] = allTeams
    .filter((other) => other.slug !== team.slug)
    .flatMap((other) =>
      other.services
        .filter(({ status }) => isAccepted(status))
        .flatMap((service) =>
          (service.suggestions ?? [])
            .filter((s) => s.field === 'owner' && teamSlug(s.value) === team.slug)
            .map((suggestion): ReviewItem => ({
              kind: 'owner_move',
              key: `move:${service.name}:${suggestion.id}`,
              service: service.name,
              from: other.name,
              to: team.name,
              suggestion,
            }))
        )
    );
  return [...fields, ...services, ...movesAway, ...movesHere];
};

/** A service's "To confirm" list: suggested owners, values sources reported, or the service itself. */
export const serviceReviewItems = (service: ServiceRecord): ReviewItem[] => {
  const owners: Array<{ team: string; name: string; status: OwnershipStatus; source?: string }> = [
    ...(service.owner ? [service.owner] : []),
    ...(service.other_owners ?? []),
  ].filter(({ status }) => isPending(status));
  const ownerItems: ReviewItem[] = owners.map((owner) => ({
    kind: 'new_service',
    key: `service:${owner.team}:${service.name}`,
    service: service.name,
    team: owner.team,
    teamName: owner.name,
    source: owner.source ?? service.source,
  }));
  const standalone: ReviewItem[] =
    !service.owner && isPending(service.status) && !service.no_record && !seenInTelemetry(service)
      ? [
          {
            kind: 'suggested_service',
            key: `suggested:${service.name}`,
            service: service.name,
            source: service.source,
          },
        ]
      : [];
  return [
    ...standalone,
    ...ownerItems,
    ...serviceSuggestionItems(service, service.owner?.name ?? ''),
  ];
};

// ---------------------------------------------------------------------------------------------
// State: what we know is true, and what was only suggested
// ---------------------------------------------------------------------------------------------

/**
 * Confirmed: a person accepted it. Seen in data (services only): its name is in `service.name`.
 * Suggested: only a source (GitHub, PagerDuty, Rootly, an investigation) said so.
 */
export type KnownState = 'confirmed' | 'known' | 'suggested';

type TelemetryEvidence = Pick<ServiceRecord, 'seen_in_data' | 'seen_in'> &
  Partial<Parameters<typeof serviceSources>[0]>;

/**
 * Seen in telemetry: the data lookup says so, or the record keeps Elasticsearch evidence. The
 * lookup alone is not enough: it can time out or look back only 7 days, and a service that was
 * seen must not fall back to discovered.
 */
export const seenInTelemetry = (service: TelemetryEvidence): boolean =>
  Boolean(service.seen_in_data) ||
  Boolean(service.seen_in?.some(({ source }) => source === SEEN_IN_ELASTICSEARCH)) ||
  serviceSources(service).includes(SEEN_IN_ELASTICSEARCH);

/** Confirmed beats seen in data beats suggested. A dismissed record stays hidden. */
export const serviceState = (
  service: Pick<ServiceRecord, 'status' | 'owner'> & TelemetryEvidence
): KnownState | 'dismissed' => {
  const status = service.owner?.status ?? service.status;
  if (!service.owner && status === 'dismissed') {
    return 'dismissed';
  }
  return isAccepted(status) ? 'confirmed' : seenInTelemetry(service) ? 'known' : 'suggested';
};

/** Teams are known only when accepted. */
export const teamState = (team: Pick<OwnershipTeam, 'status'>): KnownState | 'dismissed' =>
  team.status === 'dismissed' ? 'dismissed' : isAccepted(team.status) ? 'confirmed' : 'suggested';

export const isKnownState = (state: KnownState) => state !== 'suggested';

/** The latest "who set it" among a record's fields. */
export const latestLastSet = (meta: Record<string, FieldMeta> | undefined): LastSet | undefined =>
  Object.values(meta ?? {})
    .flatMap((field) => (field.last_set ? [field.last_set] : []))
    .sort((a, b) => b.at.localeCompare(a.at))[0];

/**
 * When a record last changed, for a header's "Updated": the latest of its history, the fields a
 * person or the API set, and its creation and acceptance. Undefined when nothing is dated.
 */
export const recordUpdatedAt = (record: {
  history?: Array<{ at: string }>;
  meta?: Record<string, FieldMeta>;
  created?: { at: string };
  accepted?: { at: string };
}): string | undefined =>
  [
    ...(record.history ?? []).map(({ at }) => at),
    latestLastSet(record.meta)?.at,
    record.created?.at,
    record.accepted?.at,
  ]
    .filter((at): at is string => Boolean(at) && !Number.isNaN(Date.parse(at as string)))
    .sort((a, b) => Date.parse(b) - Date.parse(a))[0];

// ---------------------------------------------------------------------------------------------
// Sources: where a record or its fields were seen (system brands, not connector instances)
// ---------------------------------------------------------------------------------------------

/**
 * System brand for Provenance / Seen in / Source filter. Prefer evidence_source; fall back to
 * resolving the reporter. Drop agents and unknown non-brands so multi-connector spaces still show
 * `github` instead of a blank Seen in.
 */
const brandOf = (
  input: Pick<Observation, 'source' | 'evidence_source' | 'evidence'> & { source?: string }
): string | undefined => {
  const source = input.source?.trim() ?? '';
  const resolved = resolveObservationSource({
    source,
    evidence_source: input.evidence_source,
    evidence: input.evidence,
  });
  if (
    resolved.id === AGENT_ID ||
    resolved.id === 'nightshift' ||
    resolved.id === NIGHTSHIFT_EVIDENCE_SOURCE ||
    resolved.id === 'person'
  ) {
    return undefined;
  }
  return (
    normalizeEvidenceSource(resolved.id) ??
    normalizeEvidenceSource(input.evidence_source) ??
    normalizeEvidenceSource(source)
  );
};

/** Systems named on field observations. */
const observedSources = (meta: Record<string, FieldMeta> | undefined) =>
  Object.values(meta ?? {}).flatMap((field) => {
    const observation = field.observation;
    if (!observation) {
      return [];
    }
    const brand = brandOf(observation);
    return brand ? [brand] : [];
  });

/** Systems named on field suggestions (Evidence already shows these). */
const suggestionSources = (suggestions: readonly FieldSuggestion[] | undefined) =>
  (suggestions ?? []).flatMap((suggestion) => {
    const brand = brandOf(suggestion);
    return brand ? [brand] : [];
  });

/**
 * Sources from records linked into this one: prefer each observation's evidence_source (not only
 * the reporter), and brand prefixes on aliases ("GitHub: checkout-api").
 */
const linkedSources = (record: {
  linked_observations?: LinkedObservation[];
  aliases?: string[];
}) => [
  ...(record.linked_observations ?? [])
    .filter(({ evidence_source: from }) => from !== NIGHTSHIFT_EVIDENCE_SOURCE)
    .flatMap((observation) => {
      const brand = brandOf(observation);
      return brand ? [brand] : [];
    }),
  ...(record.aliases ?? []).flatMap((alias) => {
    const source = alias.match(/^([^:/]{1,40}):/)?.[1]?.trim();
    const brand = source ? normalizeEvidenceSource(source) : undefined;
    return brand ? [brand] : [];
  }),
];

const unique = (values: Array<string | undefined>) => [
  ...new Set(values.filter((value): value is string => Boolean(value) && value !== 'person')),
];

const brandFromReporter = (source: string | undefined) =>
  source ? brandOf({ source }) : undefined;

/** System brands that reported a team, its fields, suggestions or its services. */
export const teamSources = (team: OwnershipTeam): string[] =>
  unique([
    brandFromReporter(team.source),
    ...observedSources(team.meta),
    ...suggestionSources(team.suggestions),
    ...linkedSources(team),
    ...team.services.flatMap((service) => [
      brandFromReporter(service.source),
      ...observedSources(service.meta),
      ...suggestionSources(service.suggestions),
    ]),
  ]);

/** System brands that reported a service or its fields / suggestions. */
export const serviceSources = (
  service: Pick<
    ServiceRecord,
    'source' | 'other_owners' | 'meta' | 'suggestions' | 'linked_observations' | 'aliases'
  >
): string[] =>
  unique([
    brandFromReporter(service.source),
    ...(service.other_owners ?? []).map(({ source }) => brandFromReporter(source)),
    ...observedSources(service.meta),
    ...suggestionSources(service.suggestions),
    ...linkedSources(service),
  ]);

const connectorIdsOf = (
  meta: Record<string, FieldMeta> | undefined,
  suggestions: readonly FieldSuggestion[] | undefined
) =>
  unique([
    ...Object.values(meta ?? {}).map((field) => field.observation?.connector_id),
    ...(suggestions ?? []).map((suggestion) => suggestion.connector_id),
  ]);

/** Connector ids stamped on a team's observations and suggestions (and its services'). */
export const teamConnectors = (team: OwnershipTeam): string[] =>
  unique([
    ...connectorIdsOf(team.meta, team.suggestions),
    ...team.services.flatMap((service) => connectorIdsOf(service.meta, service.suggestions)),
  ]);

/** Connector ids stamped on a service's observations and suggestions. */
export const serviceConnectors = (service: ServiceRecord): string[] =>
  connectorIdsOf(service.meta, service.suggestions);

// ---------------------------------------------------------------------------------------------
// Lists and their filters
// ---------------------------------------------------------------------------------------------

export interface TeamRow {
  slug: string;
  name: string;
  status: OwnershipStatus;
  state: KnownState;
  lastSet?: LastSet;
  /** Ids of the connected sources among `sources`. */
  connectors: string[];
  serviceCount: number;
  /** Things to confirm, not counting the team itself being suggested. */
  toReview: number;
  reviewItems: ReviewItem[];
  sources: string[];
  /** How far to trust the record, from its freshness, sources and confirmation. */
  confidence: RecordConfidence;
  team: OwnershipTeam;
}

/** Maps a stored source string to a connected source's id, if it is one. */
export type ToConnector = (source: string) => string | undefined;

const connectorsOf = (sources: string[], toConnector?: ToConnector) => [
  ...new Set(sources.flatMap((source) => toConnector?.(source) ?? [])),
];

export const buildTeamRows = (
  teams: readonly OwnershipTeam[],
  toConnector?: ToConnector,
  now: Date = new Date()
): TeamRow[] =>
  teams
    .filter(({ status }) => status !== 'dismissed')
    .map((team) => ({
      slug: team.slug,
      name: team.name,
      status: team.status,
      state: teamState(team) as KnownState,
      lastSet: latestLastSet(team.meta),
      connectors: connectorsOf(teamSources(team), toConnector),
      serviceCount: team.services.filter(({ status }) => status !== 'dismissed').length,
      toReview: teamReviewItems(team, teams).length,
      reviewItems: teamReviewItems(team, teams),
      sources: teamSources(team),
      confidence: recordConfidence(team, now),
      team,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

/** A team needs review when something on it waits for a person: a differing value, a move, a suggested service. */
export const teamNeedsReview = (row: TeamRow) => row.toReview > 0;

export interface TeamFilters {
  needsReview?: boolean;
  /** Learned in these runs (investigations, scans, chats) or these kinds of run. */
  learnedIn?: string[];
  learnedInKinds?: string[];
  source?: string;
  status?: 'suggested' | 'accepted';
  /** Any of these levels; empty or missing is every level. */
  confidence?: RecordConfidenceLevel[];
  query?: string;
}

const matchesText = (query: string | undefined, values: Array<string | undefined>) => {
  const wanted = query?.trim().toLowerCase();
  return !wanted || values.some((value) => value?.toLowerCase().includes(wanted));
};

export const matchesConfidence = (
  level: RecordConfidenceLevel,
  wanted: readonly RecordConfidenceLevel[] | undefined
): boolean => !wanted?.length || wanted.includes(level);

export const filterTeamRows = (rows: readonly TeamRow[], filters: TeamFilters): TeamRow[] =>
  rows.filter(
    (row) =>
      (!filters.needsReview || teamNeedsReview(row)) &&
      (!filters.source || row.sources.includes(filters.source)) &&
      matchesLearnedIn(carrierOf(row.team), filters.learnedIn, filters.learnedInKinds) &&
      matchesConfidence(row.confidence.level, filters.confidence) &&
      (!filters.status ||
        (filters.status === 'accepted' ? isAccepted(row.status) : isPending(row.status))) &&
      matchesText(filters.query, [row.name, row.slug, ...row.team.aliases])
  );

export interface ServiceRow {
  name: string;
  kind?: string;
  owner?: ServiceRecord['owner'];
  telemetryNames: string[];
  sources: string[];
  /** Connector ids when a brand maps uniquely (optional chrome); Source filter uses brands. */
  connectors: string[];
  /** Where it was seen: Elasticsearch data first, then system brands (github, pagerduty, …). */
  seenIn: SeenInSource[];
  /** Brand ids in `seenIn`, for the Source filter and Group by Source. */
  sourceIds: string[];
  state: KnownState;
  seenAt?: string;
  signals: SeenSignal[];
  /**
   * The signals we have telemetry for (traces, logs, metrics, `unknown`), in that order. Empty
   * means no telemetry; it is separate from the sources the service was seen in.
   */
  telemetry: string[];
  lastSet?: LastSet;
  /** Seen in the data but nobody has recorded it: no owner, and nothing to accept. */
  noRecord: boolean;
  toReview: number;
  reviewItems: ReviewItem[];
  /** How far to trust the record, from its freshness, sources, telemetry and confirmation. */
  confidence: RecordConfidence;
  service: ServiceRecord;
}

/**
 * The signal types a service has telemetry for. A service the data knows but whose signals the
 * lookup did not name still has telemetry, as `unknown`.
 */
export const telemetryOf = (service: ServiceRecord, seenIn: readonly SeenInSource[]): string[] => {
  const types = [
    ...new Set(sortSignals(service.seen_in_data?.signals ?? []).map(({ type }) => type)),
  ];
  return types.length === 0 && seenIn.some(({ source }) => source === SEEN_IN_ELASTICSEARCH)
    ? ['unknown']
    : types;
};

/**
 * Elasticsearch data first (the response's `seen_in`, or its `seen_in_data`), then system brands.
 * Does not require a unique connector mapping — multi-GitHub spaces still show `github`.
 */
export const seenInOf = (service: ServiceRecord, brands: readonly string[]): SeenInSource[] => {
  const data =
    service.seen_in?.find(({ source }) => source === SEEN_IN_ELASTICSEARCH) ??
    (service.seen_in_data
      ? { source: SEEN_IN_ELASTICSEARCH, last_seen: service.seen_in_data.last_seen }
      : undefined);
  const brandEntries = brands
    .filter((brand) => brand !== SEEN_IN_ELASTICSEARCH)
    .map(
      (brand) =>
        service.seen_in?.find(({ source }) => source === brand) ?? {
          source: brand,
        }
    );
  return [...(data ? [data] : []), ...brandEntries];
};

export const buildServiceRows = (
  services: readonly ServiceRecord[],
  toConnector?: ToConnector,
  now: Date = new Date()
): ServiceRow[] =>
  services
    .filter((service) => serviceState(service) !== 'dismissed')
    .map((service) => {
      const sources = serviceSources(service);
      const connectors = connectorsOf(sources, toConnector);
      const seenIn = seenInOf(service, sources);
      return { service, connectors, sources, seenIn };
    })
    .map(({ service, connectors, sources, seenIn }) => ({
      name: service.name,
      kind: service.kind,
      owner: service.owner,
      telemetryNames: service.telemetry_names ?? [],
      sources,
      connectors,
      seenIn,
      sourceIds: seenIn.map(({ source }) => source),
      state: serviceState(service) as KnownState,
      seenAt: service.seen_in_data?.last_seen,
      signals: service.seen_in_data?.signals ?? [],
      telemetry: telemetryOf(service, seenIn),
      lastSet: latestLastSet(service.meta),
      noRecord: Boolean(service.no_record),
      toReview: serviceReviewItems(service).length,
      reviewItems: serviceReviewItems(service),
      confidence: recordConfidence(service, now),
      service,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

export type TelemetryFilter = 'has' | 'none';

/**
 * The Telemetry filter from the URL: `telemetry=has|none`. The retired `data=in|out` (In data,
 * Not in data) in an old link means the same, so it maps onto it.
 */
export const parseTelemetryFilter = (
  telemetry: string | null | undefined,
  legacyData?: string | null
): TelemetryFilter | undefined =>
  telemetry === 'has' || telemetry === 'none'
    ? telemetry
    : legacyData === 'in'
      ? 'has'
      : legacyData === 'out'
        ? 'none'
        : undefined;

export type OwnerFilter = 'has' | 'none';

/** The Owner filter from the URL: `owner=has|none`. The old `unowned=1` means `owner=none`. */
export const parseOwnerFilter = (
  owner: string | null | undefined,
  legacyUnowned?: string | null
): OwnerFilter | undefined =>
  owner === 'has' || owner === 'none' ? owner : legacyUnowned === '1' ? 'none' : undefined;

export interface ServiceFilters {
  needsReview?: boolean;
  /** Learned in these runs (investigations, scans, chats) or these kinds of run. */
  learnedIn?: string[];
  learnedInKinds?: string[];
  /** An owning team's id, accepted or suggested. */
  team?: string;
  /** Has an accepted or suggested owner, or has none. */
  owner?: OwnerFilter;
  /** One state, from a group's name. */
  state?: KnownState;
  /** Sources it was seen in: Elasticsearch data (`elasticsearch`) or a connector id. */
  sources?: string[];
  /** Has telemetry (any signal), or none. Separate from `sources`. */
  telemetry?: TelemetryFilter;
  /** Any of these levels; empty or missing is every level. */
  confidence?: RecordConfidenceLevel[];
  query?: string;
}

export const matchesSources = (
  sourceIds: readonly string[],
  sources: readonly string[] | undefined
): boolean => !sources?.length || sources.some((id) => sourceIds.includes(id));

export const filterServiceRows = (
  rows: readonly ServiceRow[],
  filters: ServiceFilters
): ServiceRow[] =>
  rows.filter(
    (row) =>
      (!filters.needsReview || row.toReview > 0) &&
      (!filters.team || row.owner?.team === filters.team) &&
      (!filters.owner || Boolean(row.owner) === (filters.owner === 'has')) &&
      (!filters.state || row.state === filters.state) &&
      matchesLearnedIn(carrierOf(row.service), filters.learnedIn, filters.learnedInKinds) &&
      matchesConfidence(row.confidence.level, filters.confidence) &&
      matchesSources(row.sourceIds, filters.sources) &&
      (!filters.telemetry || row.telemetry.length > 0 === (filters.telemetry === 'has')) &&
      matchesText(filters.query, [row.name, row.owner?.name, ...row.telemetryNames])
  );

// ---------------------------------------------------------------------------------------------
// Known and Suggestions views, and the banner counts
// ---------------------------------------------------------------------------------------------

export type ListView = 'known' | 'suggestions';

export const parseView = (value: string | null | undefined): ListView =>
  value === 'suggestions' ? 'suggestions' : 'known';

export const inView = <Row extends { state: KnownState }>(
  rows: readonly Row[],
  view: ListView
): Row[] =>
  rows.filter((row) => (view === 'known' ? isKnownState(row.state) : !isKnownState(row.state)));

/** How many suggestions each system brand reported (a row counts once per brand). */
export const suggestionCountsBySource = (
  rows: ReadonlyArray<{ state: KnownState; sources: string[] }>
): Array<{ source: string; count: number }> => {
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (!isKnownState(row.state)) {
      row.sources.forEach((id) => counts.set(id, (counts.get(id) ?? 0) + 1));
    }
  }
  return [...counts]
    .map(([source, count]) => ({ source, count }))
    .sort((a, b) => b.count - a.count || a.source.localeCompare(b.source));
};

// ---------------------------------------------------------------------------------------------
// Why a row needs review
// ---------------------------------------------------------------------------------------------

export interface ReviewReason {
  /** A short label that fits one line: "Suggested owner: Kibana", "Slack differs". */
  text: string;
  /** The full sentence, with the source, for a tooltip. */
  detail: string;
  /** Accept answers it in place; Review opens the record. */
  action: 'accept' | 'review';
  /** The team to accept, for a suggested owner. */
  team?: string;
  /** The service a suggested owner or suggested service is about. */
  service?: string;
  /** What a field is called, for a differing value. */
  item: ReviewItem;
}

/**
 * What a source is, for a short label: a connector's name, or the kind of a free-text title
 * ("investigation: PagerDuty services kibana-sdh ..." is just "investigation").
 */
export const sourceKind = (source: string | undefined): string | undefined => {
  const kind = source?.split(':')[0].trim();
  return kind ? (kind.length > 24 ? `${kind.slice(0, 23)}…` : kind) : undefined;
};

const withSource = (text: string, source: string | undefined) => {
  const kind = sourceKind(source);
  return kind ? `${text} (${kind})` : text;
};

/** One item as the reason shown in a list: "Suggested owner: Kibana (PagerDuty)", "Slack differs". */
export const reviewReason = (
  item: ReviewItem,
  fieldLabel: (field: string) => string,
  forTeam = false
): ReviewReason => {
  switch (item.kind) {
    case 'new_service': {
      const text = forTeam
        ? i18n.translate('xpack.nightshift.ownershipPages.reason.suggestedServiceOf', {
            defaultMessage: 'Suggested service: {service}',
            values: { service: item.service },
          })
        : i18n.translate('xpack.nightshift.ownershipPages.reason.suggestedOwner', {
            defaultMessage: 'Suggested owner: {team}',
            values: { team: item.teamName },
          });
      return {
        item,
        action: 'accept',
        team: item.team,
        service: item.service,
        text,
        detail: withSource(text, item.source),
      };
    }
    case 'suggested_service': {
      const text = i18n.translate('xpack.nightshift.ownershipPages.reason.suggestedService', {
        defaultMessage: 'Suggested service',
      });
      return { item, action: 'accept', text, detail: withSource(text, item.source) };
    }
    case 'owner_move':
      return {
        item,
        action: 'review',
        text: i18n.translate('xpack.nightshift.ownershipPages.reason.ownerDiffers', {
          defaultMessage: 'Owner differs',
        }),
        detail: i18n.translate('xpack.nightshift.ownershipPages.reason.ownerDiffersDetail', {
          defaultMessage: 'Owner differs: {source} says {to}',
          values: { source: sourceKind(item.suggestion.source) ?? '', to: item.to },
        }),
      };
    case 'field': {
      const field = fieldLabel(item.field);
      return {
        item,
        action: 'review',
        text: i18n.translate('xpack.nightshift.ownershipPages.reason.fieldDiffers', {
          defaultMessage: '{field} differs',
          values: { field },
        }),
        detail: withSource(
          i18n.translate('xpack.nightshift.ownershipPages.reason.fieldDiffersDetail', {
            defaultMessage: '{field} differs: {current} → {value}',
            values: {
              field,
              current: item.current || '—',
              value: item.suggestion.value,
            },
          }),
          item.suggestion.source
        ),
      };
    }
  }
};
