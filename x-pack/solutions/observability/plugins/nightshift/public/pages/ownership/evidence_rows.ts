/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  FieldMeta,
  LinkedObservation,
  RecordMark,
  FieldSuggestion,
  SeenInData,
  WikiLinks,
} from '@kbn/nightshift-investigations-plugin/common';
import { i18n } from '@kbn/i18n';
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

export interface EvidenceRow {
  key: string;
  /** The source's id or name, for its logo. Rows with none show the record's own icon. */
  source?: string;
  text: string;
  /** ISO time it was seen or set, when known. */
  at?: string;
  links: EvidenceLink[];
  /** The short line for the table's What column, with no time in it. Defaults to `text`. */
  title?: string;
  /** For a mark: the person who did it, for the Source column. */
  actor?: string;
  /** For a reported or suggested value: what the source said, kept apart from the long text. */
  observed?: {
    field: string;
    value: string;
    /** The system the reporter says it read it in. */
    evidenceSource?: string;
    /** The reporter's own one-line summary. */
    summary?: string;
    /** The evidence text, shown folded. */
    evidence?: string;
  };
}

const URL_IN_TEXT = /https?:\/\/[^\s)]+/;

const linkFromText = (text: string | undefined): EvidenceLink[] => {
  const url = text?.match(URL_IN_TEXT)?.[0];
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
    ? foundByTitle(mark.source)
    : mark.via === 'api'
      ? i18n.translate('xpack.nightshift.evidence.createdApi', {
          defaultMessage: 'Created via API by {by}',
          values: { by: mark.by },
        })
      : i18n.translate('xpack.nightshift.evidence.createdUi', {
          defaultMessage: 'Created in the UI by {by}',
          values: { by: mark.by },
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

/**
 * Where it was found: one row per source with the name it has there ("Known as CP Hosted Infra in
 * PagerDuty") and a link to it when a source sent one. Aliases with no source come last.
 */
const sourceRows = (
  sources: readonly string[],
  aliases: readonly string[],
  meta: Record<string, FieldMeta> | undefined,
  suggestions: FieldSuggestion[] | undefined,
  record: MarkedRecord
): EvidenceRow[] => {
  const parsed = aliases.map(parseAlias);
  const named = [
    ...sources.filter((source) => source !== 'person'),
    ...parsed.flatMap(({ source }) => (source ? [source] : [])),
  ];
  const unique = named.filter(
    (source, index) => named.findIndex((other) => same(other, source)) === index
  );
  const evidenceFrom = (source: string) =>
    [
      ...Object.values(meta ?? {}).flatMap(({ observation }) =>
        observation && same(observation.source, source) ? [observation.evidence] : []
      ),
      ...(suggestions ?? []).filter((s) => same(s.source, source)).map((s) => s.evidence),
    ].find((text) => text && URL_IN_TEXT.test(text));
  // When it was last seen there: its newest observation or suggestion, else when it was found.
  const seenAt = (source: string) =>
    [
      ...Object.values(meta ?? {}).flatMap(({ observation }) =>
        observation && same(observation.source, source) ? [observation.seen_at] : []
      ),
      ...(suggestions ?? []).filter((s) => same(s.source, source)).map((s) => s.seen_at),
      ...(record.created?.source && same(record.created.source, source) ? [record.created.at] : []),
    ]
      .filter(Boolean)
      .sort()
      .pop();
  const rows = unique.map((source): EvidenceRow => {
    const names = parsed.filter((alias) => alias.source && same(alias.source, source));
    const url = evidenceFrom(source)?.match(URL_IN_TEXT)?.[0];
    return {
      key: `source:${source}`,
      source,
      at: seenAt(source),
      text:
        names.length > 0
          ? i18n.translate('xpack.nightshift.evidence.knownAs', {
              defaultMessage: 'Known as {names} in {source}',
              values: { names: names.map(({ name }) => name).join(', '), source },
            })
          : i18n.translate('xpack.nightshift.evidence.foundIn', {
              defaultMessage: 'Found in {source}',
              values: { source },
            }),
      links: url
        ? [
            {
              label: i18n.translate('xpack.nightshift.evidence.viewIn', {
                defaultMessage: 'View in {source}',
                values: { source },
              }),
              url,
            },
          ]
        : [],
    };
  });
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
  now?: Date;
}): EvidenceRow[] => {
  const rows: EvidenceRow[] = [];

  const line = recordLine(record, now);
  const { created, accepted } = record;
  // A service whose owner was set or confirmed: its accept is the owner link's.
  const hasOwner = Boolean(meta?.owner);
  if (line) {
    const mark = accepted ?? created;
    rows.push({
      key: 'mark',
      source: accepted ? 'person' : (created?.source ?? record.source ?? 'person'),
      actor: mark?.by,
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
      actor: created.by,
      text: createdTitle(created),
      title: createdTitle(created),
      at: created.at,
      links: [],
    });
  }

  rows.push(...sourceRows(sources, aliases, meta, suggestions, record));

  for (const [field, fieldMeta] of Object.entries(meta ?? {})) {
    const lastSet = fieldMeta.last_set;
    // Who set a field and how lives here, not under the field's value.
    if (lastSet) {
      const title =
        lastSet.via === 'api'
          ? i18n.translate('xpack.nightshift.evidence.setApi', {
              defaultMessage: '{field} set via API by {by}{source}',
              values: {
                field: labelOf(field),
                by: lastSet.by,
                source: lastSet.source ? ` (${lastSet.source})` : '',
              },
            })
          : i18n.translate('xpack.nightshift.evidence.setUi', {
              defaultMessage: '{field} set in the UI by {by}',
              values: { field: labelOf(field), by: lastSet.by },
            });
      rows.push({
        key: `set:${field}`,
        source: 'person',
        actor: lastSet.by,
        text: title,
        title,
        at: lastSet.at,
        links: [],
      });
    }
    const observation = fieldMeta.observation;
    // A source's name for the record is already its "Known as ..." row, with the time and link.
    const shownAsSource =
      field === 'name' &&
      observation &&
      rows.some(
        (row) => row.key.startsWith('source:') && same(row.source ?? '', observation.source)
      );
    if (observation && !shownAsSource) {
      rows.push({
        key: `observed:${field}`,
        source: observation.source,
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
        links: linkFromText(observation.evidence),
        observed: {
          field,
          value: observation.value,
          evidenceSource: observation.evidence_source,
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
      text: [text, observation.evidence].filter(Boolean).join(' — '),
      at: observation.seen_at,
      links: linkFromText(observation.evidence),
      observed: {
        field: observation.field,
        value: observation.value,
        evidenceSource: observation.evidence_source,
        summary: isLink ? text : observation.summary,
        evidence: observation.evidence,
      },
    });
  }
  for (const suggestion of suggestions ?? []) {
    if (suggestion.evidence) {
      rows.push({
        key: `suggested:${suggestion.id}`,
        source: suggestion.source,
        text: `${suggestion.source} suggested ${labelOf(suggestion.field)} ${suggestion.value} — ${suggestion.evidence}`,
        at: suggestion.seen_at,
        links: linkFromText(suggestion.evidence),
        observed: {
          field: suggestion.field,
          value: suggestion.value,
          evidenceSource: suggestion.evidence_source,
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
  return rows;
};
