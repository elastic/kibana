/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiBasicTable,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
  type DefaultItemAction,
  type EuiBasicTableColumn,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type {
  JourneyNodeRef,
  JourneyProblemPath,
  JourneyTransition,
} from '../../../common/journeys';
import { useFormatters } from '../../hooks/use_formatters';
import { formatDurationMs } from '../../utils/format_duration';

const PROBLEM_PATHS_TITLE = i18n.translate('xpack.digitalExperience.journeys.problemPaths.title', {
  defaultMessage: 'Problem paths',
});

const SLOW_STEPS_TITLE = i18n.translate('xpack.digitalExperience.journeys.slowSteps.title', {
  defaultMessage: 'Slowest steps',
});

const SESSIONS_COLUMN = i18n.translate('xpack.digitalExperience.journeys.insights.sessions', {
  defaultMessage: 'Sessions',
});

const SHOW_ACTION = i18n.translate('xpack.digitalExperience.journeys.insights.show', {
  defaultMessage: 'Show in the journey',
});

const SHOW_DESCRIPTION = i18n.translate(
  'xpack.digitalExperience.journeys.insights.showDescription',
  { defaultMessage: 'Narrow the journey to these sessions' }
);

const ARROW = ' → ';

const MINUTE_MS = 60_000;

/** A time between steps: in seconds under a minute (in milliseconds under one), else in minutes. */
export const formatStepTime = (ms: number): string =>
  ms < MINUTE_MS
    ? formatDurationMs(ms)
    : i18n.translate('xpack.digitalExperience.journeys.insights.minutes', {
        defaultMessage: '{value, number, ::.0} min',
        values: { value: ms / MINUTE_MS },
      });

/**
 * Where to look in a journey: the ways from the anchor that the most sessions ran into JS errors or
 * frustration on, and the steps the sessions took the longest to get past. Each narrows the
 * journey to its sessions.
 */
export function JourneyInsights({
  problemPaths,
  slowTransitions,
  nameOf,
  onNarrow,
}: {
  problemPaths: JourneyProblemPath[];
  slowTransitions: JourneyTransition[];
  /** A node's name, as its card says it. */
  nameOf: (node: JourneyNodeRef) => string;
  onNarrow: (nodes: JourneyNodeRef[]) => void;
}) {
  const { formatNumber, formatKpiPercent } = useFormatters();
  const showAction = <T extends object>(
    nodesOf: (item: T) => JourneyNodeRef[],
    dataTestSubj: string
  ): DefaultItemAction<T> => ({
    name: SHOW_ACTION,
    description: SHOW_DESCRIPTION,
    type: 'icon',
    icon: 'filter',
    onClick: (item: T) => onNarrow(nodesOf(item)),
    'data-test-subj': dataTestSubj,
  });

  const pathColumns: Array<EuiBasicTableColumn<JourneyProblemPath>> = [
    {
      field: 'nodes',
      name: i18n.translate('xpack.digitalExperience.journeys.problemPaths.path', {
        defaultMessage: 'Path',
      }),
      render: (nodes: JourneyNodeRef[]) => (
        <EuiText size="xs" className="eui-textBreakWord">
          {nodes.map(nameOf).join(ARROW)}
        </EuiText>
      ),
    },
    {
      field: 'troubledSessions',
      name: i18n.translate('xpack.digitalExperience.journeys.problemPaths.troubled', {
        defaultMessage: 'With issues',
      }),
      render: (troubled: number, { sessions }: JourneyProblemPath) =>
        i18n.translate('xpack.digitalExperience.journeys.problemPaths.troubledValue', {
          defaultMessage: '{troubled} of {sessions}',
          values: { troubled: formatNumber(troubled), sessions: formatNumber(sessions) },
        }),
    },
    {
      field: 'jsErrors',
      name: i18n.translate('xpack.digitalExperience.journeys.problemPaths.jsErrors', {
        defaultMessage: 'JS errors',
      }),
      render: (share: number) => formatKpiPercent(share),
    },
    {
      field: 'frustration',
      name: i18n.translate('xpack.digitalExperience.journeys.problemPaths.frustration', {
        defaultMessage: 'Frustration',
      }),
      render: (share: number) => formatKpiPercent(share),
    },
    {
      field: 'p75Ms',
      name: i18n.translate('xpack.digitalExperience.journeys.problemPaths.time', {
        defaultMessage: 'Time (p75)',
      }),
      render: (p75Ms: number | null) => (p75Ms === null ? '-' : formatStepTime(p75Ms)),
    },
    {
      actions: [
        showAction<JourneyProblemPath>(
          ({ nodes }) => nodes,
          'digitalExperienceJourneysProblemPathShow'
        ),
      ],
    },
  ];

  const transitionColumns: Array<EuiBasicTableColumn<JourneyTransition>> = [
    {
      field: 'source',
      name: i18n.translate('xpack.digitalExperience.journeys.slowSteps.step', {
        defaultMessage: 'From, to',
      }),
      render: (source: JourneyNodeRef, { target }: JourneyTransition) => (
        <EuiText size="xs" className="eui-textBreakWord">
          {`${nameOf(source)}${ARROW}${nameOf(target)}`}
        </EuiText>
      ),
    },
    {
      field: 'sessions',
      name: SESSIONS_COLUMN,
      render: (sessions: number) => formatNumber(sessions),
    },
    {
      field: 'medianMs',
      name: i18n.translate('xpack.digitalExperience.journeys.slowSteps.median', {
        defaultMessage: 'Median',
      }),
      render: (ms: number) => formatStepTime(ms),
    },
    {
      field: 'p75Ms',
      name: i18n.translate('xpack.digitalExperience.journeys.slowSteps.p75', {
        defaultMessage: 'p75',
      }),
      render: (ms: number) => formatStepTime(ms),
    },
    {
      actions: [
        showAction<JourneyTransition>(
          ({ source, target }) => [source, target],
          'digitalExperienceJourneysSlowStepShow'
        ),
      ],
    },
  ];

  return (
    <EuiFlexGroup gutterSize="m" data-test-subj="digitalExperienceJourneysInsights">
      <EuiFlexItem>
        <EuiPanel hasBorder paddingSize="m">
          <EuiTitle size="xs">
            <h3>{PROBLEM_PATHS_TITLE}</h3>
          </EuiTitle>
          <EuiText size="xs" color="subdued">
            <p>
              {i18n.translate('xpack.digitalExperience.journeys.problemPaths.description', {
                defaultMessage:
                  'The ways from the step that the most sessions hit JS errors or frustration on.',
              })}
            </p>
          </EuiText>
          <EuiSpacer size="s" />
          <EuiBasicTable<JourneyProblemPath>
            tableCaption={PROBLEM_PATHS_TITLE}
            items={problemPaths}
            columns={pathColumns}
            tableLayout="auto"
            compressed
            noItemsMessage={i18n.translate('xpack.digitalExperience.journeys.problemPaths.empty', {
              defaultMessage: 'No path stands out with JS errors or frustration.',
            })}
            data-test-subj="digitalExperienceJourneysProblemPaths"
          />
        </EuiPanel>
      </EuiFlexItem>
      <EuiFlexItem>
        <EuiPanel hasBorder paddingSize="m">
          <EuiTitle size="xs">
            <h3>{SLOW_STEPS_TITLE}</h3>
          </EuiTitle>
          <EuiText size="xs" color="subdued">
            <p>
              {i18n.translate('xpack.digitalExperience.journeys.slowSteps.description', {
                defaultMessage:
                  'How long sessions took from one step to the next, the slowest first.',
              })}
            </p>
          </EuiText>
          <EuiSpacer size="s" />
          <EuiBasicTable<JourneyTransition>
            tableCaption={SLOW_STEPS_TITLE}
            items={slowTransitions}
            columns={transitionColumns}
            tableLayout="auto"
            compressed
            noItemsMessage={i18n.translate('xpack.digitalExperience.journeys.slowSteps.empty', {
              defaultMessage: 'Not enough sessions to time the steps.',
            })}
            data-test-subj="digitalExperienceJourneysSlowSteps"
          />
        </EuiPanel>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
}
