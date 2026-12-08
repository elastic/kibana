/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RecordMark } from '@kbn/nightshift-investigations-plugin/common';
import { i18n } from '@kbn/i18n';
import { ago } from './freshness';

/** The line under a title and badge: who confirmed or found the record, how and when. */

export interface MarkedRecord {
  created?: RecordMark;
  accepted?: RecordMark;
  /** Where it was first found, for records written before marks existed. */
  source?: string;
}

const IMPORTS = ['pagerduty', 'rootly', 'github'];

const howText = (mark: RecordMark) =>
  mark.via === 'api'
    ? i18n.translate('xpack.nightshift.recordLine.viaApi', {
        defaultMessage: 'via API by {by}',
        values: { by: mark.by },
      })
    : i18n.translate('xpack.nightshift.recordLine.inUi', {
        defaultMessage: 'in the UI by {by}',
        values: { by: mark.by },
      });

const foundBy = (source: string) =>
  IMPORTS.includes(source.trim().toLowerCase())
    ? i18n.translate('xpack.nightshift.recordLine.foundByImport', {
        defaultMessage: 'Found by the {source} import',
        values: { source },
      })
    : i18n.translate('xpack.nightshift.recordLine.foundBy', {
        defaultMessage: 'Found by {source}',
        values: { source },
      });

/** The whole line, or undefined when nothing is recorded about it. */
export const recordLine = (record: MarkedRecord, now: Date = new Date()): string | undefined => {
  const { created, accepted } = record;
  if (accepted) {
    // Made accepted in one write: say "Created", not "Confirmed".
    if (created && created.at === accepted.at) {
      return i18n.translate('xpack.nightshift.recordLine.created', {
        defaultMessage: 'Created {how} · {when}',
        values: { how: howText(created), when: ago(created.at, now) },
      });
    }
    return accepted.via === 'api'
      ? i18n.translate('xpack.nightshift.recordLine.confirmedApi', {
          defaultMessage: 'Confirmed by {by} via API · {when}',
          values: { by: accepted.by, when: ago(accepted.at, now) },
        })
      : i18n.translate('xpack.nightshift.recordLine.confirmedUi', {
          defaultMessage: 'Confirmed by {by} in the UI · {when}',
          values: { by: accepted.by, when: ago(accepted.at, now) },
        });
  }
  const notYet = i18n.translate('xpack.nightshift.recordLine.notConfirmed', {
    defaultMessage: 'not confirmed yet',
  });
  if (created) {
    const what = created.source
      ? foundBy(created.source)
      : i18n.translate('xpack.nightshift.recordLine.createdBy', {
          defaultMessage: 'Created {how}',
          values: { how: howText(created) },
        });
    return `${what} · ${ago(created.at, now)}, ${notYet}`;
  }
  return record.source && record.source !== 'person' ? foundBy(record.source) : undefined;
};

const importName = (source: string) =>
  IMPORTS.includes(source.trim().toLowerCase())
    ? i18n.translate('xpack.nightshift.recordLine.suggestedImport', {
        defaultMessage: 'Suggested · found by the {source} import · not confirmed yet',
        values: { source },
      })
    : i18n.translate('xpack.nightshift.recordLine.suggestedBy', {
        defaultMessage: 'Suggested · found by {source} · not confirmed yet',
        values: { source },
      });

/**
 * What the state badge says on hover: how the record got its state. A confirmed record written
 * before marks were kept says so, rather than repeating where it was first found.
 */
export const stateTooltip = (
  record: MarkedRecord,
  state: 'confirmed' | 'seen_in_data' | 'suggested',
  now: Date = new Date()
): string | undefined => {
  if (state === 'confirmed') {
    return record.accepted
      ? recordLine({ created: record.created, accepted: record.accepted }, now)
      : i18n.translate('xpack.nightshift.recordLine.confirmedBeforeMarks', {
          defaultMessage: 'Confirmed before Nightshift recorded who confirmed it',
        });
  }
  if (state === 'suggested') {
    const source = record.created?.source ?? record.source;
    return source && source !== 'person'
      ? importName(source)
      : i18n.translate('xpack.nightshift.recordLine.suggestedOnly', {
          defaultMessage: 'Suggested · not confirmed yet',
        });
  }
  return undefined;
};

/** The hover on the "Evidence · N" link: how it got its state, then where it was seen. */
export const evidenceSummary = (
  record: MarkedRecord,
  state: 'confirmed' | 'seen_in_data' | 'suggested',
  sources: readonly string[],
  now: Date = new Date()
): string =>
  [
    stateTooltip(record, state, now),
    sources.length > 0
      ? i18n.translate('xpack.nightshift.recordLine.seenInSources', {
          defaultMessage: 'seen in {sources}',
          values: {
            sources:
              sources.length === 1
                ? sources[0]
                : `${sources.slice(0, -1).join(', ')} and ${sources[sources.length - 1]}`,
          },
        })
      : undefined,
  ]
    .filter(Boolean)
    .join(' · ');
