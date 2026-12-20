/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, type MouseEvent } from 'react';
import {
  EuiBasicTable,
  EuiLoadingSpinner,
  EuiNotificationBadge,
  EuiPanel,
  EuiSpacer,
  EuiTab,
  EuiTabs,
  EuiText,
  EuiTitle,
  useGeneratedHtmlId,
  type DefaultItemAction,
  type EuiBasicTableColumn,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import type {
  JourneyDirection,
  JourneyNodeRef,
  JourneyProblemPath,
  JourneyTransition,
} from '../../../common/journeys';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, JOURNEYS_EBT_ELEMENTS } from '../../ebt_constants';
import { useFormatters } from '../../hooks/use_formatters';
import { shouldSkipRowClick } from '../../utils/should_skip_row_click';
import {
  BarCell,
  formatStepTime,
  FRUSTRATION_COLUMN,
  JS_ERRORS_COLUMN,
  SESSIONS_COLUMN,
  SHOW_ACTION,
  SHOW_DESCRIPTION,
  StepChips,
} from './journey_insight_cells';
import { JOURNEY_MOVES_TITLE, JourneyMovesTable } from './journey_moves_table';
import type { JourneyMove, JourneyNodeDescription } from './to_journey_chart';
import type { JourneyInsightsTab, JourneyMovesView } from './use_journey_insights_state';

const TITLE = i18n.translate('xpack.digitalExperience.journeys.insights.title', {
  defaultMessage: 'Where to look',
});

const PROBLEM_PATHS_TITLE = i18n.translate('xpack.digitalExperience.journeys.problemPaths.title', {
  defaultMessage: 'Problem paths',
});

const SLOW_STEPS_TITLE = i18n.translate('xpack.digitalExperience.journeys.slowSteps.title', {
  defaultMessage: 'Slowest steps',
});

const LOADING_SIGNALS = i18n.translate('xpack.digitalExperience.journeys.insights.loading', {
  defaultMessage: 'Loading the insights of this journey',
});

const NUMBER_WIDTH = '96px';
const BAR_WIDTH = '200px';
const ACTION_WIDTH = '48px';

const TAB_EBT_ELEMENTS: Record<JourneyInsightsTab, string> = {
  problemPaths: JOURNEYS_EBT_ELEMENTS.PROBLEM_PATHS_TAB,
  slowSteps: JOURNEYS_EBT_ELEMENTS.SLOW_STEPS_TAB,
  moves: JOURNEYS_EBT_ELEMENTS.MOVES_TAB,
};

/**
 * Where to look in a journey, as tabs: the ways from the anchor that the most sessions ran into JS
 * errors or frustration on, the steps the sessions took the longest to get past, and every move
 * of the chart (`JourneyMovesTable`). Each narrows the journey to its sessions. The first two come
 * from the journey's signals, unset while they load or when they failed to.
 */
export function JourneyInsights({
  problemPaths,
  slowTransitions,
  isLoadingSignals,
  moves,
  direction,
  tab,
  onTabChange,
  movesView,
  onMovesViewChange,
  columnTitleOf,
  describe,
  fileName,
  onNarrow,
  onWatchMove,
  onHighlight,
}: {
  problemPaths?: JourneyProblemPath[];
  slowTransitions?: JourneyTransition[];
  isLoadingSignals: boolean;
  moves: JourneyMove[];
  direction: JourneyDirection;
  /** The tab picked; the first with something to show when unset. */
  tab?: JourneyInsightsTab;
  onTabChange: (tab: JourneyInsightsTab) => void;
  movesView: JourneyMovesView;
  onMovesViewChange: (patch: Partial<JourneyMovesView>) => void;
  columnTitleOf: (offset: number) => string;
  /** A node in words, whether or not the journey's columns show it. */
  describe: (node: JourneyNodeRef) => JourneyNodeDescription;
  /** The name of the transitions' CSV file, without its extension. */
  fileName: string;
  onNarrow: (nodes: JourneyNodeRef[]) => void;
  onWatchMove: (move: JourneyMove) => Promise<void>;
  /** The nodes of the row the pointer is on, in time order; `undefined` once it leaves. */
  onHighlight: (nodes: JourneyNodeRef[] | undefined) => void;
}) {
  const { formatNumber, formatKpiPercent } = useFormatters();
  const problemPathsId = useGeneratedHtmlId({ prefix: 'journeyProblemPaths' });
  const slowStepsId = useGeneratedHtmlId({ prefix: 'journeySlowSteps' });
  const movesId = useGeneratedHtmlId({ prefix: 'journeyMoves' });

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
  // A row narrows the journey too, unless the click was on its own action, which does. The pointer
  // on it draws its nodes in the chart.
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
      onMouseEnter: () => onHighlight(nodesOf(item)),
      onMouseLeave: () => onHighlight(undefined),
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
      name: JS_ERRORS_COLUMN,
      width: NUMBER_WIDTH,
      align: 'right',
      render: (share: number) => formatKpiPercent(share),
    },
    {
      field: 'frustration',
      name: FRUSTRATION_COLUMN,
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

  const slowestP75 = Math.max(0, ...(slowTransitions ?? []).map(({ p75Ms }) => p75Ms));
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

  // The insights of the signals have tabs while they load and once they have, not when they failed.
  const hasSignalTabs =
    isLoadingSignals || (problemPaths !== undefined && slowTransitions !== undefined);
  const tabs: Array<{ id: JourneyInsightsTab; htmlId: string; title: string; count?: number }> = [
    ...(hasSignalTabs
      ? [
          {
            id: 'problemPaths' as const,
            htmlId: problemPathsId,
            title: PROBLEM_PATHS_TITLE,
            count: problemPaths?.length,
          },
          {
            id: 'slowSteps' as const,
            htmlId: slowStepsId,
            title: SLOW_STEPS_TITLE,
            count: slowTransitions?.length,
          },
        ]
      : []),
    { id: 'moves', htmlId: movesId, title: JOURNEY_MOVES_TITLE, count: moves.length },
  ];
  // Until one is picked: the problem paths, unless there are none and there are slow steps.
  const preferred: JourneyInsightsTab =
    problemPaths?.length || isLoadingSignals
      ? 'problemPaths'
      : slowTransitions?.length
        ? 'slowSteps'
        : 'moves';
  const selected =
    tabs.find(({ id }) => id === (tab ?? preferred)) ??
    tabs.find(({ id }) => id === preferred) ??
    tabs[tabs.length - 1];

  // The rows of a table go with it, and the pointer with them, so the chart is as it was.
  useEffect(() => () => onHighlight(undefined), [selected.id, onHighlight]);

  const description = {
    problemPaths: i18n.translate('xpack.digitalExperience.journeys.problemPaths.description', {
      defaultMessage:
        'The ways from the step that the most sessions hit JS errors or frustration on. Click one to show its sessions in the journey.',
    }),
    slowSteps: i18n.translate('xpack.digitalExperience.journeys.slowSteps.description', {
      defaultMessage:
        'How long sessions took from one step to the next, the slowest first. Click one to show its sessions in the journey.',
    }),
    moves: i18n.translate('xpack.digitalExperience.journeys.moves.description', {
      defaultMessage:
        'Every move between two steps of the chart, with how long it took, what its sessions hit on the step they left and how many went back. Sort by a column to find the slowest or most troubled, point at one to find it in the chart, and click one to show its sessions in the journey.',
    }),
  }[selected.id];

  const renderTable = () => {
    if (selected.id === 'problemPaths') {
      return (
        <EuiBasicTable<JourneyProblemPath>
          tableCaption={PROBLEM_PATHS_TITLE}
          items={problemPaths ?? []}
          columns={pathColumns}
          loading={isLoadingSignals}
          rowProps={narrowingRow<JourneyProblemPath>(
            ({ nodes }) => nodes,
            JOURNEYS_EBT_ELEMENTS.PROBLEM_PATH_ROW,
            'digitalExperienceJourneysProblemPathRow'
          )}
          tableLayout="fixed"
          noItemsMessage={
            isLoadingSignals
              ? LOADING_SIGNALS
              : i18n.translate('xpack.digitalExperience.journeys.problemPaths.empty', {
                  defaultMessage: 'No path stands out with JS errors or frustration.',
                })
          }
          data-test-subj="digitalExperienceJourneysProblemPaths"
        />
      );
    }
    if (selected.id === 'slowSteps') {
      return (
        <EuiBasicTable<JourneyTransition>
          tableCaption={SLOW_STEPS_TITLE}
          items={slowTransitions ?? []}
          columns={transitionColumns}
          loading={isLoadingSignals}
          rowProps={narrowingRow<JourneyTransition>(
            ({ source, target }) => [source, target],
            JOURNEYS_EBT_ELEMENTS.SLOW_STEP_ROW,
            'digitalExperienceJourneysSlowStepRow'
          )}
          tableLayout="fixed"
          noItemsMessage={
            isLoadingSignals
              ? LOADING_SIGNALS
              : i18n.translate('xpack.digitalExperience.journeys.slowSteps.empty', {
                  defaultMessage: 'Not enough sessions to time the steps.',
                })
          }
          data-test-subj="digitalExperienceJourneysSlowSteps"
        />
      );
    }
    return (
      <JourneyMovesTable
        moves={moves}
        direction={direction}
        view={movesView}
        onViewChange={onMovesViewChange}
        columnTitleOf={columnTitleOf}
        describe={describe}
        fileName={fileName}
        onNarrow={onNarrow}
        onWatch={onWatchMove}
        onHighlight={onHighlight}
      />
    );
  };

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
            onClick={() => onTabChange(id)}
            append={
              count === undefined ? (
                <EuiLoadingSpinner size="s" aria-label={LOADING_SIGNALS} />
              ) : (
                <EuiNotificationBadge color="subdued" size="s">
                  {count}
                </EuiNotificationBadge>
              )
            }
            data-test-subj={`digitalExperienceJourneysInsightsTab-${id}`}
            {...getEbtProps({
              action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SELECT_TAB,
              element: TAB_EBT_ELEMENTS[id],
            })}
          >
            {title}
          </EuiTab>
        ))}
      </EuiTabs>
      <EuiSpacer size="s" />
      <div role="tabpanel" id={`${selected.htmlId}-panel`} aria-labelledby={selected.htmlId}>
        <EuiText size="xs" color="subdued">
          <p>{description}</p>
        </EuiText>
        <EuiSpacer size="s" />
        {renderTable()}
      </div>
    </EuiPanel>
  );
}
