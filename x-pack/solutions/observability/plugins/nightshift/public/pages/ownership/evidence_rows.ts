/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { normalizeEvidenceSource } from '@kbn/nightshift-investigations-plugin/common';
import type {
  FieldMeta,
  LearnedIn,
  Observation,
  LinkedObservation,
  RecordMark,
  FieldSuggestion,
  SeenInData,
  WikiLinks,
} from '@kbn/nightshift-investigations-plugin/common';
import { i18n } from '@kbn/i18n';
import { AGENT_ID, NIGHTSHIFT_AGENT_LABEL, resolveObservationSource } from './observation_source';
import { FIELD_LABELS } from './to_confirm';
import { recordLine, type MarkedRecord } from './record_line';
import {
  apmPath,
  canLinkToApm,
  discoverPath,
  relativeTime,
  signalLabel,
  sortSignals,
} from './seen_in_data';

/** Everything that backs a team or service record, as rows for its Evidence section. */

export interface EvidenceLink {
  label: string;
  /** A full address (an import's or a wiki entry's evidence link). */
  url?: string;
  /** Or a place inside Kibana: `app` plus `path`. */
  app?: 'discover' | 'apm' | 'nightshift';
  path?: string;
}

/**
 * How the evidence was found: an investigation, a scan, a chat, an import, a person in the UI, or
 * telemetry. Never a connector — that is `source`.
 */
export type EvidenceMethodKind =
  | 'investigation'
  | 'scan'
  | 'chat'
  | 'import'
  | 'ui'
  | 'api'
  | 'telemetry';

export interface EvidenceMethod {
  kind: EvidenceMethodKind;
  /** A specific run's title when known (the investigation or scan name). */
  label?: string;
  id?: string;
}

export interface EvidenceRow {
  key: string;
  /** The connector or system it was read in (GitHub, Rootly...), never "investigation". */
  source?: string;
  /** Who reported it when that is an agent: shown as secondary text, never as the source. */
  reportedBy?: string;
  /** How it was found: investigation, scan, import, UI... Separate from which connector. */
  method?: EvidenceMethod;
  text: string;
  /** ISO time it was seen or set, when known. */
  at?: string;
  links: EvidenceLink[];
  /** The short line for the table's What column, with no time in it. Defaults to `text`. */
  title?: string;
  /** What was read, shown folded under "Details", when the row has no `observed` of its own. */
  detail?: string;
  /** For a mark: the person who did it, for the Source column. */
  actor?: string;
  /** For a reported or suggested value: what the source said, kept apart from the long text. */
  observed?: {
    field: string;
    value: string;
    /** The system the reporter says it read it in. */
    evidenceSource?: string;
    /** Sandbox connector that produced this observation. */
    connectorId?: string;
    connectorName?: string;
    /** The reporter's own one-line summary. */
    summary?: string;
    /** The evidence text, shown folded. */
    evidence?: string;
    /** The link to the evidence in its system. */
    url?: string;
  };
}

const URL_IN_TEXT = /https?:\/\/[^\s)]+/;

/** An `owner/repo` the text mentions, with nothing before it that makes it part of a longer path. */
const GITHUB_REPO =
  /(?:^|[\s("'])([A-Za-z0-9][\w.-]*\/[A-Za-z0-9][\w.-]*)(?=$|[\s)"',;:]|\.(?:\s|$))/;

/**
 * The link to the evidence, in this order: the stored `url`, the first address in the evidence
 * text, and for GitHub evidence an `owner/repo` the text names (as the repository's page).
 */
const linkFromText = (
  text: string | undefined,
  stored?: string,
  system?: string
): EvidenceLink[] => {
  const repo = system === 'github' ? text?.match(GITHUB_REPO)?.[1] : undefined;
  const url =
    stored ?? text?.match(URL_IN_TEXT)?.[0] ?? (repo ? `https://github.com/${repo}` : undefined);
  return url
    ? [{ label: i18n.translate('xpack.nightshift.evidence.open', { defaultMessage: 'Open' }), url }]
    : [];
};

const labelOf = (field: string) => FIELD_LABELS[field] ?? field;

/** "PagerDuty: CP Hosted Infra" is the name the team has in PagerDuty; a bare alias has no source. */
export const parseAlias = (alias: string): { source?: string; name: string } => {
  const at = alias.indexOf(':');
  return at > 0
    ? { source: alias.slice(0, at).trim(), name: alias.slice(at + 1).trim() }
    : { name: alias.trim() };
};

/** A person's name for a title, left out when it is not known. */
const knownName = (by: string | undefined) =>
  by && by.trim() && by.trim().toLowerCase() !== 'unknown' ? by.trim() : undefined;

const IMPORTS = ['pagerduty', 'rootly', 'github'];

const foundByTitle = (source: string) =>
  IMPORTS.includes(source.trim().toLowerCase())
    ? i18n.translate('xpack.nightshift.evidence.foundByImport', {
        defaultMessage: 'Found by the {source} import',
        values: { source },
      })
    : i18n.translate('xpack.nightshift.evidence.foundBy', {
        defaultMessage: 'Found by {source}',
        values: { source },
      });

const createdTitle = (mark: RecordMark) =>
  mark.source
    ? foundByTitle(/agent/i.test(mark.source) ? NIGHTSHIFT_AGENT_LABEL : mark.source)
    : mark.via === 'api'
      ? knownName(mark.by)
        ? i18n.translate('xpack.nightshift.evidence.createdApi', {
            defaultMessage: 'Created via API by {by}',
            values: { by: mark.by },
          })
        : i18n.translate('xpack.nightshift.evidence.createdApiAnon', {
            defaultMessage: 'Created via API',
          })
      : knownName(mark.by)
        ? i18n.translate('xpack.nightshift.evidence.createdUi', {
            defaultMessage: 'Created in the UI by {by}',
            values: { by: mark.by },
          })
        : i18n.translate('xpack.nightshift.evidence.createdUiAnon', {
            defaultMessage: 'Created in the UI',
          });

const confirmedTitle = (mark: RecordMark) =>
  mark.via === 'api'
    ? i18n.translate('xpack.nightshift.evidence.confirmedApi', {
        defaultMessage: 'Confirmed by {by} via API',
        values: { by: mark.by },
      })
    : i18n.translate('xpack.nightshift.evidence.confirmedUi', {
        defaultMessage: 'Confirmed by {by} in the UI',
        values: { by: mark.by },
      });

/** On a service, accepting it is confirming its owner: "Owner confirmed by Roshan". */
const ownerConfirmedTitle = (mark: RecordMark) =>
  mark.via === 'api'
    ? i18n.translate('xpack.nightshift.evidence.ownerConfirmedApi', {
        defaultMessage: 'Owner confirmed by {by} via API',
        values: { by: mark.by },
      })
    : i18n.translate('xpack.nightshift.evidence.ownerConfirmedUi', {
        defaultMessage: 'Owner confirmed by {by}',
        values: { by: mark.by },
      });

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** How one observation was learned: the run that saw it (each keeps its own, not the record's). */
const methodOfRun = (learned: LearnedIn | undefined): EvidenceMethod | undefined =>
  learned &&
  (learned.kind === 'scan' || learned.kind === 'chat' || learned.kind === 'investigation')
    ? { kind: learned.kind, label: learned.label, id: learned.id }
    : undefined;

const isInvestigation = (reporter: string) => /investigation/i.test(reporter);

/**
 * Where it was found: one row per system (GitHub, PagerDuty, Elasticsearch...) with the name it
 * has there ("Known as CP Hosted Infra in PagerDuty") and a link to it when a source sent one.
 * `sources` are who reported it, so each is worked out to its system from what it reported (its
 * evidence system, link or text), else from the scan that wrote it. A reporter that is only an
 * agent, with no system to point to, is not a source: it shows once as "Unknown source".
 * Aliases with no source come last.
 */
const sourceRows = (
  sources: readonly string[],
  aliases: readonly string[],
  meta: Record<string, FieldMeta> | undefined,
  suggestions: FieldSuggestion[] | undefined,
  record: MarkedRecord,
  learnedIn: LearnedIn | undefined,
  linked: readonly LinkedObservation[] = []
): EvidenceRow[] => {
  const parsed = aliases.map(parseAlias);
  const named = [
    ...sources.filter((source) => source !== 'person'),
    ...parsed.flatMap(({ source }) => (source ? [source] : [])),
  ];
  const reporters = named.filter(
    (source, index) => named.findIndex((other) => same(other, source)) === index
  );
  // Every source's latest observation of each field, and what merged-in records observed: a later
  // source does not hide an earlier one's link.
  const observations: Observation[] = [
    ...Object.values(meta ?? {}).flatMap(({ observation, by_source: bySource }) => [
      ...(observation ? [observation] : []),
      ...(bySource ?? []),
    ]),
    ...linked.filter(({ field }) => field !== 'same_as'),
  ];
  const scanSystem =
    learnedIn?.kind === 'scan' ? normalizeEvidenceSource(learnedIn.source) : undefined;

  interface Group {
    system: string;
    reporters: string[];
  }
  const groups = new Map<string, Group>();
  const unresolved: string[] = [];
  for (const reporter of reporters) {
    const mine = [
      ...observations.filter((o) => same(o.source, reporter)),
      ...(suggestions ?? []).filter((s) => same(s.source, reporter)),
    ];
    const byEvidence = mine
      .map((o) =>
        resolveObservationSource({
          source: reporter,
          evidence_source: o.evidence_source,
          evidence: o.evidence,
          url: o.url,
        })
      )
      .find(({ origin, id }) => origin !== 'reporter' && id !== AGENT_ID);
    // Investigation / Nightshift are Learned in, never Source — unless their evidence names a
    // connector (PagerDuty URL, evidence_source, …).
    if (isInvestigation(reporter)) {
      if (byEvidence) {
        const group = groups.get(byEvidence.id) ?? { system: byEvidence.id, reporters: [] };
        group.reporters.push(reporter);
        groups.set(byEvidence.id, group);
      }
      continue;
    }
    const own = resolveObservationSource({ source: reporter });
    // An agent is not a system: only what it read (or the scan that wrote it) names one.
    const system = byEvidence?.id ?? (own.id === AGENT_ID ? scanSystem : own.id);
    if (!system || system === 'nightshift') {
      unresolved.push(reporter);
      continue;
    }
    const group = groups.get(system) ?? { system, reporters: [] };
    group.reporters.push(reporter);
    groups.set(system, group);
  }

  /** The observation of this system that says most: one with a link first, then one with text. */
  const bestOf = (group: Group): Observation | FieldSuggestion | undefined => {
    const mine = [
      ...observations.filter((o) => group.reporters.some((r) => same(o.source, r))),
      ...(suggestions ?? []).filter((s) => group.reporters.some((r) => same(s.source, r))),
    ];
    return (
      mine.find(({ url }) => url) ??
      mine.find(({ evidence }) => evidence && URL_IN_TEXT.test(evidence)) ??
      mine.find(({ evidence }) => evidence) ??
      mine[0]
    );
  };
  const evidenceFrom = (group: Group): string | undefined => {
    const best = bestOf(group);
    return best?.url ?? (best?.evidence ? URL_IN_TEXT.exec(best.evidence)?.[0] : undefined);
  };
  // When it was last seen there: its newest observation or suggestion, else when it was found.
  const seenAt = (group: Group) =>
    [
      ...observations
        .filter((o) => group.reporters.some((r) => same(o.source, r)))
        .map((o) => o.seen_at),
      ...(suggestions ?? [])
        .filter((s) => group.reporters.some((r) => same(s.source, r)))
        .map((s) => s.seen_at),
      ...(record.created?.source && group.reporters.some((r) => same(r, record.created!.source!))
        ? [record.created.at]
        : []),
    ]
      .filter(Boolean)
      .sort()
      .pop();
  const label = (system: string) =>
    resolveObservationSource({ source: system, evidence_source: system }).label;
  const fromRun: EvidenceMethod | undefined =
    learnedIn?.kind === 'scan'
      ? { kind: 'scan', label: learnedIn.label, id: learnedIn.id }
      : learnedIn?.kind === 'chat'
        ? { kind: 'chat', label: learnedIn.label, id: learnedIn.id }
        : learnedIn?.kind === 'investigation'
          ? { kind: 'investigation', label: learnedIn.label, id: learnedIn.id }
          : undefined;
  const rows = [...groups.values()].map((group): EvidenceRow => {
    const names = parsed.filter(
      (alias) => alias.source && group.reporters.some((r) => same(alias.source!, r))
    );
    const url = evidenceFrom(group);
    const best = bestOf(group);
    // Its own run first; the record's latest run only stands in when it could have written this
    // row (a scan of another system did not read this one).
    const run =
      methodOfRun(best?.learned_in) ??
      (learnedIn?.kind === 'scan' && scanSystem !== group.system ? undefined : fromRun);
    const system = label(group.system);
    const viaAgent = group.reporters.some((r) => /agent/i.test(r));
    const imported = IMPORTS.includes(group.system.trim().toLowerCase()) && !run;
    return {
      key: `source:${group.system}`,
      source: group.system,
      reportedBy: viaAgent ? NIGHTSHIFT_AGENT_LABEL : undefined,
      // The connector is the source; the scan / investigation / import is how.
      method: run ?? (imported ? { kind: 'import' } : undefined),
      at: seenAt(group),
      ...(best?.evidence ? { detail: best.evidence } : {}),
      text:
        names.length > 0
          ? i18n.translate('xpack.nightshift.evidence.knownAs', {
              defaultMessage: 'Known as {names} in {source}',
              values: { names: names.map(({ name }) => name).join(', '), source: system },
            })
          : i18n.translate('xpack.nightshift.evidence.foundIn', {
              defaultMessage: 'Found in {source}',
              values: { source: system },
            }),
      links: url
        ? [
            {
              label: i18n.translate('xpack.nightshift.evidence.viewIn', {
                defaultMessage: 'View in {source}',
                values: { source: system },
              }),
              url,
            },
          ]
        : [],
    };
  });
  // A reporter with no system is one "Unknown source" row, and only when nothing else says more.
  if (rows.length === 0 && unresolved.length > 0) {
    rows.push({
      key: 'source:unknown',
      source: 'unknown',
      reportedBy: unresolved.some((r) => /agent/i.test(r)) ? NIGHTSHIFT_AGENT_LABEL : undefined,
      method: fromRun,
      text: i18n.translate('xpack.nightshift.evidence.foundUnknown', {
        defaultMessage: 'Found, but the system it was read in was not recorded',
      }),
      at: record.created?.at,
      links: [],
    });
  }
  // An investigation is how it was found, never which connector. Its own row when that is the
  // only signal, or when learned_in names the run.
  if (reporters.some(isInvestigation) || learnedIn?.kind === 'investigation') {
    const run = learnedIn?.kind === 'investigation' ? learnedIn : undefined;
    const named =
      run?.label && run.label.trim().toLowerCase() !== 'investigation'
        ? run.label.trim()
        : undefined;
    rows.push({
      key: 'learned:investigation',
      // Nightshift learned it; the connector (if any) is on the other rows.
      source: 'nightshift',
      method: { kind: 'investigation', label: named ?? run?.label, id: run?.id },
      text: i18n.translate('xpack.nightshift.evidence.foundDuringInvestigation', {
        defaultMessage: 'Found during an investigation',
      }),
      title: i18n.translate('xpack.nightshift.evidence.foundDuringInvestigation', {
        defaultMessage: 'Found during an investigation',
      }),
      at: run?.at,
      links: run
        ? [
            {
              label: i18n.translate('xpack.nightshift.evidence.openInvestigation', {
                defaultMessage: 'Open investigation',
              }),
              app: 'nightshift',
              path: `/investigations?investigationId=${encodeURIComponent(run.id)}&rangeFrom=now-90d`,
            },
          ]
        : [],
    });
  }
  const bare = parsed
    .filter(({ source }) => !source)
    .map(({ name }): EvidenceRow => ({
      key: `alias:${name}`,
      text: i18n.translate('xpack.nightshift.evidence.alsoKnownAs', {
        defaultMessage: 'Also known as {name}',
        values: { name },
      }),
      links: [],
    }));
  return [...rows, ...bare];
};

export const buildEvidenceRows = ({
  record,
  meta,
  suggestions,
  seen,
  service,
  investigations,
  wiki,
  sources = [],
  aliases = [],
  linked = [],
  learnedIn,
  now = new Date(),
}: {
  record: MarkedRecord;
  /** Every source that reported the record, for one "where it was found" row each. */
  sources?: readonly string[];
  /** Names it has elsewhere, "PagerDuty: CP Hosted Infra"; shown in that source's row. */
  aliases?: readonly string[];
  meta?: Record<string, FieldMeta>;
  suggestions?: FieldSuggestion[];
  seen?: SeenInData;
  /** Set for a service: the name used for Discover, APM and investigation links. */
  service?: string;
  investigations?: number;
  wiki?: WikiLinks['wiki_evidence'];
  /** What records linked into this one observed, and the links themselves ("Linked by Nightshift"). */
  linked?: readonly LinkedObservation[];
  /** The latest Nightshift work that wrote the record: a scan names its system, an investigation is linked. */
  learnedIn?: LearnedIn;
  now?: Date;
}): EvidenceRow[] => {
  const rows: EvidenceRow[] = [];

  const line = recordLine(record, now);
  const { created, accepted } = record;
  // A service whose owner was set or confirmed: its accept is the owner link's.
  const hasOwner = Boolean(meta?.owner);
  const markMethod = (mark: { via?: string; source?: string } | undefined): EvidenceMethod => {
    if (mark?.via === 'api') {
      return { kind: 'api' };
    }
    if (mark?.source && IMPORTS.includes(mark.source.trim().toLowerCase())) {
      return { kind: 'import' };
    }
    if (mark?.source && /agent/i.test(mark.source)) {
      return learnedIn?.kind === 'scan'
        ? { kind: 'scan', label: learnedIn.label, id: learnedIn.id }
        : learnedIn?.kind === 'investigation'
          ? { kind: 'investigation', label: learnedIn.label, id: learnedIn.id }
          : { kind: 'ui' };
    }
    return { kind: 'ui' };
  };

  if (line) {
    const mark = accepted ?? created;
    rows.push({
      key: 'mark',
      source: accepted ? 'person' : (created?.source ?? record.source ?? 'person'),
      actor: knownName(mark?.by),
      method: accepted ? { kind: 'ui' } : markMethod(created ?? { source: record.source }),
      text: line,
      title: accepted
        ? created && created.at === accepted.at
          ? createdTitle(created)
          : service && hasOwner
            ? ownerConfirmedTitle(accepted)
            : confirmedTitle(accepted)
        : created
          ? createdTitle(created)
          : foundByTitle(record.source ?? ''),
      at: mark?.at,
      links: [],
    });
  }
  // Confirmed after it was found: both are rows, the find first in time.
  if (created && accepted && created.at !== accepted.at) {
    rows.push({
      key: 'created',
      source: created.source ?? 'person',
      actor: knownName(created.by),
      method: markMethod(created),
      text: createdTitle(created),
      title: createdTitle(created),
      at: created.at,
      links: [],
    });
  }

  rows.push(...sourceRows(sources, aliases, meta, suggestions, record, learnedIn, linked));

  const learnedMethod: EvidenceMethod | undefined =
    learnedIn?.kind === 'scan'
      ? { kind: 'scan', label: learnedIn.label, id: learnedIn.id }
      : learnedIn?.kind === 'chat'
        ? { kind: 'chat', label: learnedIn.label, id: learnedIn.id }
        : learnedIn?.kind === 'investigation'
          ? { kind: 'investigation', label: learnedIn.label, id: learnedIn.id }
          : undefined;

  const systemOf = (o: {
    source: string;
    evidence_source?: string;
    evidence?: string;
    url?: string;
  }) => resolveObservationSource(o).id;
  // An observation's own run wins. The record's latest run only stands in when it could have
  // written the row: a scan of one system did not read another system's evidence.
  const methodFor = (o: {
    source: string;
    evidence_source?: string;
    evidence?: string;
    url?: string;
    learned_in?: LearnedIn;
  }): EvidenceMethod | undefined =>
    methodOfRun(o.learned_in) ??
    (learnedIn?.kind === 'scan' && normalizeEvidenceSource(learnedIn.source) !== systemOf(o)
      ? undefined
      : learnedMethod);

  for (const [field, fieldMeta] of Object.entries(meta ?? {})) {
    const lastSet = fieldMeta.last_set;
    // Who set a field and how lives here, not under the field's value.
    if (lastSet) {
      const by = knownName(lastSet.by);
      const sourceNote = lastSet.source ? ` (${lastSet.source})` : '';
      const title =
        lastSet.via === 'api'
          ? i18n.translate('xpack.nightshift.evidence.setApi', {
              defaultMessage: '{field} set via API{by}{source}',
              values: {
                field: labelOf(field),
                by: by ? ` by ${by}` : '',
                source: sourceNote,
              },
            })
          : i18n.translate('xpack.nightshift.evidence.setUi', {
              defaultMessage: '{field} set in the UI{by}',
              values: { field: labelOf(field), by: by ? ` by ${by}` : '' },
            });
      rows.push({
        key: `set:${field}`,
        source: 'person',
        actor: knownName(lastSet.by),
        method: { kind: lastSet.via === 'api' ? 'api' : 'ui' },
        text: title,
        title,
        at: lastSet.at,
        links: [],
      });
    }
    // The newest observation, then what every other source saw of the same field.
    const seenBy = [
      ...(fieldMeta.observation ? [fieldMeta.observation] : []),
      ...(fieldMeta.by_source ?? []).filter(
        (other) =>
          !fieldMeta.observation ||
          !(
            same(other.source, fieldMeta.observation.source) &&
            (other.evidence_source ?? '') === (fieldMeta.observation.evidence_source ?? '')
          )
      ),
    ];
    for (const observation of seenBy) {
      // A source's name for the record is already its "Known as ..." row, with the time and link.
      const shownAsSource =
        field === 'name' &&
        rows.some(
          (row) =>
            row.key.startsWith('source:') &&
            (same(row.source ?? '', observation.source) ||
              same(row.source ?? '', resolveObservationSource(observation).id))
        );
      if (shownAsSource) {
        continue;
      }
      rows.push({
        key:
          observation === fieldMeta.observation
            ? `observed:${field}`
            : `observed:${field}:${observation.source}`,
        source: observation.source,
        method: methodFor(observation),
        text: [
          i18n.translate('xpack.nightshift.evidence.reported', {
            defaultMessage: '{source} reported {field} {value}',
            values: { source: observation.source, field: labelOf(field), value: observation.value },
          }),
          observation.evidence,
        ]
          .filter(Boolean)
          .join(' — '),
        at: observation.seen_at,
        links: linkFromText(observation.evidence, observation.url, systemOf(observation)),
        observed: {
          url: observation.url,
          field,
          value: observation.value,
          evidenceSource: observation.evidence_source,
          connectorId: observation.connector_id,
          connectorName: observation.connector_name,
          summary: observation.summary,
          evidence: observation.evidence,
        },
      });
    }
  }
  for (const [index, observation] of linked.entries()) {
    const isLink = observation.field === 'same_as';
    const text = isLink
      ? (observation.summary ??
        i18n.translate('xpack.nightshift.evidence.linked', {
          defaultMessage: 'Linked {name} into this record',
          values: { name: observation.value },
        }))
      : i18n.translate('xpack.nightshift.evidence.reportedFor', {
          defaultMessage: '{source} reported {field} {value} for {name}',
          values: {
            source: observation.source,
            field: labelOf(observation.field),
            value: observation.value,
            name: observation.from ?? observation.value,
          },
        });
    rows.push({
      key: `linked:${index}`,
      source: observation.source,
      actor: observation.by,
      method: methodFor(observation),
      text: [text, observation.evidence].filter(Boolean).join(' — '),
      at: observation.seen_at,
      links: linkFromText(observation.evidence, observation.url, systemOf(observation)),
      observed: {
        url: observation.url,
        field: observation.field,
        value: observation.value,
        evidenceSource: observation.evidence_source,
        connectorId: observation.connector_id,
        connectorName: observation.connector_name,
        summary: isLink ? text : observation.summary,
        evidence: observation.evidence,
      },
    });
  }
  for (const suggestion of suggestions ?? []) {
    if (suggestion.evidence || suggestion.url) {
      rows.push({
        key: `suggested:${suggestion.id}`,
        source: suggestion.source,
        method: methodFor(suggestion),
        text: `${suggestion.source} suggested ${labelOf(suggestion.field)} ${suggestion.value}${
          suggestion.evidence ? ` — ${suggestion.evidence}` : ''
        }`,
        at: suggestion.seen_at,
        links: linkFromText(suggestion.evidence, suggestion.url, systemOf(suggestion)),
        observed: {
          url: suggestion.url,
          field: suggestion.field,
          value: suggestion.value,
          evidenceSource: suggestion.evidence_source,
          connectorId: suggestion.connector_id,
          connectorName: suggestion.connector_name,
          summary: suggestion.summary,
          evidence: suggestion.evidence,
        },
      });
    }
  }

  if (service && seen) {
    for (const signal of sortSignals(seen.signals ?? [])) {
      for (const { dataset, last_seen: lastSeen } of signal.datasets) {
        rows.push({
          key: `data:${signal.type}:${dataset}`,
          source: 'Data (service.name)',
          method: { kind: 'telemetry' },
          title: i18n.translate('xpack.nightshift.evidence.seenIn', {
            defaultMessage: 'Seen in service.name: {signal} · {dataset}',
            values: { signal: signalLabel(signal.type).toLowerCase(), dataset },
          }),
          text: i18n.translate('xpack.nightshift.evidence.seen', {
            defaultMessage: '{signal} · {dataset} · {when}',
            values: {
              signal: signalLabel(signal.type),
              dataset,
              when: relativeTime(lastSeen, now),
            },
          }),
          at: lastSeen,
          links: [
            {
              label: i18n.translate('xpack.nightshift.evidence.discover', {
                defaultMessage: 'Discover',
              }),
              app: 'discover',
              path: discoverPath(service, signal, dataset),
            },
            ...(canLinkToApm(signal, dataset)
              ? [
                  {
                    label: i18n.translate('xpack.nightshift.evidence.apm', {
                      defaultMessage: 'APM',
                    }),
                    app: 'apm' as const,
                    path: apmPath(service),
                  },
                ]
              : []),
          ],
        });
      }
    }
  }

  if (service && investigations) {
    rows.push({
      key: 'investigations',
      source: 'investigation',
      text: i18n.translate('xpack.nightshift.evidence.investigations', {
        defaultMessage: 'Used by {count, plural, one {# investigation} other {# investigations}}',
        values: { count: investigations },
      }),
      links: [
        {
          label: i18n.translate('xpack.nightshift.evidence.viewInvestigations', {
            defaultMessage: 'View investigations',
          }),
          app: 'nightshift',
          path: `/investigations?service=${encodeURIComponent(service)}`,
        },
      ],
    });
  }

  for (const [index, item] of (wiki ?? []).entries()) {
    rows.push({
      key: `wiki:${item.page_id}:${index}`,
      source: item.source,
      text: `${item.label ?? item.page_title} (${item.page_title})`,
      links: item.url
        ? [
            {
              label: i18n.translate('xpack.nightshift.evidence.openSource', {
                defaultMessage: 'Open source',
              }),
              url: item.url,
            },
          ]
        : [],
    });
  }
  // How it was learned is a column of the rows that name a system, so an investigation row of its
  // own only stays when nothing else says where this came from.
  const placed = rows.some(
    ({ key, source }) =>
      /^(source|observed|suggested|linked|data):/.test(key) && source !== 'unknown'
  );
  const kept = placed ? rows.filter(({ key }) => key !== 'learned:investigation') : rows;
  // "Found by the GitHub import" opens what the import read: the link and text of the same
  // system's row, since the mark itself has none.
  return kept.map((row) => {
    if ((row.key !== 'mark' && row.key !== 'created') || !row.source || row.source === 'person') {
      return row;
    }
    const system = resolveObservationSource({ source: row.source }).id;
    const read = kept.find(
      (other) =>
        other !== row &&
        other.links.length > 0 &&
        /^(source|observed|suggested|linked):/.test(other.key) &&
        resolveObservationSource({
          source: other.source ?? '',
          evidence_source: other.observed?.evidenceSource,
        }).id === system
    );
    return read
      ? {
          ...row,
          links: read.links.filter(({ url }) => url),
          ...((read.detail ?? read.observed?.evidence)
            ? { detail: read.detail ?? read.observed?.evidence }
            : {}),
        }
      : row;
  });
};
