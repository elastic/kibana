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

export const buildEvidenceRows = ({
  record,
  meta,
  suggestions,
  seen,
  service,
  investigations,
  wiki,
  now = new Date(),
}: {
  record: MarkedRecord;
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
