/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

/**
 * The copy of the evidence the classifier was given. Shared by the Summary block and the graph
 * panel, so it lives apart from the Summary's own copy.
 */

export const EVIDENCE_TITLE = i18n.translate('xpack.alertzero.trails.evidence.title', {
  defaultMessage: 'Evidence considered',
});

export const EVIDENCE_LABELS = {
  rule: i18n.translate('xpack.alertzero.trails.evidence.label.rule', { defaultMessage: 'Rule' }),
  severity: i18n.translate('xpack.alertzero.trails.evidence.label.severity', {
    defaultMessage: 'Severity',
  }),
  ruleType: i18n.translate('xpack.alertzero.trails.evidence.label.ruleType', {
    defaultMessage: 'Rule type',
  }),
  prevalence: i18n.translate('xpack.alertzero.trails.evidence.label.prevalence', {
    defaultMessage: 'Prevalence',
  }),
  topSources: i18n.translate('xpack.alertzero.trails.evidence.label.topSources', {
    defaultMessage: 'Top sources',
  }),
  noise: i18n.translate('xpack.alertzero.trails.evidence.label.noise', {
    defaultMessage: 'Noise signal',
  }),
  closeHistory: i18n.translate('xpack.alertzero.trails.evidence.label.closeHistory', {
    defaultMessage: 'Close history',
  }),
  closeReasons: i18n.translate('xpack.alertzero.trails.evidence.label.closeReasons', {
    defaultMessage: 'Close reasons',
  }),
  entities: i18n.translate('xpack.alertzero.trails.evidence.label.entities', {
    defaultMessage: 'Entities',
  }),
  alerts: i18n.translate('xpack.alertzero.trails.evidence.label.alerts', {
    defaultMessage: 'Alerts',
  }),
} as const;

/** The labels of the curated alert fields, keyed by the payload keys of `TRAIL_EVIDENCE_FIELDS`. */
export const EVIDENCE_FIELD_LABELS = {
  event_code: i18n.translate('xpack.alertzero.trails.evidence.field.eventCode', {
    defaultMessage: 'Event code',
  }),
  event_action: i18n.translate('xpack.alertzero.trails.evidence.field.eventAction', {
    defaultMessage: 'Event action',
  }),
  event_category: i18n.translate('xpack.alertzero.trails.evidence.field.eventCategory', {
    defaultMessage: 'Event category',
  }),
  user_name: i18n.translate('xpack.alertzero.trails.evidence.field.userName', {
    defaultMessage: 'User name',
  }),
  host_name: i18n.translate('xpack.alertzero.trails.evidence.field.hostName', {
    defaultMessage: 'Host name',
  }),
  process_executable: i18n.translate('xpack.alertzero.trails.evidence.field.processExecutable', {
    defaultMessage: 'Process executable',
  }),
  process_command_line: i18n.translate('xpack.alertzero.trails.evidence.field.processCommandLine', {
    defaultMessage: 'Command line',
  }),
  source_ip: i18n.translate('xpack.alertzero.trails.evidence.field.sourceIp', {
    defaultMessage: 'Source IP',
  }),
  cloud_provider: i18n.translate('xpack.alertzero.trails.evidence.field.cloudProvider', {
    defaultMessage: 'Cloud provider',
  }),
  cloud_region: i18n.translate('xpack.alertzero.trails.evidence.field.cloudRegion', {
    defaultMessage: 'Cloud region',
  }),
} as const;

/** Alerts, sources and actors as one line, such as `4 alerts, 1 source, 1 actor`. */
export const getEvidenceCountsLabel = (alerts: number, sources: number, actors: number): string =>
  i18n.translate('xpack.alertzero.trails.evidence.counts', {
    defaultMessage:
      '{alerts, plural, one {# alert} other {# alerts}}, {sources, plural, one {# source} other {# sources}}, {actors, plural, one {# actor} other {# actors}}',
    values: { alerts, sources, actors },
  });

/** The counts as one line, or `undefined` unless all three are known numbers. */
export const getEvidenceCountsLine = (
  counts: { totalAlerts: number; uniqueSources: number; uniqueActors: number } | undefined
): string | undefined =>
  counts &&
  [counts.totalAlerts, counts.uniqueSources, counts.uniqueActors].every(
    (count) => typeof count === 'number' && Number.isFinite(count)
  )
    ? getEvidenceCountsLabel(counts.totalAlerts, counts.uniqueSources, counts.uniqueActors)
    : undefined;

/** An entity as its name (or id) with its type; both are text from the alerts. */
export const getEvidenceEntityLabel = (name: string, type: string): string =>
  i18n.translate('xpack.alertzero.trails.evidence.entity', {
    defaultMessage: '{name} ({type})',
    values: { name, type },
  });

/** A source with the number of its alerts; the name is text from the alerts. */
export const getEvidenceTopSourceLabel = (name: string, alerts: number): string =>
  i18n.translate('xpack.alertzero.trails.evidence.topSource', {
    defaultMessage: '{name} ({alerts, plural, one {# alert} other {# alerts}})',
    values: { name, alerts },
  });

export const getEvidenceCloseHistoryLabel = (closed: number, falsePositives: number): string =>
  i18n.translate('xpack.alertzero.trails.evidence.closeHistory', {
    defaultMessage:
      '{closed, plural, one {# closed alert} other {# closed alerts}}, {falsePositives, plural, one {# false positive} other {# false positives}}',
    values: { closed, falsePositives },
  });

export const getEvidenceRelatedCountLabel = (count: number): string =>
  i18n.translate('xpack.alertzero.trails.evidence.relatedCount', {
    defaultMessage: 'Related alerts: {count, number}',
    values: { count },
  });

/** Said when the node holds the details of only the first alerts of a large batch. */
export const getEvidenceTruncatedLabel = (shown: number, total: number): string =>
  i18n.translate('xpack.alertzero.trails.evidence.truncated', {
    defaultMessage: 'Details are shown for the first {shown, number} of {total, number} alerts.',
    values: { shown, total },
  });

/** The button that copies the full id of an alert. */
export const EVIDENCE_COPY_ALERT_ID_LABEL = i18n.translate(
  'xpack.alertzero.trails.evidence.copyAlertId',
  { defaultMessage: 'Copy alert ID' }
);

/** What the copy button's tooltip says once the id is copied. */
export const EVIDENCE_COPIED_LABEL = i18n.translate('xpack.alertzero.trails.evidence.copied', {
  defaultMessage: 'Copied',
});
