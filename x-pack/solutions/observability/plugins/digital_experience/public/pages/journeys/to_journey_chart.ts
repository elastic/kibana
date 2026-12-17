/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type {
  ApplicationJourneyResponse,
  JourneyBoundary,
  JourneyDirection,
  JourneyNodeData,
  JourneyStepType,
} from '../../../common/journeys';
import type {
  JourneyColumn,
  JourneyLink,
  JourneyNode,
} from '../../components/journey_chart/journey_layout';

/** What a step is, in words, as a card names its kind. */
export const JOURNEY_STEP_KINDS: Record<JourneyStepType, string> = {
  page: i18n.translate('xpack.digitalExperience.journeys.kind.page', {
    defaultMessage: 'Viewed page',
  }),
  click: i18n.translate('xpack.digitalExperience.journeys.kind.click', {
    defaultMessage: 'Clicked',
  }),
  action: i18n.translate('xpack.digitalExperience.journeys.kind.action', {
    defaultMessage: 'Action',
  }),
};

const OTHER_STEPS_KIND = i18n.translate('xpack.digitalExperience.journeys.kind.other', {
  defaultMessage: 'Other steps',
});

/** What a boundary node is, and what it says, as a card shows them. */
export const JOURNEY_BOUNDARY_LABELS: Record<JourneyBoundary, { kind: string; label: string }> = {
  exit: {
    kind: i18n.translate('xpack.digitalExperience.journeys.kind.exit', { defaultMessage: 'Exit' }),
    label: i18n.translate('xpack.digitalExperience.journeys.exitLabel', {
      defaultMessage: 'Session ended',
    }),
  },
  entry: {
    kind: i18n.translate('xpack.digitalExperience.journeys.kind.entry', {
      defaultMessage: 'Entry',
    }),
    label: i18n.translate('xpack.digitalExperience.journeys.entryLabel', {
      defaultMessage: 'Session started',
    }),
  },
};

/** The title of the column `offset` steps from the anchor. */
export const journeyColumnTitle = (
  offset: number,
  { direction, hasAnchor }: { direction: JourneyDirection; hasAnchor: boolean }
): string => {
  if (offset > 0) {
    return i18n.translate('xpack.digitalExperience.journeys.column.after', {
      defaultMessage: '{count, plural, one {# step after} other {# steps after}}',
      values: { count: offset },
    });
  }
  if (offset < 0) {
    return i18n.translate('xpack.digitalExperience.journeys.column.before', {
      defaultMessage: '{count, plural, one {# step before} other {# steps before}}',
      values: { count: -offset },
    });
  }
  if (direction === 'startsWith') {
    return hasAnchor
      ? i18n.translate('xpack.digitalExperience.journeys.column.start', {
          defaultMessage: 'Start',
        })
      : i18n.translate('xpack.digitalExperience.journeys.column.entry', {
          defaultMessage: 'Entry page',
        });
  }
  return hasAnchor
    ? i18n.translate('xpack.digitalExperience.journeys.column.end', { defaultMessage: 'End' })
    : i18n.translate('xpack.digitalExperience.journeys.column.exit', {
        defaultMessage: 'Exit page',
      });
};

const toNode = ({ id, step, sessions, otherSteps = 0, boundary }: JourneyNodeData): JourneyNode => {
  if (step) {
    return {
      id,
      type: step.type,
      kind: JOURNEY_STEP_KINDS[step.type],
      label: step.key,
      value: sessions,
    };
  }
  if (boundary) {
    return { id, ...JOURNEY_BOUNDARY_LABELS[boundary], value: sessions, boundary };
  }
  return {
    id,
    kind: OTHER_STEPS_KIND,
    label: i18n.translate('xpack.digitalExperience.journeys.otherSteps', {
      defaultMessage: '{count, plural, one {# more step} other {# more steps}}',
      values: { count: otherSteps },
    }),
    value: sessions,
    isOther: true,
  };
};

const columnIdOf = (index: number) => `column-${index}`;

/** A journey of the route as the chart takes it: its columns with their titles, and its links. */
export const toJourneyChart = (
  { columns, links }: Pick<ApplicationJourneyResponse, 'columns' | 'links'>,
  options: { direction: JourneyDirection; hasAnchor: boolean }
): { columns: JourneyColumn[]; links: JourneyLink[] } => ({
  columns: columns.map(({ offset, sessions, nodes }, index) => ({
    id: columnIdOf(index),
    isAnchor: offset === 0,
    title: journeyColumnTitle(offset, options),
    value: sessions,
    nodes: nodes.map(toNode),
  })),
  links: links.map(({ sourceColumn, source, targetColumn, target, sessions }) => ({
    sourceColumn: columnIdOf(sourceColumn),
    source,
    targetColumn: columnIdOf(targetColumn),
    target,
    value: sessions,
  })),
});
