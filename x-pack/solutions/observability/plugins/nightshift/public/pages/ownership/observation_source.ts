/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IconType } from '@elastic/eui';
import {
  NIGHTSHIFT_EVIDENCE_SOURCE,
  normalizeEvidenceSource,
} from '@kbn/nightshift-investigations-plugin/common';
import { i18n } from '@kbn/i18n';

/**
 * Which system an observation or suggestion was seen in. Its `source` is who reported it (often
 * the Nightshift agent), which says nothing about where the evidence came from, so the system is
 * worked out in this order: the evidence source the reporter named, the host of the evidence link,
 * the system the evidence text names, and only then the reporter. Shared by the Evidence tab and
 * the suggestion detail flyout.
 */

export interface ObservationSourceInput {
  /** Who reported it: an agent, an import or an investigation. */
  source: string;
  /** The system the reporter says it read it in (`evidence_source`). */
  evidence_source?: string;
  /** The evidence text; its link and the systems it names are read too. */
  evidence?: string;
  /** The link, when it is not in the text. */
  url?: string;
}

export interface ObservationSource {
  /** A known system's id (`github`, `elasticsearch`...) or the reporter's own name. */
  id: string;
  label: string;
  /** An EUI logo for the systems EUI has one for; the connected sources' helper finds the rest. */
  icon?: IconType;
  /** Set when an agent reported it: "Nightshift agent", shown muted beside the row. */
  viaAgent?: string;
  /** How it was worked out, for tests and for tooltips. */
  origin: 'explicit' | 'url' | 'text' | 'reporter';
}

interface Known {
  label: string;
  icon?: IconType;
}

const KNOWN: Record<string, Known> = {
  github: { label: 'GitHub', icon: 'logoGithub' },
  gitlab: { label: 'GitLab' },
  elasticsearch: { label: 'Elasticsearch', icon: 'logoElasticsearch' },
  rootly: { label: 'Rootly' },
  pagerduty: { label: 'PagerDuty' },
  slack: { label: 'Slack', icon: 'logoSlack' },
  jira: { label: 'Jira' },
  confluence: { label: 'Confluence' },
  opsgenie: { label: 'Opsgenie' },
  datadog: { label: 'Datadog' },
  grafana: { label: 'Grafana' },
  servicenow: { label: 'ServiceNow' },
  backstage: { label: 'Backstage' },
  notion: { label: 'Notion' },
  googledrive: { label: 'Google Drive' },
  // What Nightshift itself did, such as linking two records found by different sources.
  [NIGHTSHIFT_EVIDENCE_SOURCE]: { label: 'Nightshift', icon: 'sparkles' },
};

/** The id of an observation whose system nobody recorded. */
export const NOT_RECORDED_ID = 'unknown';

/** The id of an observation that says nothing but the agent's name. */
export const AGENT_ID = 'nightshift-agent';

export const NIGHTSHIFT_AGENT_LABEL = i18n.translate('xpack.nightshift.observationSource.agent', {
  defaultMessage: 'Nightshift agent',
});

const isKnown = (id: string) => Object.prototype.hasOwnProperty.call(KNOWN, id);

const known = (id: string): Known => (isKnown(id) ? KNOWN[id] : { label: id });

/** The label and logo for a known id, so a source that is already an id looks the same. */
export const knownSource = (id: string): { label: string; icon?: IconType; known: boolean } => ({
  ...known(id),
  known: isKnown(id),
});

const URL_IN_TEXT = /https?:\/\/[^\s)>\]"']+/;

const sourceOfHost = (url: string): string | undefined => {
  let host: string;
  let path = '';
  try {
    const parsed = new URL(url);
    host = parsed.hostname.toLowerCase();
    path = parsed.pathname;
  } catch (error) {
    return undefined;
  }
  const on = (domain: string) => host === domain || host.endsWith(`.${domain}`);
  if (on('github.com') || on('githubusercontent.com')) {
    return 'github';
  }
  if (on('gitlab.com')) {
    return 'gitlab';
  }
  if (on('pagerduty.com')) {
    return 'pagerduty';
  }
  if (on('rootly.com')) {
    return 'rootly';
  }
  if (on('slack.com')) {
    return 'slack';
  }
  if (on('atlassian.net')) {
    return path.startsWith('/wiki') ? 'confluence' : 'jira';
  }
  if (on('opsgenie.com')) {
    return 'opsgenie';
  }
  if (on('datadoghq.com')) {
    return 'datadog';
  }
  if (on('elastic.cloud') || on('elastic-cloud.com') || path.startsWith('/app/')) {
    return 'elasticsearch';
  }
  return undefined;
};

/** Words in the evidence text that name a system; the one named first wins. */
const TEXT_HINTS: Array<[RegExp, string]> = [
  [/elasticsearch|service\.name|es\|ql|\bobservability data\b/i, 'elasticsearch'],
  [/github/i, 'github'],
  [/pager\s?duty/i, 'pagerduty'],
  [/rootly/i, 'rootly'],
  [/slack/i, 'slack'],
];

const sourceOfText = (text: string): string | undefined => {
  const hits = TEXT_HINTS.flatMap(([pattern, id]) => {
    const at = text.search(pattern);
    return at >= 0 ? [{ at, id }] : [];
  });
  return hits.sort((a, b) => a.at - b.at)[0]?.id;
};

const isAgent = (reporter: string) => /agent/i.test(reporter);

/** "pagerduty-import" and "PagerDuty" are both the PagerDuty system. */
const reporterAsSystem = (reporter: string): string | undefined =>
  normalizeEvidenceSource(reporter) ??
  normalizeEvidenceSource(reporter.replace(/[\s_-]*import$/i, '')) ??
  undefined;

export const resolveObservationSource = ({
  source,
  evidence_source: evidenceSource,
  evidence,
  url,
}: ObservationSourceInput): ObservationSource => {
  const reporter = source.trim();
  const viaAgent = isAgent(reporter) ? NIGHTSHIFT_AGENT_LABEL : undefined;
  const found = (id: string, origin: ObservationSource['origin']): ObservationSource => ({
    id,
    ...known(id),
    origin,
    ...(viaAgent ? { viaAgent } : {}),
  });

  if (evidenceSource === NIGHTSHIFT_EVIDENCE_SOURCE) {
    return found(NIGHTSHIFT_EVIDENCE_SOURCE, 'explicit');
  }
  const brand = normalizeEvidenceSource(evidenceSource);
  // Older remote ES scans stamped evidence_source=elasticsearch while the observer was the
  // connector name — prefer that name so Source stays per-connector.
  if (
    brand === 'elasticsearch' &&
    reporter &&
    reporter !== 'Elasticsearch data' &&
    reporter.toLowerCase() !== 'elasticsearch' &&
    !normalizeEvidenceSource(reporter)
  ) {
    return { id: reporter, label: reporter, origin: 'explicit', ...(viaAgent ? { viaAgent } : {}) };
  }
  if (brand) {
    return found(brand, 'explicit');
  }
  // New remote ES stamps: connector name on both source and evidence_source.
  const named = evidenceSource?.trim();
  if (named && named === reporter) {
    return { id: named, label: named, origin: 'explicit' };
  }
  const link = url ?? evidence?.match(URL_IN_TEXT)?.[0];
  const byHost = link ? sourceOfHost(link) : undefined;
  if (byHost) {
    return found(byHost, 'url');
  }
  const byText = evidence ? sourceOfText(evidence) : undefined;
  if (byText) {
    return found(byText, 'text');
  }
  const byReporter = reporterAsSystem(reporter);
  if (byReporter) {
    return { id: byReporter, ...known(byReporter), origin: 'reporter' };
  }
  // The reporter is not a place when it is an agent or a run: that says who or how, never where.
  const hinted = sourceOfText(reporter);
  if (hinted) {
    return found(hinted, 'text');
  }
  const notRecorded = i18n.translate('xpack.nightshift.observationSource.notRecorded', {
    defaultMessage: 'Not recorded',
  });
  if (viaAgent) {
    return { id: AGENT_ID, label: notRecorded, origin: 'reporter', viaAgent };
  }
  // A run ("investigation") or nothing at all is not a place; any other name may be a connector's.
  return !reporter || /investigation|nightshift|scan|chat/i.test(reporter)
    ? { id: NOT_RECORDED_ID, label: notRecorded, origin: 'reporter' }
    : { id: reporter.toLowerCase(), label: reporter, origin: 'reporter' };
};
