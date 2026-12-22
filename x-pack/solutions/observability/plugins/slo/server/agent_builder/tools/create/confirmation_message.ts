/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { z } from '@kbn/zod/v4';
import {
  BUDGETING_METHOD_OCCURRENCES,
  BUDGETING_METHOD_TIMESLICES,
  toDurationLabel,
  toIndicatorTypeLabel,
} from '../../../../common/labels';
import type { sloCreateWireSchema } from '../wire_schema';

type SloCreateToolParams = z.infer<typeof sloCreateWireSchema>;

// The params come from the LLM: escape them so they render as text, never as markdown.
const escapeMarkdown = (text: string): string => text.replace(/[\\`*_{}[\]()#+\-.!|<>~=]/g, '\\$&');

const inlineCode = (text: string): string => {
  const longestBacktickRun = Math.max(0, ...(text.match(/`+/g) ?? []).map(({ length }) => length));
  const fence = '`'.repeat(longestBacktickRun + 1);
  return `${fence} ${text} ${fence}`;
};

const toPercent = (ratio: number): string => `${parseFloat((ratio * 100).toFixed(3))}%`;

const toSafeDurationLabel = (duration: string): string => {
  try {
    return toDurationLabel(duration);
  } catch {
    return inlineCode(duration);
  }
};

const toQueryText = (query: unknown): string | undefined => {
  if (typeof query === 'string') {
    return query.trim() || undefined;
  }
  if (query && typeof query === 'object' && 'kqlQuery' in query) {
    return toQueryText(query.kqlQuery);
  }
  return undefined;
};

const line = (label: string, value: string): string => `- **${label}:** ${value}`;

const LABELS = {
  indicator: i18n.translate('xpack.slo.agentBuilder.tools.create.confirmation.indicator', {
    defaultMessage: 'Indicator',
  }),
  index: i18n.translate('xpack.slo.agentBuilder.tools.create.confirmation.index', {
    defaultMessage: 'Index',
  }),
  service: i18n.translate('xpack.slo.agentBuilder.tools.create.confirmation.service', {
    defaultMessage: 'Service',
  }),
  goodEvents: i18n.translate('xpack.slo.agentBuilder.tools.create.confirmation.goodEvents', {
    defaultMessage: 'Good events',
  }),
  totalEvents: i18n.translate('xpack.slo.agentBuilder.tools.create.confirmation.totalEvents', {
    defaultMessage: 'Total events',
  }),
  allEvents: i18n.translate('xpack.slo.agentBuilder.tools.create.confirmation.allEvents', {
    defaultMessage: 'All events',
  }),
  filter: i18n.translate('xpack.slo.agentBuilder.tools.create.confirmation.filter', {
    defaultMessage: 'Filter',
  }),
  objective: i18n.translate('xpack.slo.agentBuilder.tools.create.confirmation.objective', {
    defaultMessage: 'Objective',
  }),
  timeWindow: i18n.translate('xpack.slo.agentBuilder.tools.create.confirmation.timeWindow', {
    defaultMessage: 'Time window',
  }),
  budgetingMethod: i18n.translate(
    'xpack.slo.agentBuilder.tools.create.confirmation.budgetingMethod',
    { defaultMessage: 'Budgeting method' }
  ),
  groupBy: i18n.translate('xpack.slo.agentBuilder.tools.create.confirmation.groupBy', {
    defaultMessage: 'Group by',
  }),
  tags: i18n.translate('xpack.slo.agentBuilder.tools.create.confirmation.tags', {
    defaultMessage: 'Tags',
  }),
};

const getIndicatorLines = ({ indicator }: SloCreateToolParams): string[] => {
  const params: Record<string, unknown> = indicator.params;
  const lines = [line(LABELS.indicator, toIndicatorTypeLabel(indicator.type))];

  if (typeof params.service === 'string') {
    lines.push(line(LABELS.service, inlineCode(params.service)));
  }
  if (typeof params.index === 'string') {
    lines.push(line(LABELS.index, inlineCode(params.index)));
  }
  if (indicator.type === 'sli.kql.custom') {
    const good = toQueryText(params.good);
    const total = toQueryText(params.total);
    if (good) {
      lines.push(line(LABELS.goodEvents, inlineCode(good)));
    }
    lines.push(line(LABELS.totalEvents, total ? inlineCode(total) : LABELS.allEvents));
  }
  const filter = toQueryText(params.filter);
  if (filter) {
    lines.push(line(LABELS.filter, inlineCode(filter)));
  }
  return lines;
};

const getTimeWindowLabel = ({ timeWindow }: SloCreateToolParams): string => {
  const duration = toSafeDurationLabel(timeWindow.duration);
  return timeWindow.type === 'rolling'
    ? i18n.translate('xpack.slo.agentBuilder.tools.create.confirmation.rollingTimeWindow', {
        defaultMessage: '{duration} rolling',
        values: { duration },
      })
    : i18n.translate('xpack.slo.agentBuilder.tools.create.confirmation.calendarAlignedTimeWindow', {
        defaultMessage: '{duration} calendar aligned',
        values: { duration },
      });
};

const getBudgetingMethodLabel = ({ budgetingMethod, objective }: SloCreateToolParams): string => {
  if (budgetingMethod === 'occurrences') {
    return BUDGETING_METHOD_OCCURRENCES;
  }
  const { timesliceTarget, timesliceWindow } = objective;
  if (timesliceTarget === undefined || timesliceWindow === undefined) {
    return BUDGETING_METHOD_TIMESLICES;
  }
  return i18n.translate('xpack.slo.agentBuilder.tools.create.confirmation.timeslices', {
    defaultMessage: '{method} of {window}, {target} good per slice',
    values: {
      method: BUDGETING_METHOD_TIMESLICES,
      target: toPercent(timesliceTarget),
      window: toSafeDurationLabel(timesliceWindow),
    },
  });
};

/**
 * Builds the markdown body of the create confirmation card from the SLO definition the agent sent.
 */
export const getCreateConfirmationMessage = (params: SloCreateToolParams): string => {
  const groupBy = [params.groupBy ?? []].flat().filter((field) => field !== '*');
  const tags = params.tags ?? [];

  const lines = [
    ...getIndicatorLines(params),
    line(LABELS.objective, toPercent(params.objective.target)),
    line(LABELS.timeWindow, getTimeWindowLabel(params)),
    line(LABELS.budgetingMethod, getBudgetingMethodLabel(params)),
    ...(groupBy.length > 0 ? [line(LABELS.groupBy, groupBy.map(inlineCode).join(', '))] : []),
    ...(tags.length > 0 ? [line(LABELS.tags, tags.map(inlineCode).join(', '))] : []),
  ];

  const description = params.description.trim();
  return [
    `**${escapeMarkdown(params.name)}**`,
    ...(description ? [escapeMarkdown(description)] : []),
    lines.join('\n'),
  ].join('\n\n');
};
