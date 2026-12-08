/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SeenSignal } from '@kbn/nightshift-investigations-plugin/common';
import { i18n } from '@kbn/i18n';

/** Where a service name was seen in the data, in words, chips and links. */

const SIGNAL_ORDER = ['traces', 'logs', 'metrics'];

export const SIGNAL_LABELS: Record<string, string> = {
  traces: i18n.translate('xpack.nightshift.seenInData.traces', { defaultMessage: 'Traces' }),
  logs: i18n.translate('xpack.nightshift.seenInData.logs', { defaultMessage: 'Logs' }),
  metrics: i18n.translate('xpack.nightshift.seenInData.metrics', { defaultMessage: 'Metrics' }),
};

export const signalLabel = (type: string) =>
  SIGNAL_LABELS[type] ??
  i18n.translate('xpack.nightshift.seenInData.otherSignal', { defaultMessage: 'Other data' });

/** Traces, then logs, then metrics, then anything else. */
export const sortSignals = (signals: readonly SeenSignal[]): SeenSignal[] =>
  [...signals].sort((a, b) => {
    const rank = (type: string) => {
      const index = SIGNAL_ORDER.indexOf(type);
      return index === -1 ? SIGNAL_ORDER.length : index;
    };
    return rank(a.type) - rank(b.type);
  });

/** "just now", "5 min ago", "3 hours ago", "2 days ago". */
export const relativeTime = (iso: string, now: Date = new Date()): string => {
  const minutes = Math.max(0, Math.floor((now.getTime() - Date.parse(iso)) / 60_000));
  if (minutes < 1) {
    return i18n.translate('xpack.nightshift.seenInData.justNow', { defaultMessage: 'just now' });
  }
  if (minutes < 60) {
    return i18n.translate('xpack.nightshift.seenInData.minutesAgo', {
      defaultMessage: '{count} min ago',
      values: { count: minutes },
    });
  }
  if (minutes < 60 * 24) {
    return i18n.translate('xpack.nightshift.seenInData.hoursAgo', {
      defaultMessage: '{count, plural, one {# hour} other {# hours}} ago',
      values: { count: Math.floor(minutes / 60) },
    });
  }
  return i18n.translate('xpack.nightshift.seenInData.daysAgo', {
    defaultMessage: '{count, plural, one {# day} other {# days}} ago',
    values: { count: Math.floor(minutes / (60 * 24)) },
  });
};

/** "now", "5m", "21h", "3d", "4mo", "2y": for one-line rows where "updated 2 days ago" won't fit. */
export const shortAgo = (iso: string, now: Date = new Date()): string => {
  const minutes = Math.max(0, Math.floor((now.getTime() - Date.parse(iso)) / 60_000));
  const steps: Array<[number, number, string]> = [
    [60, 1, 'm'],
    [60 * 24, 60, 'h'],
    [60 * 24 * 30, 60 * 24, 'd'],
    [60 * 24 * 365, 60 * 24 * 30, 'mo'],
  ];
  if (minutes < 1) {
    return i18n.translate('xpack.nightshift.seenInData.shortNow', { defaultMessage: 'now' });
  }
  const [, size, unit] = steps.find(([below]) => minutes < below) ?? [0, 60 * 24 * 365, 'y'];
  return i18n.translate('xpack.nightshift.seenInData.shortAgo', {
    defaultMessage: '{count}{unit}',
    values: { count: Math.floor(minutes / size), unit },
  });
};

const datasetsText = (signal: SeenSignal) =>
  signal.datasets
    .slice(0, 3)
    .map(({ dataset }) => dataset)
    .join(' + ');

/**
 * "traces (apm) 5 min ago, logs (generic.otel) 2 min ago". Without `now` there are no times, which
 * is how the record's own note says where it was seen.
 */
export const describeSignals = (signals: readonly SeenSignal[], now?: Date): string =>
  sortSignals(signals)
    .map((signal) => {
      const datasets = datasetsText(signal);
      return [
        signal.type === 'unknown' ? 'data' : signal.type,
        datasets ? `(${datasets})` : undefined,
        now ? relativeTime(signal.last_seen, now) : undefined,
      ]
        .filter(Boolean)
        .join(' ');
    })
    .join(', ');

/** The badge tooltip: "Seen in traces (apm) 5 min ago, logs (generic.otel) 2 min ago". */
export const seenInTooltip = (signals: readonly SeenSignal[], now?: Date): string =>
  i18n.translate('xpack.nightshift.seenInData.tooltip', {
    defaultMessage: 'Seen in {where}',
    values: { where: describeSignals(signals, now ?? new Date()) },
  });

/** What the record keeps when a click creates it. */
export const seenInEvidence = (signals: readonly SeenSignal[]): string =>
  i18n.translate('xpack.nightshift.seenInData.evidence', {
    defaultMessage: 'Seen in service.name in the last 7 days: {where}',
    values: { where: describeSignals(signals) || 'logs, traces or metrics' },
  });

export const DATA_SOURCE = 'Data (service.name)';

/** Rison-quotes a string for a Discover URL. */
const rison = (value: string) => `'${value.replace(/!/g, '!!').replace(/'/g, "!'")}'`;

/** The index pattern a dataset lives in; a bare index (no data stream) is used as it is. */
export const indexPatternOf = (signal: SeenSignal, dataset: string) =>
  signal.type === 'unknown' ? dataset : `${signal.type}-${dataset}-*`;

/** Discover, in ES|QL, on the service's documents in that dataset over the last 7 days. */
export const discoverPath = (service: string, signal: SeenSignal, dataset: string) => {
  const query = `FROM ${indexPatternOf(signal, dataset)} | WHERE service.name == "${service.replace(/"/g, '\\"')}"`;
  return `#/?_g=(time:(from:now-7d,to:now))&_a=(query:(esql:${encodeURIComponent(rison(query))}))`;
};

/** APM's service page, for services whose traces are in an APM dataset. */
export const apmPath = (service: string) => `/services/${encodeURIComponent(service)}/overview`;

export const canLinkToApm = (signal: SeenSignal, dataset: string) =>
  signal.type === 'traces' && dataset.startsWith('apm');

/**
 * The one "Seen in data" line in a service's key facts: "Traces, logs and metrics · 1 min ago", or
 * that `service.name` has not had it in the last 7 days.
 */
export const seenInDataLine = (
  seen: { last_seen: string; signals?: readonly SeenSignal[] } | undefined,
  now: Date = new Date()
): string => {
  if (!seen) {
    return i18n.translate('xpack.nightshift.seenInData.notInData', {
      defaultMessage: 'Not in service.name in the last 7 days',
    });
  }
  const names = sortSignals(seen.signals ?? [])
    .filter(({ type }) => type !== 'unknown')
    .map(({ type }) => signalLabel(type));
  const what =
    names.length === 0
      ? i18n.translate('xpack.nightshift.seenInData.inServiceName', {
          defaultMessage: 'Seen in service.name',
        })
      : names.length === 1
        ? names[0]
        : i18n.translate('xpack.nightshift.seenInData.signalList', {
            defaultMessage: '{first} and {last}',
            values: {
              first: names
                .slice(0, -1)
                .map((name, index) => (index === 0 ? name : name.toLowerCase()))
                .join(', '),
              last: names[names.length - 1].toLowerCase(),
            },
          });
  return `${what} · ${relativeTime(seen.last_seen, now)}`;
};
