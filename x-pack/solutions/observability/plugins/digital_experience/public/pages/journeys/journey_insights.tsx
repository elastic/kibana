/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState, type MouseEvent } from 'react';
import {
  EuiBadge,
  EuiBasicTable,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiNotificationBadge,
  EuiPanel,
  EuiScreenReaderOnly,
  EuiSpacer,
  EuiTab,
  EuiTabs,
  EuiText,
  EuiTitle,
  useEuiTheme,
  useGeneratedHtmlId,
  type DefaultItemAction,
  type EuiBasicTableColumn,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import type {
  JourneyNodeRef,
  JourneyProblemPath,
  JourneyTransition,
} from '../../../common/journeys';
import { ShareBar } from '../../components/bar_list';
import { getJourneyKindColor } from '../../components/journey_chart/journey_colors';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, JOURNEYS_EBT_ELEMENTS } from '../../ebt_constants';
import { useFormatters } from '../../hooks/use_formatters';
import { formatDurationMs } from '../../utils/format_duration';
import { shouldSkipRowClick } from '../../utils/should_skip_row_click';
import type { JourneyNodeDescription } from './to_journey_chart';

const TITLE = i18n.translate('xpack.digitalExperience.journeys.insights.title', {
  defaultMessage: 'Where to look',
});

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

const MINUTE_MS = 60_000;

const NUMBER_WIDTH = '96px';
const BAR_WIDTH = '200px';
const ACTION_WIDTH = '48px';

/** A time between steps: in seconds under a minute (in milliseconds under one), else in minutes. */
export const formatStepTime = (ms: number): string =>
  ms < MINUTE_MS
    ? formatDurationMs(ms)
    : i18n.translate('xpack.digitalExperience.journeys.insights.minutes', {
        defaultMessage: '{value, number, ::.0} min',
        values: { value: ms / MINUTE_MS },
      });

/** A step as a chip: its name, after a dot of the color the chart gives its kind. */
function StepChip({ description }: { description: JourneyNodeDescription }) {
  const theme = useEuiTheme();
  const { kind, name, kindLabel } = description;
  const isBoundary = kind === 'exit' || kind === 'entry';
  return (
    <EuiBadge
      color="hollow"
      title={isBoundary ? name : `${kindLabel}: ${name}`}
      css={{ maxWidth: 280 }}
      data-test-subj="digitalExperienceJourneysInsightStep"
    >
      <EuiIcon
        type="dot"
        size="s"
        color={getJourneyKindColor(kind, theme)}
        css={{ marginRight: theme.euiTheme.size.xs }}
        aria-hidden={true}
      />
      {!isBoundary && (
        <EuiScreenReaderOnly>
          <span>{`${kindLabel}: `}</span>
        </EuiScreenReaderOnly>
      )}
      {name}
    </EuiBadge>
  );
}

/** Steps as chips in time order, an arrow between each and the next. */
function StepChips({
  nodes,
  describe,
}: {
  nodes: JourneyNodeRef[];
  describe: (node: JourneyNodeRef) => JourneyNodeDescription;
}) {
  return (
    <EuiFlexGroup gutterSize="xs" alignItems="center" wrap responsive={false}>
      {nodes.map((node, index) => (
        <React.Fragment key={`${node.offset}:${node.id}`}>
          {index > 0 && (
            <EuiFlexItem grow={false}>
              <EuiIcon type="chevronSingleRight" size="s" color="subdued" aria-hidden={true} />
            </EuiFlexItem>
          )}
          <EuiFlexItem grow={false} css={{ minWidth: 0 }}>
            <StepChip description={describe(node)} />
          </EuiFlexItem>
        </React.Fragment>
      ))}
    </EuiFlexGroup>
  );
}

/** A value in words over a bar of its share of `total`. */
function BarCell({
  text,
  value,
  total,
  color,
  label,
}: {
  text: string;
  value: number;
  total: number;
  color: string;
  label: string;
}) {
  return (
    <EuiFlexGroup direction="column" gutterSize="xs" css={{ width: '100%' }}>
      <EuiText size="xs">{text}</EuiText>
      <ShareBar value={value} total={total} color={color} label={label} />
    </EuiFlexGroup>
  );
}

type InsightsTab = 'problemPaths' | 'slowSteps';

/**
 * Where to look in a journey, as tabs: the ways from the anchor that the most sessions ran into JS
 * errors or frustration on, and the steps the sessions took the longest to get past. Each narrows
 * the journey to its sessions.
 */
export function JourneyInsights({
  problemPaths,
  slowTransitions,
  describe,
  onNarrow,
}: {
  problemPaths: JourneyProblemPath[];
  slowTransitions: JourneyTransition[];
  /** A node in words, whether or not the journey's columns show it. */
  describe: (node: JourneyNodeRef) => JourneyNodeDescription;
  onNarrow: (nodes: JourneyNodeRef[]) => void;
}) {
  const { formatNumber, formatKpiPercent } = useFormatters();
  const [tab, setTab] = useState<InsightsTab>(
    problemPaths.length > 0 || slowTransitions.length === 0 ? 'problemPaths' : 'slowSteps'
  );
  const problemPathsId = useGeneratedHtmlId({ prefix: 'journeyProblemPaths' });
  const slowStepsId = useGeneratedHtmlId({ prefix: 'journeySlowSteps' });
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
  // A row narrows the journey too, unless the click was on its own action, which does.
  const narrowingRow =
    <T extends object>(
      nodesOf: (item: T) => JourneyNodeRef[],
      element: string,
      dataTestSubj: string
    ) =>
    (item: T) => ({
      onClick: (event: MouseEvent<HTMLElement>) => {
        if (!shouldSkipRowClick(event)) {
          onNarrow(nodesOf(item));
        }
      },
      css: { cursor: 'pointer' },
      'data-test-subj': dataTestSubj,
      ...getEbtProps({ action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER, element }),
    });

  const pathColumns: Array<EuiBasicTableColumn<JourneyProblemPath>> = [
    {
      field: 'nodes',
      name: i18n.translate('xpack.digitalExperience.journeys.problemPaths.path', {
        defaultMessage: 'Path',
      }),
      render: (nodes: JourneyNodeRef[]) => <StepChips nodes={nodes} describe={describe} />,
    },
    {
      field: 'troubledSessions',
      name: i18n.translate('xpack.digitalExperience.journeys.problemPaths.troubled', {
        defaultMessage: 'Sessions with issues',
      }),
      width: BAR_WIDTH,
      render: (troubled: number, { sessions }: JourneyProblemPath) => {
        const text = i18n.translate('xpack.digitalExperience.journeys.problemPaths.troubledValue', {
          defaultMessage: '{troubled} of {sessions} ({share})',
          values: {
            troubled: formatNumber(troubled),
            sessions: formatNumber(sessions),
            share: formatKpiPercent(troubled / sessions),
          },
        });
        return (
          <BarCell text={text} value={troubled} total={sessions} color="danger" label={text} />
        );
      },
    },
    {
      field: 'jsErrors',
      name: i18n.translate('xpack.digitalExperience.journeys.problemPaths.jsErrors', {
        defaultMessage: 'JS errors',
      }),
      width: NUMBER_WIDTH,
      align: 'right',
      render: (share: number) => formatKpiPercent(share),
    },
    {
      field: 'frustration',
      name: i18n.translate('xpack.digitalExperience.journeys.problemPaths.frustration', {
        defaultMessage: 'Frustration',
      }),
      width: NUMBER_WIDTH,
      align: 'right',
      render: (share: number) => formatKpiPercent(share),
    },
    {
      field: 'p75Ms',
      name: i18n.translate('xpack.digitalExperience.journeys.problemPaths.time', {
        defaultMessage: 'Time (p75)',
      }),
      width: NUMBER_WIDTH,
      align: 'right',
      render: (p75Ms: number | null) => (p75Ms === null ? '-' : formatStepTime(p75Ms)),
    },
    {
      width: ACTION_WIDTH,
      actions: [
        showAction<JourneyProblemPath>(
          ({ nodes }) => nodes,
          'digitalExperienceJourneysProblemPathShow'
        ),
      ],
    },
  ];

  const slowestP75 = Math.max(0, ...slowTransitions.map(({ p75Ms }) => p75Ms));
  const transitionColumns: Array<EuiBasicTableColumn<JourneyTransition>> = [
    {
      field: 'source',
      name: i18n.translate('xpack.digitalExperience.journeys.slowSteps.step', {
        defaultMessage: 'From, to',
      }),
      render: (source: JourneyNodeRef, { target }: JourneyTransition) => (
        <StepChips nodes={[source, target]} describe={describe} />
      ),
    },
    {
      field: 'sessions',
      name: SESSIONS_COLUMN,
      width: NUMBER_WIDTH,
      align: 'right',
      render: (sessions: number) => formatNumber(sessions),
    },
    {
      field: 'medianMs',
      name: i18n.translate('xpack.digitalExperience.journeys.slowSteps.median', {
        defaultMessage: 'Median',
      }),
      width: NUMBER_WIDTH,
      align: 'right',
      render: (ms: number) => formatStepTime(ms),
    },
    {
      field: 'p75Ms',
      name: i18n.translate('xpack.digitalExperience.journeys.slowSteps.p75', {
        defaultMessage: 'p75',
      }),
      width: BAR_WIDTH,
      render: (ms: number) => {
        const text = formatStepTime(ms);
        return <BarCell text={text} value={ms} total={slowestP75} color="warning" label={text} />;
      },
    },
    {
      width: ACTION_WIDTH,
      actions: [
        showAction<JourneyTransition>(
          ({ source, target }) => [source, target],
          'digitalExperienceJourneysSlowStepShow'
        ),
      ],
    },
  ];

  const tabs: Array<{ id: InsightsTab; htmlId: string; title: string; count: number }> = [
    {
      id: 'problemPaths',
      htmlId: problemPathsId,
      title: PROBLEM_PATHS_TITLE,
      count: problemPaths.length,
    },
    {
      id: 'slowSteps',
      htmlId: slowStepsId,
      title: SLOW_STEPS_TITLE,
      count: slowTransitions.length,
    },
  ];
  const selected = tabs.find(({ id }) => id === tab) ?? tabs[0];

  return (
    <EuiPanel hasBorder paddingSize="m" data-test-subj="digitalExperienceJourneysInsights">
      <EuiTitle size="xs">
        <h3>{TITLE}</h3>
      </EuiTitle>
      <EuiTabs size="s">
        {tabs.map(({ id, htmlId, title, count }) => (
          <EuiTab
            key={id}
            id={htmlId}
            aria-controls={`${htmlId}-panel`}
            isSelected={id === selected.id}
            onClick={() => setTab(id)}
            append={
              <EuiNotificationBadge color="subdued" size="s">
                {count}
              </EuiNotificationBadge>
            }
            data-test-subj={`digitalExperienceJourneysInsightsTab-${id}`}
            {...getEbtProps({
              action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SELECT_TAB,
              element:
                id === 'problemPaths'
                  ? JOURNEYS_EBT_ELEMENTS.PROBLEM_PATHS_TAB
                  : JOURNEYS_EBT_ELEMENTS.SLOW_STEPS_TAB,
            })}
          >
            {title}
          </EuiTab>
        ))}
      </EuiTabs>
      <EuiSpacer size="s" />
      <div role="tabpanel" id={`${selected.htmlId}-panel`} aria-labelledby={selected.htmlId}>
        <EuiText size="xs" color="subdued">
          <p>
            {selected.id === 'problemPaths'
              ? i18n.translate('xpack.digitalExperience.journeys.problemPaths.description', {
                  defaultMessage:
                    'The ways from the step that the most sessions hit JS errors or frustration on. Click one to show its sessions in the journey.',
                })
              : i18n.translate('xpack.digitalExperience.journeys.slowSteps.description', {
                  defaultMessage:
                    'How long sessions took from one step to the next, the slowest first. Click one to show its sessions in the journey.',
                })}
          </p>
        </EuiText>
        <EuiSpacer size="s" />
        {selected.id === 'problemPaths' ? (
          <EuiBasicTable<JourneyProblemPath>
            tableCaption={PROBLEM_PATHS_TITLE}
            items={problemPaths}
            columns={pathColumns}
            rowProps={narrowingRow<JourneyProblemPath>(
              ({ nodes }) => nodes,
              JOURNEYS_EBT_ELEMENTS.PROBLEM_PATH_ROW,
              'digitalExperienceJourneysProblemPathRow'
            )}
            tableLayout="fixed"
            noItemsMessage={i18n.translate('xpack.digitalExperience.journeys.problemPaths.empty', {
              defaultMessage: 'No path stands out with JS errors or frustration.',
            })}
            data-test-subj="digitalExperienceJourneysProblemPaths"
          />
        ) : (
          <EuiBasicTable<JourneyTransition>
            tableCaption={SLOW_STEPS_TITLE}
            items={slowTransitions}
            columns={transitionColumns}
            rowProps={narrowingRow<JourneyTransition>(
              ({ source, target }) => [source, target],
              JOURNEYS_EBT_ELEMENTS.SLOW_STEP_ROW,
              'digitalExperienceJourneysSlowStepRow'
            )}
            tableLayout="fixed"
            noItemsMessage={i18n.translate('xpack.digitalExperience.journeys.slowSteps.empty', {
              defaultMessage: 'Not enough sessions to time the steps.',
            })}
            data-test-subj="digitalExperienceJourneysSlowSteps"
          />
        )}
      </div>
    </EuiPanel>
  );
}
