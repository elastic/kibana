/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  FieldMeta,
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

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Where it was found: one row per source with the name it has there ("Known as CP Hosted Infra in
 * PagerDuty") and a link to it when a source sent one. Aliases with no source come last.
 */
const sourceRows = (
  sources: readonly string[],
  aliases: readonly string[],
  meta: Record<string, FieldMeta> | undefined,
  suggestions: FieldSuggestion[] | undefined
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
  const rows = unique.map((source): EvidenceRow => {
    const names = parsed.filter((alias) => alias.source && same(alias.source, source));
    const url = evidenceFrom(source)?.match(URL_IN_TEXT)?.[0];
    return {
      key: `source:${source}`,
      source,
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
  now?: Date;
}): EvidenceRow[] => {
  const rows: EvidenceRow[] = [];

  const line = recordLine(record, now);
  if (line) {
    rows.push({
      key: 'mark',
      source: record.accepted ? 'person' : (record.created?.source ?? record.source),
      text: line,
      at: (record.accepted ?? record.created)?.at,
      links: [],
    });
  }

  rows.push(...sourceRows(sources, aliases, meta, suggestions));

  for (const [field, fieldMeta] of Object.entries(meta ?? {})) {
    const observation = fieldMeta.observation;
    if (observation) {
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
      });
    }
  }
  for (const suggestion of suggestions ?? []) {
    if (suggestion.evidence) {
      rows.push({
        key: `suggested:${suggestion.id}`,
        source: suggestion.source,
        text: `${suggestion.source} suggested ${labelOf(suggestion.field)} ${suggestion.value} — ${suggestion.evidence}`,
        at: suggestion.seen_at,
        links: linkFromText(suggestion.evidence),
      });
    }
  }

  if (service && seen) {
    for (const signal of sortSignals(seen.signals ?? [])) {
      for (const { dataset, last_seen: lastSeen } of signal.datasets) {
        rows.push({
          key: `data:${signal.type}:${dataset}`,
          source: 'Data (service.name)',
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
