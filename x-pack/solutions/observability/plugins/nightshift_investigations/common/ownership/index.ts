/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { LearnedIn, LearnedInChange } from '../learned_in';

/**
 * Who owns what, as structured records: the source of truth routing reads and the wiki shows.
 * Nightshift suggests teams and owners (from PagerDuty, GitHub, labels); people confirm them.
 */

export const OWNERSHIP_STATUSES = ['suggested', 'accepted', 'dismissed'] as const;
/**
 * `confirmed` is what records and the older routes called `accepted`. The server reads it as
 * accepted and no longer writes it; it stays in the type so older callers still compile.
 */
export type OwnershipStatus = (typeof OWNERSHIP_STATUSES)[number] | 'confirmed';

/** Accepted, including the older name for it. */
export const isAccepted = (status: OwnershipStatus | undefined): boolean =>
  status === 'accepted' || status === 'confirmed';

export const MAX_TEAMS = 500;
export const MAX_SERVICES_PER_TEAM = 500;
export const MAX_ALIASES = 20;
export const MAX_HISTORY = 50;
export const MAX_NAME_LENGTH = 200;

/** The contact fields of a team that sources can report. */
export const TEAM_FIELDS = ['slack_channel', 'email', 'pagerduty', 'fallback_team'] as const;
export type TeamField = (typeof TEAM_FIELDS)[number];
/** The fields of a service that sources can report. `owner` is the team that owns it. */
export const SERVICE_FIELDS = ['owner', 'kind', 'telemetry_names'] as const;
export type ServiceField = (typeof SERVICE_FIELDS)[number];

export const SERVICE_KINDS = ['service', 'job', 'database', 'queue', 'other'] as const;
export type ServiceKind = (typeof SERVICE_KINDS)[number];

/** Who set a value, and how. A person's name or an API key's name, never a secret. */
export interface LastSet {
  by: string;
  via: 'ui' | 'api';
  /** The label the caller sent, e.g. `gitops:platform-repo@a1b2c3`. */
  source?: string;
  at: string;
}

/** When and how a record was created or accepted. Set by every write; old records have none. */
export interface RecordMark {
  by: string;
  via: 'ui' | 'api';
  /** For a creation: the import or label that found it, e.g. `PagerDuty`. */
  source?: string;
  at: string;
}

/** The longest `summary` an observation keeps. */
export const MAX_SUMMARY_LENGTH = 120;

/** A source reporting a value: PagerDuty, Rootly, an investigation, an agent or a person. */
export interface Observation {
  value: string;
  /** Who reported it (an agent's name, an import): never the system the evidence came from. */
  source: string;
  seen_at: string;
  evidence?: string;
  /** The system the evidence was read in: `github`, `elasticsearch`, `rootly`... (see EVIDENCE_SOURCES). */
  evidence_source?: string;
  /** The sandbox connector that produced this observation (Actions id). */
  connector_id?: string;
  /** Display name of that connector at stamp time. */
  connector_name?: string;
  /** A short line (under 120 characters) saying what was seen. */
  summary?: string;
  /** A link to the evidence in its system (a file in GitHub, a service in PagerDuty). */
  url?: string;
  /** The Nightshift work that saw it (investigation, scan or chat); none for a person or script. */
  learned_in?: LearnedIn;
}

/** "Keep current": hides one source's disagreement until `until`, unless it changes its value. */
export interface KeepCurrent {
  source: string;
  value: string;
  until: string;
}

/** What is known about one field apart from its value. */
export interface FieldMeta {
  /** The latest thing a source reported for the field. */
  observation?: Observation;
  /**
   * The latest observation from each source (by reporter and system), so a later source does not
   * wipe an earlier one's evidence and link. Capped; `observation` is still the newest of all.
   */
  by_source?: Observation[];
  keep_current?: KeepCurrent[];
  last_set?: LastSet;
}

/** A value a source reported that differs from the accepted one, waiting for a person. */
export interface FieldSuggestion {
  id: string;
  field: string;
  value: string;
  source: string;
  evidence?: string;
  /** The system the evidence was read in, as on an Observation. */
  evidence_source?: string;
  /** The sandbox connector that produced this suggestion, as on an Observation. */
  connector_id?: string;
  connector_name?: string;
  summary?: string;
  /** A link to the evidence in its system, as on an Observation. */
  url?: string;
  seen_at: string;
  /** The Nightshift work that suggested it, as on an Observation. */
  learned_in?: LearnedIn;
}

/**
 * Learned in, on a team or service record: the latest Nightshift work that created or changed it,
 * and every run that did, each marked created or updated (newest last, capped). A record a person
 * added has neither: the UI shows "Added in Nightshift".
 */
export interface LearnedInFields {
  learned_in?: LearnedIn;
  learned_in_changes?: LearnedInChange[];
}

/** Another record that may be the same team or service, found by names that nearly match. */
export interface SameAsSuggestion {
  /** The other record's id: a team's slug, a service's name, or a name seen in `service.name`. */
  id: string;
  name: string;
  /** `telemetry`: a name only seen in the data; accepting adds it as a telemetry name. */
  kind: 'team' | 'service' | 'telemetry';
  /** The systems the other record was found in (`github`, `pagerduty`...). */
  sources: string[];
  /** In plain words, e.g. "Names match after ignoring prod and dash differences". */
  reason: string;
  /** 0 to 1: how close the names are. */
  score: number;
  suggested_at: string;
  learned_in?: LearnedIn;
}

/**
 * What another record said before it was linked into this one (by Nightshift or a person), kept
 * with its own source and Learned in, plus the link itself (`field: 'same_as'`).
 */
export interface LinkedObservation extends Observation {
  field: string;
  /** The name of the record it came from. */
  from?: string;
  /** A person who linked it (accepting a "Same as?"), and how. */
  by?: string;
  via?: 'ui' | 'api';
}

/** The most linked observations a record keeps; the oldest are dropped first. */
export const MAX_LINKED_OBSERVATIONS = 100;
/** The evidence source of what Nightshift itself did, such as linking two records. */
export const NIGHTSHIFT_EVIDENCE_SOURCE = 'nightshift';

/** What weaving adds to a team or service. */
export interface WeaveFields {
  /** Other records that may be this one, waiting for a person. */
  same_as_suggestions?: SameAsSuggestion[];
  /** Ids a person said are not this one: never suggested again. */
  dismissed_same_as?: string[];
  linked_observations?: LinkedObservation[];
}

/** What a weave did. */
export interface WeaveCounts {
  /** Records linked into another (or names seen in the data linked to a service). */
  linked: number;
  /** New "Same as?" suggestions. */
  same_as_suggested: number;
  /** Owners and contacts suggested from a linked record. */
  owners_filled: number;
  /** Teams and services found in more than one source. */
  multi_source: number;
  /** More matches than a run suggests: the closest were kept. */
  truncated: boolean;
  /** "Same as?" suggestions from earlier runs that the current rules no longer allow. */
  same_as_dropped?: number;
}

/**
 * Where a service runs, as the data scan read it from its telemetry (`k8s.cluster.name`,
 * `kubernetes.namespace`, `cloud.region`...). Facts from the data, not values a person sets.
 */
export interface ServiceLocation {
  cluster?: string;
  namespace?: string;
  region?: string;
  provider?: string;
  /** Distinct `host.name` values seen there. */
  host_count?: number;
}

/** The most locations a service keeps, the busiest first. */
export const MAX_SERVICE_LOCATIONS = 10;

export interface OwnedService extends LearnedInFields, WeaveFields {
  /** Lower-case, one name (see splitServices). */
  name: string;
  /** Ownership by this team: suggested, accepted, or dismissed ("not ours"). */
  status: OwnershipStatus;
  /** Where the ownership came from, e.g. "PagerDuty" or "person". */
  source?: string;
  kind?: ServiceKind;
  /** The `service.name` values telemetry uses for it. */
  telemetry_names?: string[];
  /** What other sources call it, e.g. "GitHub: checkout-api" (added when records are linked). */
  aliases?: string[];
  meta?: Record<string, FieldMeta>;
  suggestions?: FieldSuggestion[];
  created?: RecordMark;
  accepted?: RecordMark;
  /** When a source last reported it. */
  last_seen_at?: string;
  /** A source that saw this record again after it was dismissed. */
  previously_dismissed?: boolean;
  dismissed_sources?: string[];
  /** Where it runs, from the data scan (at most MAX_SERVICE_LOCATIONS). Older records have none. */
  locations?: ServiceLocation[];
}

/** One line of a team's activity log. */
export interface OwnershipChange {
  at: string;
  by: string;
  /** In words, e.g. "confirmed autoops". */
  change: string;
}

/**
 * Where to send an investigation that belongs to a team. Nothing here is used to deliver yet: a
 * workflow subscribed to the investigation events reads it from the event.
 */
export interface TeamDestinations {
  /** A Slack channel name or id, e.g. `#payments-oncall`. */
  slack_channel?: string;
  /** The PagerDuty Events API routing key (or its reference), for Event Orchestration. */
  pagerduty_routing_key?: string;
}

/** What the wiki stores on a team or service: the page its finder wrote. */
export interface About {
  description?: string;
  content: string;
  updated_at?: string;
  learned_in?: LearnedIn;
  status?: 'established' | 'tentative' | 'archived';
}

export interface Team extends WikiLinks, LearnedInFields, WeaveFields {
  /** Stable id, also the team tag value (`team:<slug>`). */
  slug: string;
  name: string;
  status: OwnershipStatus;
  source?: string;
  /** What other tools call the team, e.g. "PagerDuty: Opex Team" or "GitHub: opex". */
  aliases: string[];
  /** Where the team is reached, e.g. a PagerDuty escalation policy or a Slack channel. */
  reached_via?: string;
  destinations?: TeamDestinations;
  slack_channel?: string;
  email?: string;
  pagerduty?: string;
  fallback_team?: string;
  services: OwnedService[];
  history: OwnershipChange[];
  /** Per field: observations, "keep current" answers and who last set it. */
  meta?: Record<string, FieldMeta>;
  suggestions?: FieldSuggestion[];
  created?: RecordMark;
  accepted?: RecordMark;
  last_seen_at?: string;
  previously_dismissed?: boolean;
  dismissed_sources?: string[];
  /** Present on a single team: the wiki page about it. */
  about?: About;
}

/** What the older routes (`/internal/nightshift/ownership/*`) say about a status. */
export type LegacyOwnershipStatus = 'suggested' | 'confirmed';

export interface LegacyOwnedService extends Omit<OwnedService, 'status'> {
  status: LegacyOwnershipStatus;
}

/**
 * A team as the older routes return it: `confirmed` where the record says accepted, and no
 * dismissed teams or services. The pages that predate Teams and Services read this shape.
 */
export interface LegacyTeam extends Omit<Team, 'status' | 'services'> {
  status: LegacyOwnershipStatus;
  services: LegacyOwnedService[];
}

/** Who owns a service, with the statuses as stored. */
export interface ServiceOwners {
  service: string;
  owners: Array<{ team: string; name: string; status: OwnershipStatus; source?: string }>;
}

/** What a purge of teams and services removes (or would remove) in one space. */
export interface OwnershipPurgeCounts {
  teams: number;
  services: number;
}

/** Typed into the confirmation field before the purge runs. */
export const OWNERSHIP_PURGE_CONFIRMATION = 'PURGE';

export interface ListTeamsResponse {
  teams: LegacyTeam[];
}

export interface ServiceOwnerResponse {
  service: string;
  owners: Array<{ team: string; name: string; status: LegacyOwnershipStatus; source?: string }>;
}

/** Wiki entries linked to a team or service, from the wiki's own name matching. */
export interface WikiLinks {
  /** Id of the record's own wiki page, whether or not the page exists yet (the About section). */
  wiki_page_id?: string;
  /** Entries linked to it, not counting its own team or service page. */
  wiki_count?: number;
  /** The same by entry type (runbook, postmortem, ...). */
  wiki_by_type?: Record<string, number>;
  /** Evidence links stored on those entries (a few, the first found). */
  wiki_evidence?: Array<{
    page_id: string;
    page_title: string;
    source: string;
    label?: string;
    url?: string;
  }>;
}

/** Where a name was seen in the data: per signal (traces, logs, metrics), by dataset. */
export interface SeenSignal {
  /** `data_stream.type`: traces, logs or metrics (`unknown` for data outside data streams). */
  type: string;
  last_seen: string;
  /** `data_stream.dataset`, or the index when there is none; most recent first. */
  datasets: Array<{ dataset: string; last_seen: string }>;
}

export interface SeenInData {
  last_seen: string;
  signals?: SeenSignal[];
}

/** One place a service was seen: the data itself (`elasticsearch`) or a connected source. */
export interface SeenInSource {
  source: string;
  /** "Traces, logs": what was seen there. */
  detail?: string;
  last_seen?: string;
}

/**
 * The systems an agent can say it read something in, with the words that also mean them. An id
 * outside this list is dropped, and the page works the source out from the link and the text.
 */
export const EVIDENCE_SOURCES: Record<string, readonly string[]> = {
  github: ['github', 'githubmcp'],
  gitlab: ['gitlab'],
  elasticsearch: ['elasticsearch', 'elastic', 'es', 'esql', 'kibana', 'telemetry'],
  rootly: ['rootly'],
  pagerduty: ['pagerduty', 'pagerdutymcp'],
  slack: ['slack'],
  jira: ['jira', 'atlassian'],
  confluence: ['confluence'],
  opsgenie: ['opsgenie'],
  datadog: ['datadog'],
  grafana: ['grafana'],
  servicenow: ['servicenow'],
  backstage: ['backstage'],
  notion: ['notion'],
  googledrive: ['googledrive', 'drive'],
};

/** "PagerDuty", ".pagerduty_mcp" or "pager-duty" to `pagerduty`; undefined when it is not known. */
export const normalizeEvidenceSource = (raw: string | undefined): string | undefined => {
  const key = raw?.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!key) {
    return undefined;
  }
  return Object.entries(EVIDENCE_SOURCES).find(
    ([id, words]) => id === key || words.includes(key)
  )?.[0];
};

/** Web hosts of the systems an agent reads, to name the system from a link when none was named. */
const HOST_SYSTEMS: ReadonlyArray<[string, string]> = [
  ['github.com', 'github'],
  ['githubusercontent.com', 'github'],
  ['gitlab.com', 'gitlab'],
  ['pagerduty.com', 'pagerduty'],
  ['rootly.com', 'rootly'],
  ['slack.com', 'slack'],
  ['opsgenie.com', 'opsgenie'],
  ['datadoghq.com', 'datadog'],
  ['notion.so', 'notion'],
];

/** The system a web link is on (`https://github.com/...` is `github`); none for any other scheme or host. */
export const inferEvidenceSourceFromUrl = (url: string | undefined): string | undefined => {
  let host: string;
  try {
    const parsed = new URL(url ?? '');
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return undefined;
    }
    host = parsed.hostname.toLowerCase();
  } catch (error) {
    return undefined;
  }
  return HOST_SYSTEMS.find(([domain]) => host === domain || host.endsWith(`.${domain}`))?.[1];
};

/** Words in evidence text that name a system; the one named first wins. */
const TEXT_SYSTEM_HINTS: ReadonlyArray<[RegExp, string]> = [
  [/elasticsearch|service\.name|es\|ql|\bobservability data\b/i, 'elasticsearch'],
  [/pager\s?duty/i, 'pagerduty'],
  [/github/i, 'github'],
  [/rootly/i, 'rootly'],
  [/slack/i, 'slack'],
  [/gitlab/i, 'gitlab'],
  [/datadog/i, 'datadog'],
  [/opsgenie/i, 'opsgenie'],
  [/confluence/i, 'confluence'],
  [/\bjira\b/i, 'jira'],
];

/**
 * The system named in free-text evidence when no URL or explicit `evidence_source` was given.
 * First mention wins.
 */
export const inferEvidenceSourceFromText = (text: string | undefined): string | undefined => {
  if (!text?.trim()) {
    return undefined;
  }
  const hits = TEXT_SYSTEM_HINTS.flatMap(([pattern, id]) => {
    const at = text.search(pattern);
    return at >= 0 ? [{ at, id }] : [];
  });
  return hits.sort((a, b) => a.at - b.at)[0]?.id;
};

const OWNER_FILE =
  /\b(catalog-info\.ya?ml|OWNERS\.ya?ml|CODEOWNERS(?:\.md)?)\b[^\n]*?\b([A-Za-z0-9][\w.-]*\/[A-Za-z0-9][\w.-]*)\b/;

/**
 * The GitHub URL of an owner file the text names with its repository ("catalog-info.yaml in
 * elastic/agentless-controller"), for evidence that gave no link. Undefined when it names no file.
 */
export const ownerFileUrl = (text: string | undefined): string | undefined => {
  const match = text ? OWNER_FILE.exec(text) : null;
  return match ? `https://github.com/${match[2]}/blob/HEAD/${match[1]}` : undefined;
};

/** The source id for names seen in `service.name` in Elasticsearch data. */
export const SEEN_IN_ELASTICSEARCH = 'elasticsearch';

/** A service as the services routes return it: the record plus its owner. */
export interface ServiceRecord extends OwnedService, WikiLinks {
  /** Present on a single service: the wiki page about it. */
  about?: About;
  id: string;
  owner?: { team: string; name: string; status: OwnershipStatus };
  /** Other teams suggested as owner (or dismissed). */
  other_owners?: Array<{ team: string; name: string; status: OwnershipStatus; source?: string }>;
  /** Its name appears in `service.name` in the data (last 7 days). Read from the data, never stored. */
  seen_in_data?: SeenInData;
  /** Where it was seen, Elasticsearch data first; connected sources are added by the list. */
  seen_in?: SeenInSource[];
  /** A name seen in the data that has no record yet, so there is nothing to accept or dismiss. */
  no_record?: boolean;
}

export {
  ENVIRONMENT_MARKERS,
  GENERIC_NAMES,
  NOISE_WORDS,
  MIN_MATCH_TOKEN_LENGTH,
  aliasName,
  exactMatchReason,
  isGenericName,
  isSignificantToken,
  normalizeEntityName,
  type NormalizedEntityName,
} from './entity_name';

export const teamSlug = (name: string): string =>
  name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);

/**
 * Service names as recorded: each entry may hold several names joined by commas (agents and
 * imports write "payment, email"), so split on commas, trim, lower-case, drop empties and
 * duplicates. Order is kept.
 */
export const splitServices = (
  names: string | readonly (string | undefined | null)[] | undefined
) => [
  ...new Set(
    (typeof names === 'string' ? [names] : [...(names ?? [])])
      .flatMap((entry) => (typeof entry === 'string' ? entry.split(',') : []))
      .map((name) => name.trim().toLowerCase())
      .filter(Boolean)
  ),
];
