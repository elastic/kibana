/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type {
  ScanCounts,
  ScanSource,
  SourceScanStatus,
} from '@kbn/nightshift-investigations-plugin/common';
import { SERVICES_PATH, TEAMS_PATH } from '../../common/ownership_urls';

const plural = (kind: 'teams' | 'services' | 'incidents' | 'policies', count: number) => {
  switch (kind) {
    case 'teams':
      return i18n.translate('xpack.nightshift.sourceScan.teams', {
        defaultMessage: '{count, plural, one {# team} other {# teams}}',
        values: { count },
      });
    case 'services':
      return i18n.translate('xpack.nightshift.sourceScan.services', {
        defaultMessage: '{count, plural, one {# service} other {# services}}',
        values: { count },
      });
    case 'incidents':
      return i18n.translate('xpack.nightshift.sourceScan.incidents', {
        defaultMessage: '{count, plural, one {# incident} other {# incidents}}',
        values: { count },
      });
    case 'policies':
      return i18n.translate('xpack.nightshift.sourceScan.policies', {
        defaultMessage: '{count, plural, one {# escalation policy} other {# escalation policies}}',
        values: { count },
      });
  }
};

/** The kinds a source finds, in the order people think of them; kinds with none are left out. */
const found = (source: ScanSource, counts: ScanCounts): string[] => {
  const kinds: string[] = [];
  if (counts.teams > 0) kinds.push(plural('teams', counts.teams));
  if (counts.services > 0) kinds.push(plural('services', counts.services));
  if (source === 'rootly' && counts.incidents > 0) {
    kinds.push(plural('incidents', counts.incidents));
  }
  if (source === 'pagerduty' && counts.escalation_policies > 0) {
    kinds.push(plural('policies', counts.escalation_policies));
  }
  return kinds;
};

/** "Scanning… 12 teams, 40 services" while it runs. */
export const describeRunning = (status: SourceScanStatus): string => {
  const kinds = found(status.source, status.counts);
  return kinds.length > 0
    ? i18n.translate('xpack.nightshift.sourceScan.runningWithCounts', {
        defaultMessage: 'Scanning… {found} so far',
        values: { found: kinds.join(', ') },
      })
    : i18n.translate('xpack.nightshift.sourceScan.running', { defaultMessage: 'Scanning…' });
};

/** "Found 53 teams, 417 services (12 need an owner)", with a note when a limit cut it short. */
export const describeDone = (status: SourceScanStatus): string => {
  const kinds = found(status.source, status.counts);
  const needOwner = status.counts.services_needing_owner;
  const summary =
    kinds.length > 0
      ? i18n.translate('xpack.nightshift.sourceScan.found', {
          defaultMessage: 'Found {found}',
          values: { found: kinds.join(', ') },
        })
      : i18n.translate('xpack.nightshift.sourceScan.foundNothing', {
          defaultMessage: 'Nothing found to suggest',
        });
  return [
    summary,
    needOwner > 0
      ? i18n.translate('xpack.nightshift.sourceScan.needOwner', {
          defaultMessage: '({count} need an owner)',
          values: { count: needOwner },
        })
      : '',
    status.truncated
      ? i18n.translate('xpack.nightshift.sourceScan.truncated', {
          defaultMessage: '· a limit was reached, so there is more to find',
        })
      : '',
  ]
    .filter(Boolean)
    .join(' ');
};

/** Where Review goes: the Suggestions tab of what the source mostly finds, narrowed to it. */
export const reviewPath = (status: SourceScanStatus): string => {
  const params = new URLSearchParams({ view: 'suggestions', source: status.connector_id });
  const base = status.source === 'github' || status.counts.teams === 0 ? SERVICES_PATH : TEAMS_PATH;
  return `${base}?${params.toString()}`;
};

/** The wiki list narrowed to what the source wrote, or undefined when it wrote nothing there. */
export const wikiPath = (status: SourceScanStatus): string | undefined =>
  status.counts.wiki_pages > 0
    ? `/knowledge/wiki?${new URLSearchParams({ source: status.connector_id }).toString()}`
    : undefined;

const SOURCE_LABELS: Readonly<Record<ScanSource, string>> = {
  github: 'GitHub',
  rootly: 'Rootly',
  pagerduty: 'PagerDuty',
  elasticsearch: 'Elasticsearch data',
};

/**
 * Toast / banner name for a scan: the connector's own name when it has one
 * (`my-otel-demo-cluster`), else the scan type ("GitHub", "Elasticsearch data" for the local
 * cluster scan). Never a generic "Data scan" for a remote Elasticsearch connector.
 */
export const sourceLabel = (
  source: ScanSource | Pick<SourceScanStatus, 'source' | 'connector_name'>
): string => {
  if (typeof source === 'string') {
    return SOURCE_LABELS[source];
  }
  const named = source.connector_name?.trim();
  return named || SOURCE_LABELS[source.source];
};

/** "53 teams, 417 services": what a scan found, without a lead-in. Empty when nothing. */
export const countsSummary = (status: SourceScanStatus): string =>
  found(status.source, status.counts).join(', ');

/** "140 services, 23 need an owner" for the finished toast and the Home card. */
export const describeFinishedBrief = (status: SourceScanStatus): string => {
  const needOwner = status.counts.services_needing_owner;
  return [
    countsSummary(status),
    needOwner > 0
      ? i18n.translate('xpack.nightshift.sourceScan.needOwnerBrief', {
          defaultMessage: '{count} need an owner',
          values: { count: needOwner },
        })
      : '',
  ]
    .filter(Boolean)
    .join(', ');
};

/** The wiki list narrowed to the entries one scan wrote (Learned in). */
export const learnedInPath = (scanId: string): string =>
  `/knowledge/wiki?${new URLSearchParams({ learned_in: scanId }).toString()}`;

/**
 * Where "See what we found" goes: the Knowledge wiki narrowed to that scan run. Ownership
 * services and teams appear as Knowledge nodes (with connector sources), so one surface shows
 * what the scan found.
 */
export const foundPath = (status: SourceScanStatus): string =>
  `/knowledge/wiki?${new URLSearchParams({ learned_in: status.scan_id }).toString()}`;

/** A failure the scan reports when the source rejected the key: fixing the connector is the way on. */
export const isCredentialsRejection = (status: Pick<SourceScanStatus, 'error'>): boolean =>
  /check the api key/i.test(status.error ?? '');
