/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import {
  AGEING_DAYS,
  CURRENT_DAYS,
  freshness,
  isAccepted,
  type FieldMeta,
  type OwnershipTeam,
  type ServiceRecord,
} from '@kbn/nightshift-investigations-plugin/common';

/**
 * How much to trust a team or service record, worked out from rules and never from a number a
 * model gave. The point is to help people keep records fresh: a thin or stale record reads Low.
 *
 * Points (the weights live here so they are easy to tune):
 *   Recency of the latest observation, confirmation or sighting (the freshness thresholds):
 *     up to 30 days   +2     up to 90 days   +1     older   -2     nothing at all   -1
 *   Independent sources that reported it and do not disagree (a person is not a source):
 *     none 0     one +1     two or more +2
 *   Confirmed by a person (accepted)                         +2
 *   Seen in telemetry (`service.name`) in the last 7 days    +2  (services)
 *   Each field a source reports differently                  -2  (at most -4)
 *   Complete: an owner (service) or a contact (team)         +1
 *
 * Levels: 6 or more is High, 4 or more is Medium, less is Low. Age also caps the level, whatever
 * the points: out of date (older than 90 days) is at most Low, ageing (31 to 90 days) at most
 * Medium. So a record someone confirmed six months ago still reads Low until it is seen again.
 */

export type RecordConfidenceLevel = 'high' | 'medium' | 'low';

export interface RecordConfidence {
  level: RecordConfidenceLevel;
  /** Short facts behind the level, for the tooltip: "2 sources agree", "last seen 3 days ago". */
  reasons: string[];
}

export const CONFIDENCE_ORDER: readonly RecordConfidenceLevel[] = ['high', 'medium', 'low'];

/** High first, so ascending sort puts the most trusted records at the top. */
export const CONFIDENCE_RANK: Record<RecordConfidenceLevel, number> = {
  high: 0,
  medium: 1,
  low: 2,
};

export const parseConfidence = (value: string | null | undefined): RecordConfidenceLevel[] =>
  (value ?? '')
    .split(',')
    .filter((item): item is RecordConfidenceLevel =>
      CONFIDENCE_ORDER.includes(item as RecordConfidenceLevel)
    );

const HIGH_POINTS = 6;
const MEDIUM_POINTS = 4;
const SEEN_IN_DATA_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

type ConfidenceRecord = OwnershipTeam | ServiceRecord;

const isTeam = (record: ConfidenceRecord): record is OwnershipTeam => 'slug' in record;

const daysBetween = (iso: string, now: Date) =>
  Math.max(0, Math.floor((now.getTime() - Date.parse(iso)) / DAY_MS));

const fieldValues = (record: ConfidenceRecord, field: string): string[] => {
  if (!isTeam(record) && field === 'owner') {
    return record.owner ? [record.owner.name, record.owner.team] : [];
  }
  const raw = (record as unknown as Record<string, unknown>)[field];
  return Array.isArray(raw) ? raw.map(String) : typeof raw === 'string' && raw ? [raw] : [];
};

const ago = (days: number) =>
  i18n.translate('xpack.nightshift.recordConfidence.ago', {
    defaultMessage: '{days, plural, =0 {today} one {# day ago} other {# days ago}}',
    values: { days },
  });

/** Confidence for one record, as of `now`. Pure: the same record and time give the same answer. */
export const recordConfidence = (
  record: ConfidenceRecord,
  now: Date = new Date()
): RecordConfidence => {
  const meta: Record<string, FieldMeta> = record.meta ?? {};
  const reasons: string[] = [];
  let points = 0;

  // Recency: the latest time anything vouched for the record.
  const times = [
    ...Object.values(meta).flatMap(({ observation, last_set: lastSet }) => [
      observation?.seen_at,
      lastSet?.at,
    ]),
    record.accepted?.at,
    record.last_seen_at,
    isTeam(record) ? undefined : record.seen_in_data?.last_seen,
  ]
    .filter((time): time is string => Boolean(time) && !Number.isNaN(Date.parse(time!)))
    .sort();
  const latest = times[times.length - 1];
  const days = latest ? daysBetween(latest, now) : undefined;
  if (days === undefined) {
    points -= 1;
    reasons.push(
      i18n.translate('xpack.nightshift.recordConfidence.neverSeen', {
        defaultMessage: 'never seen by a source',
      })
    );
  } else {
    points += days <= CURRENT_DAYS ? 2 : days <= AGEING_DAYS ? 1 : -2;
    reasons.push(
      i18n.translate('xpack.nightshift.recordConfidence.lastSeen', {
        defaultMessage: 'last seen {when}',
        values: { when: ago(days) },
      })
    );
  }

  // Conflicts and agreeing sources, from each field's latest observation.
  const disagreeing = new Set<string>();
  const agreeing = new Set<string>();
  const addSource = (source: string | undefined) => {
    if (source && source.toLowerCase() !== 'person') {
      agreeing.add(source.toLowerCase());
    }
  };
  addSource(record.source);
  for (const [field, fieldMeta] of Object.entries(meta)) {
    if (!fieldMeta.observation) {
      continue;
    }
    const result = freshness(
      {
        value: fieldValues(record, field),
        observation: fieldMeta.observation,
        keep_current: fieldMeta.keep_current,
      },
      now
    );
    if (result.state === 'differs') {
      disagreeing.add(field);
    } else if (result.state !== 'not_seen') {
      addSource(fieldMeta.observation.source);
    }
  }
  const sourceCount = agreeing.size;
  points += sourceCount >= 2 ? 2 : sourceCount;
  reasons.push(
    sourceCount === 0
      ? i18n.translate('xpack.nightshift.recordConfidence.noSources', {
          defaultMessage: 'no source has reported it',
        })
      : i18n.translate('xpack.nightshift.recordConfidence.sources', {
          defaultMessage: '{count, plural, one {1 source} other {# sources agree}}',
          values: { count: sourceCount },
        })
  );
  if (disagreeing.size > 0) {
    points -= Math.min(4, disagreeing.size * 2);
    reasons.push(
      i18n.translate('xpack.nightshift.recordConfidence.differs', {
        defaultMessage: '{count, plural, one {1 field differs} other {# fields differ}}',
        values: { count: disagreeing.size },
      })
    );
  }

  // A person confirming it.
  const confirmed = isAccepted(
    isTeam(record) ? record.status : (record.owner?.status ?? record.status)
  );
  if (confirmed) {
    points += 2;
    reasons.push(
      i18n.translate('xpack.nightshift.recordConfidence.confirmed', {
        defaultMessage: 'confirmed by a person',
      })
    );
  }

  // Seen in telemetry in the last week.
  if (!isTeam(record) && record.seen_in_data) {
    const seenDays = daysBetween(record.seen_in_data.last_seen, now);
    if (seenDays <= SEEN_IN_DATA_DAYS) {
      points += 2;
      reasons.push(
        i18n.translate('xpack.nightshift.recordConfidence.inData', {
          defaultMessage: 'in telemetry',
        })
      );
    }
  }

  // Completeness: a small factor.
  const complete = isTeam(record)
    ? Boolean(record.slack_channel || record.email || record.pagerduty || record.reached_via)
    : Boolean(record.owner);
  if (complete) {
    points += 1;
  } else {
    reasons.push(
      isTeam(record)
        ? i18n.translate('xpack.nightshift.recordConfidence.noContact', {
            defaultMessage: 'no contact',
          })
        : i18n.translate('xpack.nightshift.recordConfidence.noOwner', {
            defaultMessage: 'no owner',
          })
    );
  }

  let level: RecordConfidenceLevel =
    points >= HIGH_POINTS ? 'high' : points >= MEDIUM_POINTS ? 'medium' : 'low';
  // Age caps the level: stale never reads better than Low, ageing never better than Medium.
  if (days !== undefined && days > AGEING_DAYS) {
    level = 'low';
  } else if (days !== undefined && days > CURRENT_DAYS && level === 'high') {
    level = 'medium';
  }
  return { level, reasons };
};

export const confidenceLabel = (level: RecordConfidenceLevel): string =>
  ({
    high: i18n.translate('xpack.nightshift.recordConfidence.high', { defaultMessage: 'High' }),
    medium: i18n.translate('xpack.nightshift.recordConfidence.medium', {
      defaultMessage: 'Medium',
    }),
    low: i18n.translate('xpack.nightshift.recordConfidence.low', { defaultMessage: 'Low' }),
  })[level];
