/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState, type MouseEvent } from 'react';
import {
  EuiBasicTable,
  EuiFieldSearch,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiInMemoryTable,
  EuiLoadingSpinner,
  EuiNotificationBadge,
  EuiPanel,
  EuiSpacer,
  EuiSwitch,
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
import {
  JOURNEY_EXIT_NODE_ID,
  type JourneyDirection,
  type JourneyNodeRef,
  type JourneyProblemPath,
  type JourneyTransition,
} from '../../../common/journeys';
import { ShareBar } from '../../components/bar_list';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, JOURNEYS_EBT_ELEMENTS } from '../../ebt_constants';
import { useFormatters } from '../../hooks/use_formatters';
import { formatDurationMs } from '../../utils/format_duration';
import { shouldSkipRowClick } from '../../utils/should_skip_row_click';
import { JourneyStepChip } from './journey_step_chip';
import { isBoundaryMove, type JourneyMove, type JourneyNodeDescription } from './to_journey_chart';

const TITLE = i18n.translate('xpack.digitalExperience.journeys.insights.title', {
  defaultMessage: 'Where to look',
});

const PROBLEM_PATHS_TITLE = i18n.translate('xpack.digitalExperience.journeys.problemPaths.title', {
  defaultMessage: 'Problem paths',
});

const SLOW_STEPS_TITLE = i18n.translate('xpack.digitalExperience.journeys.slowSteps.title', {
  defaultMessage: 'Slowest steps',
});

const MOVES_TITLE = i18n.translate('xpack.digitalExperience.journeys.moves.title', {
  defaultMessage: 'Transitions',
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

const LOADING_SIGNALS = i18n.translate('xpack.digitalExperience.journeys.insights.loading', {
  defaultMessage: 'Loading the insights of this journey',
});

const MINUTE_MS = 60_000;

const NUMBER_WIDTH = '96px';
const BAR_WIDTH = '200px';
const ACTION_WIDTH = '48px';
const COLUMNS_WIDTH = '216px';

const MOVES_PAGE_SIZES = [10, 25, 50];

/** A time between steps: in seconds under a minute (in milliseconds under one), else in minutes. */
export const formatStepTime = (ms: number): string =>
  ms < MINUTE_MS
    ? formatDurationMs(ms)
    : i18n.translate('xpack.digitalExperience.journeys.insights.minutes', {
        defaultMessage: '{value, number, ::.0} min',
        values: { value: ms / MINUTE_MS },
      });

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
            <JourneyStepChip description={describe(node)} />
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

type InsightsTab = 'problemPaths' | 'slowSteps' | 'moves';

const TAB_EBT_ELEMENTS: Record<InsightsTab, string> = {
  problemPaths: JOURNEYS_EBT_ELEMENTS.PROBLEM_PATHS_TAB,
  slowSteps: JOURNEYS_EBT_ELEMENTS.SLOW_STEPS_TAB,
  moves: JOURNEYS_EBT_ELEMENTS.MOVES_TAB,
};

/** The moves of `moves` that touch a step whose name has `search`, and only boundary ones with `boundaryOnly`. */
export const filterJourneyMoves = (
  moves: readonly JourneyMove[],
  {
    search,
    boundaryOnly,
    describe,
  }: {
    search: string;
    boundaryOnly: boolean;
    describe: (node: JourneyNodeRef) => JourneyNodeDescription;
  }
): JourneyMove[] => {
  const text = search.trim().toLowerCase();
  return moves.filter(
    (move) =>
      (!boundaryOnly || isBoundaryMove(move)) &&
      (text === '' ||
        [move.source, move.target].some((node) => describe(node).name.toLowerCase().includes(text)))
  );
};

/**
 * Where to look in a journey, as tabs: the ways from the anchor that the most sessions ran into JS
 * errors or frustration on, the steps the sessions took the longest to get past, and every move
 * of the chart. Each narrows the journey to its sessions. The first two come from the journey's
 * signals, unset while they load or when they failed to.
 */
export function JourneyInsights({
  problemPaths,
  slowTransitions,
  isLoadingSignals,
  moves,
  direction,
  columnTitleOf,
  describe,
  onNarrow,
}: {
  problemPaths?: JourneyProblemPath[];
  slowTransitions?: JourneyTransition[];
  isLoadingSignals: boolean;
  moves: JourneyMove[];
  direction: JourneyDirection;
  columnTitleOf: (offset: number) => string;
  /** A node in words, whether or not the journey's columns show it. */
  describe: (node: JourneyNodeRef) => JourneyNodeDescription;
  onNarrow: (nodes: JourneyNodeRef[]) => void;
}) {
  const { formatNumber, formatKpiPercent } = useFormatters();
  const [picked, setPicked] = useState<InsightsTab>();
  const [search, setSearch] = useState('');
  const [boundaryOnly, setBoundaryOnly] = useState(false);
  const problemPathsId = useGeneratedHtmlId({ prefix: 'journeyProblemPaths' });
  const slowStepsId = useGeneratedHtmlId({ prefix: 'journeySlowSteps' });
  const movesId = useGeneratedHtmlId({ prefix: 'journeyMoves' });
  const forward = direction === 'startsWith';
  const shownMoves = useMemo(
    () => filterJourneyMoves(moves, { search, boundaryOnly, describe }),
    [moves, search, boundaryOnly, describe]
  );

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

  const moveColumns: Array<EuiBasicTableColumn<JourneyMove>> = [
    {
      field: 'target',
      name: i18n.translate('xpack.digitalExperience.journeys.moves.columns', {
        defaultMessage: 'Columns',
      }),
      width: COLUMNS_WIDTH,
      // The two columns of the chart the move goes between, by their titles.
      render: (target: JourneyNodeRef, { source }: JourneyMove) => (
        <EuiText size="xs" color="subdued">
          {i18n.translate('xpack.digitalExperience.journeys.moves.columnsValue', {
            defaultMessage: '{from} → {to}',
            values: { from: columnTitleOf(source.offset), to: columnTitleOf(target.offset) },
          })}
        </EuiText>
      ),
    },
    {
      field: 'source',
      name: i18n.translate('xpack.digitalExperience.journeys.moves.move', {
        defaultMessage: 'From, to',
      }),
      render: (source: JourneyNodeRef, { target }: JourneyMove) => (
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
      field: 'stepSessions',
      name: forward
        ? i18n.translate('xpack.digitalExperience.journeys.moves.shareFrom', {
            defaultMessage: 'Of those on the step before',
          })
        : i18n.translate('xpack.digitalExperience.journeys.moves.shareTo', {
            defaultMessage: 'Of those on the step after',
          }),
      width: BAR_WIDTH,
      render: (stepSessions: number, { sessions, target }: JourneyMove) => {
        const text = formatKpiPercent(stepSessions > 0 ? sessions / stepSessions : 0);
        return (
          <BarCell
            text={text}
            value={sessions}
            total={stepSessions}
            color={target.id === JOURNEY_EXIT_NODE_ID ? 'danger' : 'primary'}
            label={text}
          />
        );
      },
    },
    {
      width: ACTION_WIDTH,
      actions: [
        showAction<JourneyMove>(
          ({ source, target }) => [source, target],
          'digitalExperienceJourneysMoveShow'
        ),
      ],
    },
  ];

  // The insights of the signals have tabs while they load and once they have, not when they failed.
  const hasSignalTabs =
    isLoadingSignals || (problemPaths !== undefined && slowTransitions !== undefined);
  const tabs: Array<{ id: InsightsTab; htmlId: string; title: string; count?: number }> = [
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
    { id: 'moves', htmlId: movesId, title: MOVES_TITLE, count: moves.length },
  ];
  // Until one is picked: the problem paths, unless there are none and there are slow steps.
  const preferred: InsightsTab =
    problemPaths?.length || isLoadingSignals
      ? 'problemPaths'
      : slowTransitions?.length
        ? 'slowSteps'
        : 'moves';
  const selected =
    tabs.find(({ id }) => id === (picked ?? preferred)) ??
    tabs.find(({ id }) => id === preferred) ??
    tabs[tabs.length - 1];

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
        'Every move between two steps of the chart, the busiest first at each step. Click one to show its sessions in the journey.',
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
      <>
        <EuiFlexGroup gutterSize="m" alignItems="center" responsive={false}>
          <EuiFlexItem>
            <EuiFieldSearch
              compressed
              fullWidth
              isClearable
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={i18n.translate('xpack.digitalExperience.journeys.moves.search', {
                defaultMessage: 'Filter by page, element or action',
              })}
              aria-label={i18n.translate('xpack.digitalExperience.journeys.moves.searchLabel', {
                defaultMessage: 'Filter the transitions by step',
              })}
              data-test-subj="digitalExperienceJourneysMovesSearch"
            />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiSwitch
              compressed
              checked={boundaryOnly}
              onChange={(event) => setBoundaryOnly(event.target.checked)}
              label={
                forward
                  ? i18n.translate('xpack.digitalExperience.journeys.moves.exitsOnly', {
                      defaultMessage: 'Exits only',
                    })
                  : i18n.translate('xpack.digitalExperience.journeys.moves.entriesOnly', {
                      defaultMessage: 'Entries only',
                    })
              }
              data-test-subj="digitalExperienceJourneysMovesBoundaryOnly"
              {...getEbtProps({
                action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
                element: JOURNEYS_EBT_ELEMENTS.MOVES_BOUNDARY_FILTER,
              })}
            />
          </EuiFlexItem>
        </EuiFlexGroup>
        <EuiSpacer size="s" />
        <EuiInMemoryTable<JourneyMove>
          tableCaption={MOVES_TITLE}
          items={shownMoves}
          columns={moveColumns}
          pagination={{ initialPageSize: MOVES_PAGE_SIZES[0], pageSizeOptions: MOVES_PAGE_SIZES }}
          rowProps={narrowingRow<JourneyMove>(
            ({ source, target }) => [source, target],
            JOURNEYS_EBT_ELEMENTS.MOVE_ROW,
            'digitalExperienceJourneysMoveRow'
          )}
          tableLayout="fixed"
          noItemsMessage={i18n.translate('xpack.digitalExperience.journeys.moves.empty', {
            defaultMessage: 'No transition matches.',
          })}
          data-test-subj="digitalExperienceJourneysMoves"
        />
      </>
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
            onClick={() => setPicked(id)}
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
