/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MAX_RULE_TYPE_CONTEXT_LENGTH } from '@kbn/nightshift-investigations-plugin/common';
import type { KQLCustomIndicator } from '@kbn/slo-schema';
import { SLO_BURN_RATE_RULE_TYPE_ID } from '@kbn/rule-data-utils';
import { ALL_VALUE } from '@kbn/slo-schema';
import type { BadEventsEsql } from '../../../common/bad_events/get_bad_events_esql';
import {
  ALERT_ACTION_ID,
  HIGH_PRIORITY_ACTION_ID,
  LOW_PRIORITY_ACTION_ID,
  MEDIUM_PRIORITY_ACTION_ID,
  SUPPRESSED_PRIORITY_ACTION_ID,
} from '../../../common/constants';
import type { Indicator, SLODefinition, Summary } from '../../domain/models';

export interface BurnRateWindowContext {
  actionGroup: string;
  threshold: number;
  long: { name: string; burnRate?: number };
  short: { name: string; burnRate?: number };
  isCurrentActionGroup: boolean;
}

export interface RenderSloContextParams {
  slo: SLODefinition;
  instanceId: string;
  alertRevision?: number;
  ruleName?: string;
  alertStart: string;
  actionGroup: string;
  windows: BurnRateWindowContext[];
  summaryNow?: Summary;
  evidence?: { from: string; to: string; queries: BadEventsEsql };
}

const CLOSING_TAG = '</slo_context>';

type KqlQuery = KQLCustomIndicator['params']['good'];

const ACTION_GROUP_NAMES: Record<string, string> = {
  [ALERT_ACTION_ID]: 'Critical',
  [HIGH_PRIORITY_ACTION_ID]: 'High',
  [MEDIUM_PRIORITY_ACTION_ID]: 'Medium',
  [LOW_PRIORITY_ACTION_ID]: 'Low',
  [SUPPRESSED_PRIORITY_ACTION_ID]: 'Suppressed',
};

const formatNumber = (value: number): string => String(Number(value.toFixed(2)));

const formatBurnRate = (value: number | undefined): string =>
  value === undefined ? 'n/a' : formatNumber(value);

const formatPercent = (ratio: number): string => `${formatNumber(ratio * 100)}%`;

const actionGroupName = (actionGroup: string): string =>
  ACTION_GROUP_NAMES[actionGroup] ?? actionGroup;

const formatQuery = (query: KqlQuery | undefined): string => {
  if (query === undefined) return '(none)';
  if (typeof query === 'string') return query.trim() || '(none)';
  const kql = query.kqlQuery.trim() || '(none)';
  return query.filters.length > 0 ? `${kql} (+${query.filters.length} filters)` : kql;
};

const oneLine = (line: string): string => line.replace(/[\r\n\u0085\u2028\u2029]+/g, ' ');

const indicatorLines = (indicator: Indicator, withDefinition: boolean): string[] => {
  if (!withDefinition) {
    return [`  indicator: ${indicator.type} (definition omitted for length)`];
  }
  if (indicator.type === 'sli.kql.custom') {
    const { index, timestampField, filter, good, total } = indicator.params;
    return [
      `  indicator: ${indicator.type}`,
      `    index: ${index}`,
      `    timestamp field: ${timestampField}`,
      `    query filter: ${formatQuery(filter)}`,
      `    good: ${formatQuery(good)}`,
      `    total: ${formatQuery(total)}`,
    ];
  }
  const { params } = indicator;
  return 'index' in params && typeof params.index === 'string'
    ? [`  indicator: ${indicator.type}`, `    index: ${params.index}`]
    : [`  indicator: ${indicator.type}`];
};

const revisionLine = ({ slo, alertRevision }: RenderSloContextParams): string =>
  alertRevision === undefined || alertRevision === slo.revision
    ? `  revision: ${slo.revision} (unchanged since the alert)`
    : `  revision: ${slo.revision} (changed since the alert, which ran on revision ${alertRevision})`;

const groupByLine = ({ slo, instanceId }: RenderSloContextParams): string => {
  const fields = [slo.groupBy].flat().filter((field) => field !== ALL_VALUE);
  return fields.length > 0
    ? `  group by: ${fields.join(', ')}, instance "${instanceId}"`
    : '  group by: none';
};

const windowLine = ({
  actionGroup,
  threshold,
  long,
  short,
  isCurrentActionGroup,
}: BurnRateWindowContext): string =>
  `    ${actionGroupName(actionGroup)} (threshold ${formatNumber(threshold)}): long ${
    long.name
  } ${formatBurnRate(long.burnRate)}, short ${short.name} ${formatBurnRate(short.burnRate)}${
    isCurrentActionGroup ? ', current action group' : ''
  }`;

const summaryLines = (summary: Summary | undefined): string[] => {
  if (!summary) return ['summary now: unavailable'];
  const { status, sliValue, errorBudget } = summary;
  return [
    'summary now:',
    `  status: ${status}`,
    `  SLI: ${sliValue < 0 ? 'no data' : formatPercent(sliValue)}`,
    `  error budget: ${formatPercent(errorBudget.consumed)} consumed, ${formatPercent(
      errorBudget.remaining
    )} remaining`,
  ];
};

const evidenceLines = (
  { evidence, instanceId }: RenderSloContextParams,
  withSample: boolean
): string[] => {
  if (!evidence) return [];
  const { from, to, queries } = evidence;
  const blocks: Array<[string, string | undefined]> = [
    ['bad_events_sample', withSample ? queries.sample : undefined],
    ['bad_events_over_time', queries.overTime],
    ['bad_events_by_group', queries.byGroup],
  ];
  return [
    `evidence (ES|QL, bad events = total AND NOT good, instance "${instanceId}", ${from} to ${to}):`,
    ...blocks.flatMap(([name, query]) =>
      query === undefined
        ? []
        : [`  ${name}: |`, ...query.split('\n').map((queryLine) => `    ${queryLine}`)]
    ),
  ];
};

const render = (
  params: RenderSloContextParams,
  { withSample, withDefinition }: { withSample: boolean; withDefinition: boolean }
): string => {
  const { slo, ruleName, alertStart, actionGroup, windows, summaryNow } = params;
  const { target } = slo.objective;

  return [
    '<slo_context>',
    'slo:',
    `  id: ${slo.id}`,
    `  name: ${slo.name}`,
    revisionLine(params),
    ...indicatorLines(slo.indicator, withDefinition),
    `  objective: ${formatPercent(target)} (budgeting: ${slo.budgetingMethod}, ${
      slo.timeWindow.type
    } ${slo.timeWindow.duration.format()}), a burn rate of ${formatNumber(
      1 / (1 - target)
    )} means every event is bad`,
    groupByLine(params),
    'alert:',
    `  rule: ${ruleName ?? '(unknown)'} (${SLO_BURN_RATE_RULE_TYPE_ID})`,
    `  started: ${alertStart}`,
    `  action group (now): ${actionGroup} (${actionGroupName(actionGroup)})`,
    `  burn rates at alert start (${alertStart}), not now:`,
    ...windows.map(windowLine),
    ...summaryLines(summaryNow),
    ...evidenceLines(params, withSample),
    CLOSING_TAG,
  ]
    .map(oneLine)
    .join('\n');
};

const RENDER_STEPS = [
  { withSample: true, withDefinition: true },
  { withSample: false, withDefinition: true },
  { withSample: false, withDefinition: false },
] as const;

/** Renders the `<slo_context>` block of an SLO burn rate alert, bounded to the rule type context limit. */
export const renderSloContext = (params: RenderSloContextParams): string => {
  let text = '';
  for (const step of RENDER_STEPS) {
    text = render(params, step);
    if (text.length <= MAX_RULE_TYPE_CONTEXT_LENGTH) return text;
  }
  // Still too long (e.g. long indicator queries in the evidence): cut it, but keep the block closed.
  const closing = `\n${CLOSING_TAG}`;
  return `${text.slice(0, MAX_RULE_TYPE_CONTEXT_LENGTH - closing.length)}${closing}`;
};
