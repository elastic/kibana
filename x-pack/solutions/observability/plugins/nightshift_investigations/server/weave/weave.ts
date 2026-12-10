/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import type { KibanaRequest, Logger } from '@kbn/core/server';
import type { LearnedIn } from '../../common/learned_in';
import {
  MAX_LINKED_OBSERVATIONS,
  NIGHTSHIFT_EVIDENCE_SOURCE,
  SEEN_IN_ELASTICSEARCH,
  TEAM_FIELDS,
  aliasName,
  isAccepted,
  normalizeEntityName,
  normalizeEvidenceSource,
  splitServices,
  teamSlug,
  type FieldSuggestion,
  type LinkedObservation,
  type OwnedService,
  type SameAsSuggestion,
  type Team,
  type WeaveCounts,
} from '../../common/ownership';
import {
  OwnershipNotFoundError,
  OwnershipValidationError,
  allServiceNames,
  cleanAliases,
  entriesOf,
  findStandalone,
  findTeam,
  record,
  sameService,
  serviceRecord,
  stamp,
  type OwnershipState,
  type WriteContext,
} from '../ownership/ownership_state';
import {
  findMatches,
  matchPair,
  type MatchEntity,
  type MatchOptions,
  type MatchPair,
} from './match';

/**
 * The weave: after a scan, the same team or service found by different sources (GitHub repos,
 * PagerDuty and Rootly services and teams, `service.name` in the data) becomes one record.
 *
 * - Exact matches (see match.ts) are linked: the most evidenced record keeps its name and takes in
 *   the others' observations (each with its own source and Learned in), aliases, telemetry names,
 *   suggestions and owners, plus a "Linked by Nightshift" observation saying why. The others go.
 *   An accepted record is never merged away or changed: what it gains is aliases, observations and
 *   suggestions. Two accepted records are never merged by Nightshift: they get a "Same as?".
 * - Likely matches become "Same as?" suggestions on the stronger record, once; a dismissed pair is
 *   never suggested again.
 * - Gaps are filled by suggestion: a linked record's owner or contacts that the kept record lacks.
 *
 * Running it twice changes nothing the second time. Pure over the state; the client writes it.
 */

export interface WeaveOptions extends Pick<MatchOptions, 'maxPerEntity' | 'maxTotal'> {
  /** `service.name` values seen in the data, lower-case. Links them and ranks records as known. */
  observedNames?: string[];
}

export const EMPTY_WEAVE_COUNTS: WeaveCounts = {
  linked: 0,
  same_as_suggested: 0,
  owners_filled: 0,
  multi_source: 0,
  truncated: false,
};

const NIGHTSHIFT = 'Nightshift';
const LINKED_SUMMARY = 'Linked by Nightshift: names match';

type Owner = Team | OwnedService;

/** Who linked two records: Nightshift on its own, or a person accepting a "Same as?". */
export interface Linker {
  by: string;
  via: 'ui' | 'api';
}

const iso = (ctx: WriteContext) => ctx.now.toISOString();

// ---------------------------------------------------------------------------------------------
// Sources
// ---------------------------------------------------------------------------------------------

/** "PagerDuty", "pagerduty-import", ".pagerduty_mcp" to `pagerduty`; undefined when not a system. */
const systemOf = (raw: string | undefined): string | undefined =>
  normalizeEvidenceSource(raw) ?? normalizeEvidenceSource(raw?.replace(/[\s_-]*import$/i, ''));

const aliasSource = (alias: string) => alias.match(/^([^:/]{1,40}):/)?.[1];

/**
 * Prefer a known brand id when the stamp is one (`PagerDuty` → `pagerduty`); otherwise keep the
 * raw connector name so remote Elasticsearch finds stay on that connector, not `elasticsearch`.
 */
const provenanceOf = (raw: string | undefined): string | undefined => {
  if (!raw || raw === NIGHTSHIFT_EVIDENCE_SOURCE || raw === 'person') {
    return undefined;
  }
  return systemOf(raw) ?? raw;
};

/** Prefer a connector observer over a shared elasticsearch evidence brand. */
const observationProvenance = (
  evidenceSource: string | undefined,
  source: string | undefined
): string | undefined => {
  const brand = systemOf(evidenceSource);
  if (
    brand === SEEN_IN_ELASTICSEARCH &&
    source &&
    source !== 'Elasticsearch data' &&
    source.toLowerCase() !== SEEN_IN_ELASTICSEARCH &&
    !systemOf(source)
  ) {
    return source;
  }
  return provenanceOf(evidenceSource) ?? provenanceOf(source);
};

/** The systems / connectors a set of records was found in. */
export const recordSystems = (records: readonly Owner[]): string[] => {
  const out = new Set<string>();
  const add = (id: string | undefined) => {
    if (id && id !== NIGHTSHIFT_EVIDENCE_SOURCE) {
      out.add(id);
    }
  };
  for (const owner of records) {
    add(provenanceOf(owner.source));
    add(provenanceOf(owner.created?.source));
    for (const meta of Object.values(owner.meta ?? {})) {
      if (meta.observation) {
        add(observationProvenance(meta.observation.evidence_source, meta.observation.source));
      }
    }
    for (const linked of owner.linked_observations ?? []) {
      add(
        linked.evidence_source === NIGHTSHIFT_EVIDENCE_SOURCE
          ? undefined
          : observationProvenance(linked.evidence_source, linked.source)
      );
    }
    for (const suggestion of owner.suggestions ?? []) {
      add(observationProvenance(suggestion.evidence_source, suggestion.source));
    }
    for (const alias of owner.aliases ?? []) {
      add(systemOf(aliasSource(alias)));
    }
  }
  return [...out].sort();
};

/** What a source calls itself on a record: "PagerDuty", or undefined for a person. */
const sourceLabel = (owner: Owner): string | undefined => {
  const label = owner.created?.source ?? owner.source;
  return label && label !== 'person' ? label : undefined;
};

// ---------------------------------------------------------------------------------------------
// Services as one thing: the entries of every team that holds it, and the ownerless record
// ---------------------------------------------------------------------------------------------

interface ServiceParts {
  name: string;
  entries: Array<{ team: Team; owned: OwnedService }>;
  standalone?: OwnedService;
  all: OwnedService[];
}

export const partsOf = (state: OwnershipState, name: string): ServiceParts => {
  const entries = entriesOf(state, name);
  const standalone = findStandalone(state, name);
  return {
    name,
    entries,
    standalone,
    all: [...entries.map(({ owned }) => owned), ...(standalone ? [standalone] : [])],
  };
};

const isLiveService = (parts: ServiceParts) => parts.all.some((s) => s.status !== 'dismissed');
const isAcceptedService = (parts: ServiceParts) => parts.all.some((s) => isAccepted(s.status));
/** The record carrying the service's own fields, as the routes read it. */
const carrierOf = (state: OwnershipState, name: string): OwnedService | undefined =>
  serviceRecord(state, name)?.owned;

const evidenceCount = (owners: readonly Owner[]) =>
  owners.reduce(
    (sum, owner) =>
      sum +
      Object.values(owner.meta ?? {}).filter(({ observation }) => observation).length +
      (owner.linked_observations?.length ?? 0) +
      (owner.suggestions?.length ?? 0),
    0
  );

// ---------------------------------------------------------------------------------------------
// Small writes, each a no-op when already done (so a second run changes nothing)
// ---------------------------------------------------------------------------------------------

const keepLinked = (owner: Owner, added: readonly LinkedObservation[]) => {
  if (added.length === 0) {
    return;
  }
  owner.linked_observations = [...(owner.linked_observations ?? []), ...added].slice(
    -MAX_LINKED_OBSERVATIONS
  );
};

/** Everything a record observed, as linked observations from `from`. */
const observationsOf = (owner: Owner, from: string): LinkedObservation[] => [
  ...Object.entries(owner.meta ?? {}).flatMap(([field, meta]) =>
    (meta.by_source?.length ? meta.by_source : meta.observation ? [meta.observation] : []).map(
      (observation) => ({ ...observation, field, from })
    )
  ),
  ...(owner.linked_observations ?? []),
];

/** The link itself, as the Evidence tab shows it: why, when, in which run, and by whom. */
const linkObservation = (
  ctx: WriteContext,
  from: string,
  reason: string,
  linker?: Linker
): LinkedObservation => ({
  field: 'same_as',
  value: from,
  from,
  source: linker ? linker.by : NIGHTSHIFT,
  seen_at: iso(ctx),
  evidence: reason,
  evidence_source: NIGHTSHIFT_EVIDENCE_SOURCE,
  summary: linker ? `Linked by ${linker.by}: same as ${from}`.slice(0, 120) : LINKED_SUMMARY,
  ...(linker ? { by: linker.by, via: linker.via } : {}),
  ...(ctx.learned_in && !linker ? { learned_in: ctx.learned_in } : {}),
});

const silenced = (owner: Owner, field: string, value: string, now: Date) =>
  (owner.meta?.[field]?.keep_current ?? []).some(
    (kept) => kept.value === value && Date.parse(kept.until) > now.getTime()
  );

/** Adds a suggestion unless the same value is suggested already or was kept current. */
const suggestOnce = (
  owner: Owner,
  ctx: WriteContext,
  suggestion: Omit<FieldSuggestion, 'id' | 'seen_at'>
): boolean => {
  if (
    owner.suggestions?.some((s) => s.field === suggestion.field && s.value === suggestion.value) ||
    silenced(owner, suggestion.field, suggestion.value, ctx.now)
  ) {
    return false;
  }
  owner.suggestions = [
    ...(owner.suggestions ?? []),
    {
      ...suggestion,
      id: randomUUID(),
      seen_at: iso(ctx),
      ...(ctx.learned_in ? { learned_in: ctx.learned_in } : {}),
    },
  ];
  return true;
};

/** "Via PagerDuty — https://...": where a filled value came from, with its link. */
const viaEvidence = (source: string, evidence: string | undefined) => {
  const url = evidence?.match(/https:\/\/[^\s)]+/)?.[0];
  return `Via ${source}${url ? ` — ${url}` : ''}`;
};

const addAliases = (owner: Owner, names: readonly string[], own: string) => {
  const next = cleanAliases([
    ...(owner.aliases ?? []),
    ...names.filter((name) => aliasName(name).toLowerCase() !== own.toLowerCase()),
  ]);
  if (JSON.stringify(next) !== JSON.stringify(owner.aliases ?? [])) {
    owner.aliases = next;
  }
};

const otherSameAs = (
  into: Owner,
  from: Owner,
  intoId: string,
  fromId: string,
  sameId: (a: string, b: string) => boolean
) => {
  const have = into.same_as_suggestions ?? [];
  const moved = (from.same_as_suggestions ?? []).filter(
    (s) => !sameId(s.id, intoId) && !sameId(s.id, fromId) && !have.some((h) => sameId(h.id, s.id))
  );
  if (moved.length > 0) {
    into.same_as_suggestions = [...have, ...moved];
  }
  const dismissed = [
    ...new Set([...(into.dismissed_same_as ?? []), ...(from.dismissed_same_as ?? [])]),
  ].filter((id) => !sameId(id, intoId));
  if (dismissed.length > (into.dismissed_same_as?.length ?? 0)) {
    into.dismissed_same_as = dismissed;
  }
};

/** Adds a "Same as?" on `holder`, unless it is there already or a person said no. */
export const addSameAs = (
  holder: Owner,
  ctx: WriteContext,
  other: Omit<SameAsSuggestion, 'suggested_at' | 'learned_in'>,
  otherRecord?: Owner,
  holderId?: string
): boolean => {
  if (
    holder.dismissed_same_as?.includes(other.id) ||
    holder.same_as_suggestions?.some((s) => s.id === other.id) ||
    (holderId &&
      (otherRecord?.dismissed_same_as?.includes(holderId) ||
        otherRecord?.same_as_suggestions?.some((s) => s.id === holderId)))
  ) {
    return false;
  }
  holder.same_as_suggestions = [
    ...(holder.same_as_suggestions ?? []),
    {
      ...other,
      score: Math.round(other.score * 100) / 100,
      suggested_at: iso(ctx),
      ...(ctx.learned_in ? { learned_in: ctx.learned_in } : {}),
    },
  ];
  return true;
};

// ---------------------------------------------------------------------------------------------
// Merging
// ---------------------------------------------------------------------------------------------

/** Folds one service record into another: observations, suggestions, names. Never its status. */
const foldService = (
  ctx: WriteContext,
  target: OwnedService,
  source: OwnedService,
  from: string
): void => {
  keepLinked(target, observationsOf(source, from));
  for (const suggestion of source.suggestions ?? []) {
    if (
      !target.suggestions?.some((s) => s.field === suggestion.field && s.value === suggestion.value)
    ) {
      target.suggestions = [...(target.suggestions ?? []), suggestion];
    }
  }
  const telemetry = splitServices(source.telemetry_names).filter(
    (name) => !splitServices(target.telemetry_names).includes(name)
  );
  if (isAccepted(target.status)) {
    for (const name of telemetry) {
      suggestOnce(target, ctx, {
        field: 'telemetry_names',
        value: name,
        source: sourceLabel(source) ?? NIGHTSHIFT,
        evidence: `Telemetry name of ${from}`,
      });
    }
  } else if (telemetry.length > 0) {
    target.telemetry_names = [...(target.telemetry_names ?? []), ...telemetry];
  }
  if (!target.kind && source.kind && !isAccepted(target.status)) {
    target.kind = source.kind;
  }
  addAliases(target, source.aliases ?? [], target.name);
  otherSameAs(target, source, target.name, from, sameService);
  if (source.last_seen_at && (!target.last_seen_at || source.last_seen_at > target.last_seen_at)) {
    target.last_seen_at = source.last_seen_at;
  }
};

/**
 * Links service `from` into service `into`: every team's entry for it, and its ownerless record.
 * An accepted `into` keeps its owner: other owners become owner suggestions on it.
 */
export const mergeServiceInto = (
  state: OwnershipState,
  ctx: WriteContext,
  intoName: string,
  fromName: string,
  reason: string,
  counts: WeaveCounts = { ...EMPTY_WEAVE_COUNTS },
  linker?: Linker
): void => {
  const into = partsOf(state, intoName);
  const from = partsOf(state, fromName);
  if (into.all.length === 0 || from.all.length === 0 || sameService(intoName, fromName)) {
    throw new OwnershipNotFoundError(
      `No service "${into.all.length === 0 ? intoName : fromName}".`
    );
  }
  const fromCarrier = carrierOf(state, fromName)!;
  const fromLabel = sourceLabel(fromCarrier);
  const intoAccepted = isAcceptedService(into);
  const hadOwner = into.entries.some(({ owned }) => owned.status !== 'dismissed');
  const acceptedEntry = into.entries.find(({ owned }) => isAccepted(owned.status));
  let filled = false;

  for (const { team, owned } of from.entries) {
    team.services = team.services.filter((s) => s !== owned);
    const mine = team.services.find((s) => sameService(s.name, intoName));
    if (mine) {
      foldService(ctx, mine, owned, fromName);
      continue;
    }
    if (intoAccepted && owned.status !== 'dismissed') {
      // The accepted record keeps its owner; this team's claim waits for a person.
      const target = acceptedEntry?.owned ?? carrierOf(state, intoName)!;
      foldService(ctx, target, owned, fromName);
      if (acceptedEntry?.team.slug !== team.slug) {
        const observed = owned.meta?.owner?.observation;
        const source = owned.source ?? fromLabel ?? NIGHTSHIFT;
        if (
          suggestOnce(target, ctx, {
            field: 'owner',
            value: team.name,
            source,
            evidence: viaEvidence(source, observed?.evidence),
            ...(observed?.evidence_source ? { evidence_source: observed.evidence_source } : {}),
            summary: `Owner of ${fromName} in ${source}`.slice(0, 120),
          }) &&
          !hadOwner
        ) {
          filled = true;
        }
      }
      continue;
    }
    // Not accepted: the entry becomes this team's (suggested) ownership of `into`.
    const moved: OwnedService = { ...owned, name: intoName };
    const standalone = findStandalone(state, intoName);
    if (standalone) {
      foldService(ctx, moved, standalone, intoName);
      moved.created = standalone.created ?? moved.created;
      state.services = state.services.filter((s) => s !== standalone);
    }
    team.services.push(moved);
    team.services.sort((a, b) => a.name.localeCompare(b.name));
    record(team, ctx, `${fromName} linked into ${intoName}`);
    if (!hadOwner && moved.status !== 'dismissed') {
      filled = true;
    }
  }

  if (from.standalone) {
    state.services = state.services.filter((s) => s !== from.standalone);
    foldService(ctx, carrierOf(state, intoName)!, from.standalone, fromName);
  }

  const carrier = carrierOf(state, intoName)!;
  addAliases(carrier, [fromLabel ? `${fromLabel}: ${fromName}` : fromName], intoName);
  keepLinked(carrier, [linkObservation(ctx, fromName, reason, linker)]);
  // Suggestions elsewhere that named the record that is gone now name the one kept.
  for (const owner of allOwners(state)) {
    retarget(owner, fromName, intoName, 'service', owner === carrier);
  }
  counts.linked += 1;
  if (filled) {
    counts.owners_filled += 1;
  }
};

/** Links team `from` into team `into`: its names, observations, services and contacts. */
export const mergeTeamInto = (
  state: OwnershipState,
  ctx: WriteContext,
  intoSlug: string,
  fromSlug: string,
  reason: string,
  counts: WeaveCounts = { ...EMPTY_WEAVE_COUNTS },
  linker?: Linker
): void => {
  const into = findTeam(state, intoSlug);
  const from = findTeam(state, fromSlug);
  if (into === from) {
    throw new OwnershipValidationError('A team cannot be linked into itself.');
  }
  const label = sourceLabel(from);
  keepLinked(into, [
    ...observationsOf(from, from.name),
    linkObservation(ctx, from.name, reason, linker),
  ]);
  addAliases(into, [label ? `${label}: ${from.name}` : from.name, ...from.aliases], into.name);

  // Contacts the kept team lacks, as suggestions with where they came from.
  for (const field of TEAM_FIELDS) {
    const offered = [
      ...(from[field]
        ? [
            {
              value: from[field]!,
              source: label ?? NIGHTSHIFT,
              evidence: from.meta?.[field]?.observation?.evidence,
              evidence_source: from.meta?.[field]?.observation?.evidence_source,
            },
          ]
        : []),
      ...(from.suggestions ?? []).filter((s) => s.field === field),
    ];
    for (const value of offered) {
      if (into[field] === value.value) {
        continue;
      }
      const empty = !into[field] && !into.suggestions?.some((s) => s.field === field);
      const added = suggestOnce(into, ctx, {
        field,
        value: value.value,
        source: value.source,
        evidence: viaEvidence(value.source, value.evidence),
        ...(value.evidence_source ? { evidence_source: value.evidence_source } : {}),
        summary: `From ${from.name} in ${value.source}`.slice(0, 120),
      });
      if (added && empty) {
        counts.owners_filled += 1;
      }
    }
  }

  for (const owned of from.services) {
    const mine = into.services.find((s) => sameService(s.name, owned.name));
    if (mine) {
      foldService(ctx, mine, owned, owned.name);
      if (!isAccepted(mine.status) && owned.status === 'suggested' && mine.status === 'dismissed') {
        // Seen again by another source: back to suggested, as observe does.
        mine.status = 'suggested';
        mine.previously_dismissed = true;
      }
    } else {
      into.services.push(owned);
    }
  }
  into.services.sort((a, b) => a.name.localeCompare(b.name));
  otherSameAs(into, from, into.slug, from.slug, (a, b) => a === b);
  if (from.last_seen_at && (!into.last_seen_at || from.last_seen_at > into.last_seen_at)) {
    into.last_seen_at = from.last_seen_at;
  }
  state.teams = state.teams.filter((team) => team !== from);
  record(into, ctx, `linked ${from.name} (${reason.charAt(0).toLowerCase()}${reason.slice(1)})`);

  // Whatever pointed at the team that is gone points at the one kept.
  for (const team of state.teams) {
    if (team.fallback_team === from.slug) {
      team.fallback_team = into.slug;
    }
  }
  for (const owner of allOwners(state)) {
    for (const suggestion of owner.suggestions ?? []) {
      if (suggestion.field === 'owner' && teamSlug(suggestion.value) === from.slug) {
        suggestion.value = into.name;
      }
    }
    retarget(owner, from.slug, into.slug, 'team', owner === into, into.name);
  }
  counts.linked += 1;
};

const allOwners = (state: OwnershipState): Owner[] => [
  ...state.teams,
  ...state.teams.flatMap((team) => team.services),
  ...state.services,
];

/** A "Same as?" naming a record that was linked away names the one kept (or goes, on itself). */
const retarget = (
  owner: Owner,
  fromId: string,
  intoId: string,
  kind: 'team' | 'service',
  isInto: boolean,
  intoName: string = intoId
) => {
  const list = owner.same_as_suggestions;
  if (!list?.some((s) => s.kind === kind && s.id === fromId)) {
    return;
  }
  const next = list
    .map((s) => (s.kind === kind && s.id === fromId ? { ...s, id: intoId, name: intoName } : s))
    .filter(
      (s, index, all) =>
        !(isInto && s.kind === kind && s.id === intoId) &&
        all.findIndex((other) => other.kind === s.kind && other.id === s.id) === index
    );
  if (next.length > 0) {
    owner.same_as_suggestions = next;
  } else {
    delete owner.same_as_suggestions;
  }
};

/** Adds a name seen in the data to a service as a telemetry name (a suggestion when accepted). */
const linkTelemetry = (
  state: OwnershipState,
  ctx: WriteContext,
  serviceName: string,
  telemetry: string,
  reason: string,
  counts: WeaveCounts,
  linker?: Linker
): void => {
  const carrier = carrierOf(state, serviceName);
  if (!carrier || splitServices(carrier.telemetry_names).includes(telemetry)) {
    return;
  }
  if (!linker && isAcceptedService(partsOf(state, serviceName))) {
    if (
      suggestOnce(carrier, ctx, {
        field: 'telemetry_names',
        value: telemetry,
        source: NIGHTSHIFT,
        evidence: `Seen in service.name in the data. ${reason}`,
        evidence_source: SEEN_IN_ELASTICSEARCH,
        summary: LINKED_SUMMARY,
      })
    ) {
      counts.same_as_suggested += 1;
    }
    return;
  }
  carrier.telemetry_names = [...(carrier.telemetry_names ?? []), telemetry];
  if (linker) {
    stamp(carrier, ctx, 'telemetry_names');
  }
  keepLinked(carrier, [
    {
      ...linkObservation(ctx, telemetry, reason, linker),
      field: 'telemetry_names',
    },
  ]);
  counts.linked += 1;
};

// ---------------------------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------------------------

/** Groups ids linked by exact pairs. */
const clustersOf = (pairs: readonly MatchPair[]): string[][] => {
  const parent = new Map<string, string>();
  const find = (id: string): string => {
    const up = parent.get(id) ?? id;
    if (up === id) {
      return id;
    }
    const root = find(up);
    parent.set(id, root);
    return root;
  };
  for (const { a, b } of pairs) {
    const [ra, rb] = [find(a), find(b)];
    if (ra !== rb) {
      parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb);
    }
  }
  const groups = new Map<string, string[]>();
  for (const id of new Set(pairs.flatMap(({ a, b }) => [a, b]))) {
    const root = find(id);
    groups.set(root, [...(groups.get(root) ?? []), id]);
  }
  return [...groups.values()].map((ids) => ids.sort());
};

const reasonFor = (pairs: readonly MatchPair[], a: string, b: string) =>
  pairs.find((p) => (p.a === a && p.b === b) || (p.a === b && p.b === a))?.reason ??
  pairs.find((p) => p.a === b || p.b === b)?.reason ??
  'Names match';

const teamRank = (team: Team) => [
  isAccepted(team.status) ? 1 : 0,
  evidenceCount([team]),
  team.services.length,
];

const compareRanks = (x: number[], y: number[]) => {
  for (let i = 0; i < x.length; i++) {
    if (x[i] !== y[i]) {
      return y[i] - x[i];
    }
  }
  return 0;
};

const teamEntity = (team: Team): MatchEntity => ({
  id: team.slug,
  names: [team.name, ...team.aliases.map(aliasName)],
  sources: recordSystems([team]),
});

/** A service's names: its own, its telemetry names and its aliases. */
const serviceNames = (state: OwnershipState, name: string): string[] => {
  const parts = partsOf(state, name);
  return [
    name,
    ...parts.all.flatMap((s) => splitServices(s.telemetry_names)),
    ...parts.all.flatMap((s) => (s.aliases ?? []).map(aliasName)),
  ];
};

const serviceEntity = (state: OwnershipState, name: string, id: string = name): MatchEntity => ({
  id,
  names: serviceNames(state, name),
  sources: recordSystems(partsOf(state, name).all),
});

const telemetryEntity = (name: string, id: string = name): MatchEntity => ({
  id,
  names: [name],
  sources: [SEEN_IN_ELASTICSEARCH],
});

/** From this score a near-match between suggested teams is merged, not just suggested. */
const STRONG_TEAM_SCORE = 0.9;

const weaveTeams = (
  state: OwnershipState,
  ctx: WriteContext,
  counts: WeaveCounts,
  options: WeaveOptions
) => {
  const live = state.teams.filter((team) => team.status !== 'dismissed');
  const { exact, likely, truncated } = findMatches(live.map(teamEntity), {
    ...options,
    kind: 'team',
  });
  counts.truncated ||= truncated;
  const mergedInto = new Map<string, string>();
  const bySlug = (slug: string) => state.teams.find((team) => team.slug === slug);
  for (const cluster of clustersOf(exact)) {
    const members = cluster
      .map(bySlug)
      .filter((team): team is Team => Boolean(team))
      .sort((x, y) => compareRanks(teamRank(x), teamRank(y)) || x.name.localeCompare(y.name));
    const [kept, ...others] = members;
    for (const other of others) {
      const reason = reasonFor(exact, kept.slug, other.slug);
      if (isAccepted(other.status)) {
        // Two records people accepted: a person decides.
        if (
          addSameAs(
            kept,
            ctx,
            {
              id: other.slug,
              name: other.name,
              kind: 'team',
              sources: recordSystems([other]),
              reason,
              score: 1,
            },
            other,
            kept.slug
          )
        ) {
          counts.same_as_suggested += 1;
        }
        continue;
      }
      mergeTeamInto(state, ctx, kept.slug, other.slug, reason, counts);
      mergedInto.set(other.slug, kept.slug);
    }
  }
  const resolve = (slug: string) => mergedInto.get(slug) ?? slug;
  for (const pair of likely) {
    const [x, y] = [bySlug(resolve(pair.a)), bySlug(resolve(pair.b))];
    if (!x || !y || x === y) {
      continue;
    }
    const [holder, other] = compareRanks(teamRank(x), teamRank(y)) <= 0 ? [x, y] : [y, x];
    // A strong near-match between two suggested teams is one team: merged, with the other name
    // kept as an alias and a linked observation. A person who said "not the same" is respected,
    // and accepted teams are never merged here.
    if (
      pair.score >= STRONG_TEAM_SCORE &&
      !isAccepted(holder.status) &&
      !isAccepted(other.status) &&
      !holder.dismissed_same_as?.includes(other.slug) &&
      !other.dismissed_same_as?.includes(holder.slug)
    ) {
      mergeTeamInto(state, ctx, holder.slug, other.slug, pair.reason, counts);
      mergedInto.set(other.slug, holder.slug);
      continue;
    }
    if (
      addSameAs(
        holder,
        ctx,
        {
          id: other.slug,
          name: other.name,
          kind: 'team',
          sources: recordSystems([other]),
          reason: pair.reason,
          score: pair.score,
        },
        other,
        holder.slug
      )
    ) {
      counts.same_as_suggested += 1;
    }
  }
};

const SERVICE = 's:';
const TELEMETRY = 't:';

const weaveServices = (
  state: OwnershipState,
  ctx: WriteContext,
  counts: WeaveCounts,
  observed: ReadonlySet<string>,
  options: WeaveOptions
) => {
  const names = allServiceNames(state).filter((name) => isLiveService(partsOf(state, name)));
  const namesOf = (name: string) => serviceNames(state, name);
  const recorded = new Set(
    allServiceNames(state).flatMap((name) => namesOf(name).map((n) => n.toLowerCase()))
  );
  const telemetry = [...observed].filter((name) => !recorded.has(name));
  const { exact, likely, truncated } = findMatches(
    [
      ...names.map((name) => serviceEntity(state, name, `${SERVICE}${name}`)),
      ...telemetry.map((name) => telemetryEntity(name, `${TELEMETRY}${name}`)),
    ],
    {
      ...options,
      kind: 'service',
      canPair: (a, b) => a.startsWith(SERVICE) || b.startsWith(SERVICE),
    }
  );
  counts.truncated ||= truncated;

  const rankOf = (name: string) => {
    const parts = partsOf(state, name);
    const known = namesOf(name).some((n) => observed.has(n.toLowerCase()));
    return [
      isAcceptedService(parts) ? 2 : known ? 1 : 0,
      evidenceCount(parts.all),
      parts.entries.length,
      // Then the name as telemetry would write it ("checkout-api" over "checkout api (prod)").
      normalizeEntityName(name).key === name ? 1 : 0,
    ];
  };
  const mergedInto = new Map<string, string>();
  for (const cluster of clustersOf(exact)) {
    const services = cluster
      .filter((id) => id.startsWith(SERVICE))
      .map((id) => id.slice(SERVICE.length))
      .sort((x, y) => compareRanks(rankOf(x), rankOf(y)) || x.localeCompare(y));
    const [kept, ...others] = services;
    if (!kept) {
      continue;
    }
    for (const other of others) {
      const reason = reasonFor(exact, `${SERVICE}${kept}`, `${SERVICE}${other}`);
      if (isAcceptedService(partsOf(state, other))) {
        if (
          addSameAs(
            carrierOf(state, kept)!,
            ctx,
            {
              id: other,
              name: other,
              kind: 'service',
              sources: recordSystems(partsOf(state, other).all),
              reason,
              score: 1,
            },
            carrierOf(state, other),
            kept
          )
        ) {
          counts.same_as_suggested += 1;
        }
        continue;
      }
      mergeServiceInto(state, ctx, kept, other, reason, counts);
      mergedInto.set(other, kept);
    }
    for (const id of cluster.filter((entry) => entry.startsWith(TELEMETRY))) {
      const name = id.slice(TELEMETRY.length);
      linkTelemetry(state, ctx, kept, name, reasonFor(exact, `${SERVICE}${kept}`, id), counts);
    }
  }

  const resolve = (id: string) =>
    id.startsWith(SERVICE)
      ? `${SERVICE}${mergedInto.get(id.slice(SERVICE.length)) ?? id.slice(SERVICE.length)}`
      : id;
  for (const pair of likely) {
    const [x, y] = [resolve(pair.a), resolve(pair.b)];
    if (x === y) {
      continue;
    }
    const [serviceId, otherId] =
      !x.startsWith(SERVICE) ||
      (y.startsWith(SERVICE) && compareRanks(rankOf(x.slice(2)), rankOf(y.slice(2))) > 0)
        ? [y, x]
        : [x, y];
    const holderName = serviceId.slice(SERVICE.length);
    const holder = carrierOf(state, holderName);
    if (!holder) {
      continue;
    }
    const isTelemetry = otherId.startsWith(TELEMETRY);
    const otherName = otherId.slice(isTelemetry ? TELEMETRY.length : SERVICE.length);
    if (!isTelemetry && !carrierOf(state, otherName)) {
      continue;
    }
    if (
      addSameAs(
        holder,
        ctx,
        {
          id: otherName,
          name: otherName,
          kind: isTelemetry ? 'telemetry' : 'service',
          sources: isTelemetry
            ? [SEEN_IN_ELASTICSEARCH]
            : recordSystems(partsOf(state, otherName).all),
          reason: pair.reason,
          score: pair.score,
        },
        isTelemetry ? undefined : carrierOf(state, otherName),
        holderName
      )
    ) {
      counts.same_as_suggested += 1;
    }
  }
};

/** Drops "Same as?" suggestions whose other record is gone or already linked. */
const pruneSameAs = (state: OwnershipState) => {
  const teams = new Set(state.teams.map(({ slug }) => slug));
  const services = new Set(allServiceNames(state));
  const prune = (owner: Owner, self: string, telemetry: readonly string[]) => {
    const list = owner.same_as_suggestions;
    if (!list) {
      return;
    }
    const next = list.filter((s) =>
      s.id === self
        ? false
        : s.kind === 'team'
          ? teams.has(s.id)
          : s.kind === 'service'
            ? services.has(s.id)
            : !telemetry.includes(s.id) && !services.has(s.id)
    );
    if (next.length !== list.length) {
      if (next.length > 0) {
        owner.same_as_suggestions = next;
      } else {
        delete owner.same_as_suggestions;
      }
    }
  };
  for (const team of state.teams) {
    prune(team, team.slug, []);
  }
  for (const name of services) {
    const parts = partsOf(state, name);
    const telemetry = parts.all.flatMap((s) => splitServices(s.telemetry_names));
    parts.all.forEach((owned) => prune(owned, name, telemetry));
  }
};

/**
 * "Same as?" suggestions stored by an earlier, looser weave that the rules no longer allow go, so
 * a stricter rule cleans up what is already there. What a person decided is never touched: an
 * accepted "Same as?" is already one record, and a dismissed pair stays in `dismissed_same_as`.
 * Running it again drops nothing more.
 */
const dropStaleSameAs = (state: OwnershipState, counts: WeaveCounts) => {
  const keep = (owner: Owner, passes: (s: SameAsSuggestion) => boolean) => {
    const list = owner.same_as_suggestions;
    if (!list) {
      return;
    }
    const next = list.filter(passes);
    if (next.length !== list.length) {
      counts.same_as_dropped = (counts.same_as_dropped ?? 0) + list.length - next.length;
      if (next.length > 0) {
        owner.same_as_suggestions = next;
      } else {
        delete owner.same_as_suggestions;
      }
    }
  };
  for (const team of state.teams) {
    keep(team, (s) => {
      const other = s.kind === 'team' ? state.teams.find(({ slug }) => slug === s.id) : undefined;
      // Missing records are pruneSameAs's to drop.
      return !other || Boolean(matchPair(teamEntity(team), teamEntity(other), 'team'));
    });
  }
  for (const name of allServiceNames(state)) {
    const self = serviceEntity(state, name);
    for (const owned of partsOf(state, name).all) {
      keep(owned, (s) => {
        if (s.kind === 'telemetry') {
          return Boolean(matchPair(self, telemetryEntity(s.id)));
        }
        if (s.kind !== 'service' || partsOf(state, s.id).all.length === 0) {
          return true;
        }
        return Boolean(matchPair(self, serviceEntity(state, s.id)));
      });
    }
  }
};

/** Teams and services found in more than one system (Elasticsearch data counts as one). */
export const countMultiSource = (
  state: OwnershipState,
  observed: ReadonlySet<string> = new Set()
): number => {
  const teams = state.teams.filter(
    (team) => team.status !== 'dismissed' && recordSystems([team]).length > 1
  ).length;
  const services = allServiceNames(state).filter((name) => {
    const parts = partsOf(state, name);
    if (!isLiveService(parts)) {
      return false;
    }
    const systems = new Set(recordSystems(parts.all));
    const telemetry = [name, ...parts.all.flatMap((s) => splitServices(s.telemetry_names))];
    if (telemetry.some((n) => observed.has(n))) {
      systems.add(SEEN_IN_ELASTICSEARCH);
    }
    return systems.size > 1;
  }).length;
  return teams + services;
};

/** The weave over one space's records. Mutates `state`; see the file comment. */
export const weaveState = (
  state: OwnershipState,
  ctx: WriteContext,
  options: WeaveOptions = {}
): WeaveCounts => {
  const counts = { ...EMPTY_WEAVE_COUNTS };
  const observed = new Set(
    (options.observedNames ?? []).map((name) => name.trim().toLowerCase()).filter(Boolean)
  );
  weaveTeams(state, ctx, counts, options);
  weaveServices(state, ctx, counts, observed, options);
  pruneSameAs(state);
  dropStaleSameAs(state, counts);
  counts.multi_source = countMultiSource(state, observed);
  return counts;
};

// ---------------------------------------------------------------------------------------------
// A person's answer to a "Same as?"
// ---------------------------------------------------------------------------------------------

export type SameAsKind = 'teams' | 'services';

export interface SameAsResult {
  /** The record that was kept, and the one linked into it (or the telemetry name added). */
  kept: string;
  kept_name: string;
  linked: string;
  linked_name: string;
}

const removeSameAs = (owner: Owner | undefined, id: string) => {
  if (!owner?.same_as_suggestions?.some((s) => s.id === id)) {
    return;
  }
  const next = owner.same_as_suggestions.filter((s) => s.id !== id);
  if (next.length > 0) {
    owner.same_as_suggestions = next;
  } else {
    delete owner.same_as_suggestions;
  }
};

/**
 * Accepts that `otherId` is the same as `id`: the two become one, as a person's decision (who and
 * when are kept on the record). The accepted record is kept; with both or neither accepted, the
 * one asked about (`id`) is kept. A name only seen in the data becomes a telemetry name.
 */
export const acceptSameAsState = (
  state: OwnershipState,
  ctx: WriteContext,
  kind: SameAsKind,
  id: string,
  otherId: string
): SameAsResult => {
  const linker: Linker = { by: ctx.by, via: ctx.via };
  const counts = { ...EMPTY_WEAVE_COUNTS };
  if (kind === 'teams') {
    const team = findTeam(state, id);
    const other = state.teams.find((t) => t.slug === otherId);
    if (!other) {
      throw new OwnershipNotFoundError(`No team "${otherId}".`);
    }
    const reason =
      team.same_as_suggestions?.find((s) => s.id === otherId)?.reason ??
      other.same_as_suggestions?.find((s) => s.id === id)?.reason ??
      'A person said they are the same';
    const [kept, linked] =
      isAccepted(other.status) && !isAccepted(team.status) ? [other, team] : [team, other];
    removeSameAs(team, otherId);
    removeSameAs(other, id);
    mergeTeamInto(state, ctx, kept.slug, linked.slug, reason, counts, linker);
    return { kept: kept.slug, kept_name: kept.name, linked: linked.slug, linked_name: linked.name };
  }
  const [name] = splitServices(id);
  const [otherName] = splitServices(otherId);
  const carrier = name ? carrierOf(state, name) : undefined;
  if (!carrier || !otherName) {
    throw new OwnershipNotFoundError(`No service "${id}".`);
  }
  const suggestion = carrier.same_as_suggestions?.find((s) => s.id === otherName);
  if (suggestion?.kind === 'telemetry' || (!suggestion && !carrierOf(state, otherName))) {
    if (!suggestion) {
      throw new OwnershipNotFoundError(`No service "${otherId}".`);
    }
    removeSameAs(carrier, otherName);
    linkTelemetry(state, ctx, name, otherName, suggestion.reason, counts, linker);
    return { kept: name, kept_name: name, linked: otherName, linked_name: otherName };
  }
  const otherCarrier = carrierOf(state, otherName)!;
  const reason =
    suggestion?.reason ??
    otherCarrier.same_as_suggestions?.find((s) => s.id === name)?.reason ??
    'A person said they are the same';
  const [kept, linked] =
    isAcceptedService(partsOf(state, otherName)) && !isAcceptedService(partsOf(state, name))
      ? [otherName, name]
      : [name, otherName];
  partsOf(state, name).all.forEach((owned) => removeSameAs(owned, otherName));
  partsOf(state, otherName).all.forEach((owned) => removeSameAs(owned, name));
  mergeServiceInto(state, ctx, kept, linked, reason, counts, linker);
  return { kept, kept_name: kept, linked, linked_name: linked };
};

/** "Not the same": the suggestion goes and the pair is never suggested again. */
export const dismissSameAsState = (
  state: OwnershipState,
  ctx: WriteContext,
  kind: SameAsKind,
  id: string,
  otherId: string
): void => {
  const remember = (owner: Owner, other: string) => {
    if (!owner.dismissed_same_as?.includes(other)) {
      owner.dismissed_same_as = [...(owner.dismissed_same_as ?? []), other];
    }
  };
  if (kind === 'teams') {
    const team = findTeam(state, id);
    const other = state.teams.find((t) => t.slug === otherId);
    removeSameAs(team, otherId);
    removeSameAs(other, id);
    remember(team, otherId);
    record(team, ctx, `not the same as ${other?.name ?? otherId}`);
    return;
  }
  const [name] = splitServices(id);
  const [otherName] = splitServices(otherId);
  const carrier = name ? carrierOf(state, name) : undefined;
  if (!carrier || !otherName) {
    throw new OwnershipNotFoundError(`No service "${id}".`);
  }
  partsOf(state, name).all.forEach((owned) => removeSameAs(owned, otherName));
  partsOf(state, otherName).all.forEach((owned) => removeSameAs(owned, name));
  remember(carrier, otherName);
};

// ---------------------------------------------------------------------------------------------
// Running it after a scan, without ever failing the scan
// ---------------------------------------------------------------------------------------------

/** The longest a weave may take before the scan stops waiting for it. */
export const WEAVE_TIMEOUT_MS = 60 * 1000;

export interface WeaveClient {
  weave(
    request: KibanaRequest,
    options?: WeaveOptions & { learnedIn?: LearnedIn }
  ): Promise<WeaveCounts>;
}

const within = <T>(promise: Promise<T>, ms: number, what: string): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${what} took longer than ${ms} ms`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
};

/**
 * Weaves a space's records, bounded in time. Errors are logged and swallowed: undefined means it
 * did not run. The names seen in the data are optional: without them only the records are woven.
 */
export const runWeave = async ({
  ownership,
  request,
  learnedIn,
  getObservedNames,
  logger,
  timeoutMs = WEAVE_TIMEOUT_MS,
}: {
  ownership: Partial<WeaveClient>;
  request: KibanaRequest;
  learnedIn?: LearnedIn;
  getObservedNames?: () => Promise<string[]>;
  logger?: Pick<Logger, 'warn' | 'debug'>;
  timeoutMs?: number;
}): Promise<WeaveCounts | undefined> => {
  try {
    if (!ownership.weave) {
      throw new Error('this ownership client cannot weave');
    }
    let observedNames: string[] | undefined;
    if (getObservedNames) {
      try {
        observedNames = await within(getObservedNames(), timeoutMs, 'Reading service.name');
      } catch (error) {
        logger?.debug(`Weave goes on without the data's names: ${(error as Error).message}`);
      }
    }
    return await within(
      ownership.weave(request, { learnedIn, ...(observedNames ? { observedNames } : {}) }),
      timeoutMs,
      'Linking records'
    );
  } catch (error) {
    logger?.warn(`Could not link records found by several sources: ${(error as Error).message}`);
    return undefined;
  }
};
