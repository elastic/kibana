/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState, type MouseEvent } from 'react';
import {
  EuiBasicTable,
  EuiButtonIcon,
  EuiFieldNumber,
  EuiFieldSearch,
  EuiFilterButton,
  EuiFilterGroup,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLoadingSpinner,
  EuiSelect,
  EuiSpacer,
  EuiText,
  EuiToolTip,
  type Criteria,
  type DefaultItemAction,
  type EuiBasicTableColumn,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import {
  JOURNEY_EXIT_NODE_ID,
  JOURNEY_SIGNAL_MIN_SESSIONS,
  type JourneyComparison,
  type JourneyDirection,
  type JourneyNodeRef,
  type JourneySignalShares,
} from '../../../common/journeys';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, JOURNEYS_EBT_ELEMENTS } from '../../ebt_constants';
import { useFormatters } from '../../hooks/use_formatters';
import type { JourneyMovesSortField } from '../../utils/journey_url_query';
import { shouldSkipRowClick } from '../../utils/should_skip_row_click';
import {
  BarCell,
  formatStepTime,
  FRUSTRATION_COLUMN,
  JS_ERRORS_COLUMN,
  SESSIONS_COLUMN,
  SHOW_ACTION,
  SHOW_DESCRIPTION,
  SignalShare,
  StepChips,
  WATCH_ACTION,
} from './journey_insight_cells';
import {
  formatShareChange,
  isBoundaryMove,
  JOURNEY_CHANGE_MIN_POINTS,
  JOURNEY_COMPARISON_LABELS,
  type JourneyMove,
  type JourneyNodeDescription,
} from './to_journey_chart';
import type { JourneyMovesView } from './use_journey_insights_state';

export const JOURNEY_MOVES_TITLE = i18n.translate('xpack.digitalExperience.journeys.moves.title', {
  defaultMessage: 'Transitions',
});

const COLUMNS_COLUMN = i18n.translate('xpack.digitalExperience.journeys.moves.columns', {
  defaultMessage: 'Columns',
});

const FROM_TO_COLUMN = i18n.translate('xpack.digitalExperience.journeys.moves.move', {
  defaultMessage: 'From, to',
});

const FROM_COLUMN = i18n.translate('xpack.digitalExperience.journeys.moves.from', {
  defaultMessage: 'From',
});

const TO_COLUMN = i18n.translate('xpack.digitalExperience.journeys.moves.to', {
  defaultMessage: 'To',
});

const SHARE_COLUMN = i18n.translate('xpack.digitalExperience.journeys.moves.share', {
  defaultMessage: 'Share',
});

const TIME_COLUMN = i18n.translate('xpack.digitalExperience.journeys.moves.time', {
  defaultMessage: 'Median time',
});

const SHARE_BEFORE_COLUMN = i18n.translate('xpack.digitalExperience.journeys.moves.shareBefore', {
  defaultMessage: 'Share before',
});

const CHANGE_COLUMN = i18n.translate('xpack.digitalExperience.journeys.moves.change', {
  defaultMessage: 'Change',
});

const NO_STEP_BEFORE = i18n.translate('xpack.digitalExperience.journeys.moves.noStepBefore', {
  defaultMessage: 'No sessions were on this step in the range compared with.',
});

const WENT_BACK_COLUMN = i18n.translate('xpack.digitalExperience.journeys.moves.wentBack', {
  defaultMessage: 'Went back',
});

const P75_COLUMN = i18n.translate('xpack.digitalExperience.journeys.moves.p75', {
  defaultMessage: 'p75 time',
});

const LOADING_SIGNALS = i18n.translate('xpack.digitalExperience.journeys.moves.loadingSignals', {
  defaultMessage: 'Loading the time and issues of this transition',
});

const SIGNALS_FAILED = i18n.translate('xpack.digitalExperience.journeys.moves.signalsFailed', {
  defaultMessage: 'The time and issues of the journey could not be loaded.',
});

const NO_TIME_AT_BOUNDARY = i18n.translate(
  'xpack.digitalExperience.journeys.moves.noTimeAtBoundary',
  { defaultMessage: 'No time: the sessions ended, or started, here.' }
);

const TOO_FEW_TIMED = i18n.translate('xpack.digitalExperience.journeys.moves.tooFewTimed', {
  defaultMessage: 'Fewer than {min} sessions made this transition, too few to time it.',
  values: { min: JOURNEY_SIGNAL_MIN_SESSIONS },
});

const TOO_FEW_READ = i18n.translate('xpack.digitalExperience.journeys.moves.tooFewRead', {
  defaultMessage:
    'Fewer than {min} of its sessions were read for errors and frustration, from a sample of the journey.',
  values: { min: JOURNEY_SIGNAL_MIN_SESSIONS },
});

/**
 * A move's signal it has no value of: a spinner while the signals load, otherwise a dash with why
 * there is none as its hint.
 */
function MissingSignal({
  value,
  isLoading,
  reason,
}: {
  value: null | undefined;
  isLoading: boolean;
  /** Why a move has `null`, e.g. too few sessions. */
  reason: string;
}) {
  if (value === undefined && isLoading) {
    return <EuiLoadingSpinner size="s" aria-label={LOADING_SIGNALS} />;
  }
  const hint = value === null ? reason : SIGNALS_FAILED;
  return (
    <span title={hint} aria-label={hint}>
      -
    </span>
  );
}

const ALL_COLUMNS = i18n.translate('xpack.digitalExperience.journeys.moves.allColumns', {
  defaultMessage: 'All steps',
});

const WATCH_DESCRIPTION = i18n.translate(
  'xpack.digitalExperience.journeys.moves.watchDescription',
  {
    defaultMessage: 'Open the sessions that made this move in the Sessions list',
  }
);

const DOWNLOAD_LABEL = i18n.translate('xpack.digitalExperience.journeys.moves.download', {
  defaultMessage: 'Download these transitions as CSV',
});

const PAGE_SIZES = [10, 25, 50];

// Room for each header's tooltip icon and sort arrow.
const NUMBER_WIDTH = '88px';
const SHARE_WIDTH = '140px';
const TIME_WIDTH = '116px';
const ISSUE_WIDTH = '96px';
const FRUSTRATION_WIDTH = '108px';
const WENT_BACK_WIDTH = '104px';
const ACTIONS_WIDTH = '72px';

/** Whether two moves are the same move of the chart. */
const isSameMove = (a: JourneyMove, b: JourneyMove): boolean =>
  a.source.offset === b.source.offset &&
  a.source.id === b.source.id &&
  a.target.offset === b.target.offset &&
  a.target.id === b.target.id;

/** The moves the view keeps: by the text of a step's name, column, sessions and kind. */
export const filterJourneyMoves = (
  moves: readonly JourneyMove[],
  { search, column, minSessions, boundaryOnly, wentBackOnly }: JourneyMovesView,
  describe: (node: JourneyNodeRef) => JourneyNodeDescription
): JourneyMove[] => {
  const text = search.trim().toLowerCase();
  return moves.filter(
    (move) =>
      (column === undefined || move.source.offset === column) &&
      (minSessions === undefined || move.sessions >= minSessions) &&
      (!boundaryOnly || isBoundaryMove(move)) &&
      (!wentBackOnly || move.wentBack > 0) &&
      (text === '' ||
        [move.source, move.target].some((node) => describe(node).name.toLowerCase().includes(text)))
  );
};

/**
 * The moves sorted by a column, those without a value of it last either way; as they are, the
 * nearest steps first and the busiest first of those, without a sort.
 */
export const sortJourneyMoves = (
  moves: readonly JourneyMove[],
  sort?: JourneyMovesView['sort']
): JourneyMove[] => {
  if (!sort) {
    return [...moves];
  }
  const sign = sort.direction === 'asc' ? 1 : -1;
  return [...moves].sort((a, b) => {
    const first = a[sort.field];
    const second = b[sort.field];
    if (typeof first !== 'number' || typeof second !== 'number') {
      return Number(typeof second === 'number') - Number(typeof first === 'number');
    }
    return sign * (first - second);
  });
};

/** A CSV cell, quoted when it has to be, and kept from being read as a spreadsheet formula. */
const csvCell = (value: string | number | null | undefined): string => {
  if (value === null || value === undefined) {
    return '';
  }
  const text = typeof value === 'number' ? String(value) : value.replace(/^([=+\-@\t\r])/, "'$1");
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/** The moves as CSV: a row each, with a header, the shares as fractions and the times in ms. */
export const journeyMovesCsv = (
  moves: readonly JourneyMove[],
  {
    describe,
    columnTitleOf,
  }: {
    describe: (node: JourneyNodeRef) => JourneyNodeDescription;
    columnTitleOf: (offset: number) => string;
  }
): string =>
  [
    [
      COLUMNS_COLUMN,
      FROM_COLUMN,
      TO_COLUMN,
      SESSIONS_COLUMN,
      SHARE_COLUMN,
      `${TIME_COLUMN} (ms)`,
      `${P75_COLUMN} (ms)`,
      JS_ERRORS_COLUMN,
      FRUSTRATION_COLUMN,
      WENT_BACK_COLUMN,
      SHARE_BEFORE_COLUMN,
      `${CHANGE_COLUMN} (pp)`,
    ],
    ...moves.map(
      ({
        source,
        target,
        sessions,
        share,
        medianMs,
        p75Ms,
        jsErrors,
        frustration,
        wentBack,
        before,
        shareChange,
      }) => [
        `${columnTitleOf(source.offset)} → ${columnTitleOf(target.offset)}`,
        describe(source).name,
        describe(target).name,
        sessions,
        Number(share.toFixed(4)),
        typeof medianMs === 'number' ? Math.round(medianMs) : undefined,
        typeof p75Ms === 'number' ? Math.round(p75Ms) : undefined,
        typeof jsErrors === 'number' ? Number(jsErrors.toFixed(4)) : undefined,
        typeof frustration === 'number' ? Number(frustration.toFixed(4)) : undefined,
        wentBack,
        before ? Number(before.share.toFixed(4)) : undefined,
        typeof shareChange === 'number' ? Number(shareChange.toFixed(2)) : undefined,
      ]
    ),
  ]
    .map((row) => row.map(csvCell).join(','))
    .join('\r\n');

const downloadCsv = (csv: string, fileName: string) => {
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  // The download has its own copy once it starts.
  setTimeout(() => URL.revokeObjectURL(url), 0);
};

/**
 * Every move of a journey's chart in a table: between which columns, from and to which step, how
 * many sessions and what share of their step made it, how long it took, what its sessions hit on
 * the step they left, and how many went back. It filters by a step's name, a pair of columns, the
 * least sessions, and to exits (or entries) or sessions going back, sorts by any number, and
 * downloads what it shows as CSV. A row narrows the journey to its sessions, opens them, and draws
 * its link in the chart while the pointer is on it.
 */
export function JourneyMovesTable({
  moves,
  direction,
  view,
  onViewChange,
  columnTitleOf,
  describe,
  fileName,
  onNarrow,
  onWatch,
  onHighlight,
  isLoadingSignals,
  baseline,
  comparison,
}: {
  moves: JourneyMove[];
  direction: JourneyDirection;
  view: JourneyMovesView;
  onViewChange: (patch: Partial<JourneyMovesView>) => void;
  columnTitleOf: (offset: number) => string;
  /** A node in words, whether or not the journey's columns show it. */
  describe: (node: JourneyNodeRef) => JourneyNodeDescription;
  /** The name of the CSV file, without its extension. */
  fileName: string;
  onNarrow: (nodes: JourneyNodeRef[]) => void;
  /** Opens the sessions of a move; the row's action waits for it. */
  onWatch: (nodes: JourneyNodeRef[]) => Promise<void>;
  /** Whether the journey's signals, which time the moves and read their issues, are loading. */
  isLoadingSignals: boolean;
  /** The journey's shares, to call out the moves whose shares stand out from them. */
  baseline?: JourneySignalShares;
  /** What the journey is compared with: the table then shows each move's change. */
  comparison?: JourneyComparison;
  /** The nodes of the move the pointer is on, `undefined` once it leaves. */
  onHighlight: (nodes: JourneyNodeRef[] | undefined) => void;
}) {
  const { formatNumber, formatKpiPercent } = useFormatters();
  const forward = direction === 'startsWith';
  const [page, setPage] = useState({ index: 0, size: PAGE_SIZES[0] });
  const [watching, setWatching] = useState<JourneyMove>();

  const shown = useMemo(
    () => sortJourneyMoves(filterJourneyMoves(moves, view, describe), view.sort),
    [moves, view, describe]
  );
  // A page past the moves shown, after they were filtered, is their first.
  const pageIndex = page.index * page.size < shown.length ? page.index : 0;
  const items = shown.slice(pageIndex * page.size, (pageIndex + 1) * page.size);

  const columnOptions = useMemo(
    () => [
      { value: '', text: ALL_COLUMNS },
      ...[...new Set(moves.map(({ source }) => source.offset))]
        .sort((a, b) => a - b)
        .map((offset) => ({
          value: String(offset),
          text: `${columnTitleOf(offset)} → ${columnTitleOf(offset + 1)}`,
        })),
    ],
    [moves, columnTitleOf]
  );

  const showAction: DefaultItemAction<JourneyMove> = {
    name: SHOW_ACTION,
    description: SHOW_DESCRIPTION,
    type: 'icon',
    icon: 'filter',
    onClick: ({ source, target }) => onNarrow([source, target]),
    'data-test-subj': 'digitalExperienceJourneysMoveShow',
  };
  const watchAction: DefaultItemAction<JourneyMove> = {
    name: WATCH_ACTION,
    description: WATCH_DESCRIPTION,
    type: 'icon',
    icon: 'play',
    enabled: (move) => !watching || !isSameMove(move, watching),
    onClick: (move) => {
      setWatching(move);
      onWatch([move.source, move.target]).finally(() => setWatching(undefined));
    },
    'data-test-subj': 'digitalExperienceJourneysMoveWatch',
  };

  const columns: Array<EuiBasicTableColumn<JourneyMove>> = [
    {
      field: 'target',
      name: FROM_TO_COLUMN,
      // The two columns of the chart the move goes between, by their titles, over its steps.
      render: (target: JourneyNodeRef, { source }: JourneyMove) => (
        <EuiFlexGroup direction="column" gutterSize="xs">
          <EuiText size="xs" color="subdued">
            {i18n.translate('xpack.digitalExperience.journeys.moves.columnsValue', {
              defaultMessage: '{from} → {to}',
              values: { from: columnTitleOf(source.offset), to: columnTitleOf(target.offset) },
            })}
          </EuiText>
          <StepChips nodes={[source, target]} describe={describe} />
        </EuiFlexGroup>
      ),
    },
    {
      field: 'sessions',
      name: SESSIONS_COLUMN,
      width: NUMBER_WIDTH,
      align: 'right',
      sortable: true,
      render: (sessions: number, { before }: JourneyMove) =>
        comparison && before ? (
          <EuiFlexGroup direction="column" gutterSize="none" alignItems="flexEnd">
            <span>{formatNumber(sessions)}</span>
            <EuiText size="xs" color="subdued">
              {i18n.translate('xpack.digitalExperience.journeys.moves.sessionsBefore', {
                defaultMessage: 'was {count}',
                values: { count: formatNumber(before.sessions) },
              })}
            </EuiText>
          </EuiFlexGroup>
        ) : (
          formatNumber(sessions)
        ),
    },
    {
      field: 'share',
      name: SHARE_COLUMN,
      nameTooltip: {
        content: forward
          ? i18n.translate('xpack.digitalExperience.journeys.moves.shareFrom', {
              defaultMessage: 'Of the sessions on the step before, those that made the move.',
            })
          : i18n.translate('xpack.digitalExperience.journeys.moves.shareTo', {
              defaultMessage: 'Of the sessions on the step after, those that came by the move.',
            }),
      },
      width: SHARE_WIDTH,
      sortable: true,
      render: (share: number, { sessions, stepSessions, target }: JourneyMove) => {
        const text = formatKpiPercent(share);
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
      field: 'medianMs',
      name: TIME_COLUMN,
      width: TIME_WIDTH,
      align: 'right',
      sortable: true,
      render: (medianMs: number | null | undefined, move: JourneyMove) =>
        typeof medianMs === 'number' ? (
          <EuiFlexGroup direction="column" gutterSize="none" alignItems="flexEnd">
            <span>{formatStepTime(medianMs)}</span>
            {typeof move.p75Ms === 'number' && (
              <EuiText size="xs" color="subdued">
                {i18n.translate('xpack.digitalExperience.journeys.moves.p75Value', {
                  defaultMessage: 'p75 {time}',
                  values: { time: formatStepTime(move.p75Ms) },
                })}
              </EuiText>
            )}
          </EuiFlexGroup>
        ) : (
          <MissingSignal
            value={medianMs}
            isLoading={isLoadingSignals}
            reason={isBoundaryMove(move) ? NO_TIME_AT_BOUNDARY : TOO_FEW_TIMED}
          />
        ),
      'data-test-subj': 'digitalExperienceJourneysMoveTime',
    },
    {
      field: 'jsErrors',
      name: JS_ERRORS_COLUMN,
      width: ISSUE_WIDTH,
      align: 'right',
      sortable: true,
      render: (share: number | null | undefined) =>
        typeof share === 'number' ? (
          <SignalShare share={share} baseline={baseline?.jsErrors} />
        ) : (
          <MissingSignal value={share} isLoading={isLoadingSignals} reason={TOO_FEW_READ} />
        ),
      'data-test-subj': 'digitalExperienceJourneysMoveJsErrors',
    },
    {
      field: 'frustration',
      name: FRUSTRATION_COLUMN,
      width: FRUSTRATION_WIDTH,
      align: 'right',
      sortable: true,
      render: (share: number | null | undefined) =>
        typeof share === 'number' ? (
          <SignalShare share={share} baseline={baseline?.frustration} />
        ) : (
          <MissingSignal value={share} isLoading={isLoadingSignals} reason={TOO_FEW_READ} />
        ),
      'data-test-subj': 'digitalExperienceJourneysMoveFrustration',
    },
    comparison
      ? {
          field: 'shareChange',
          name: CHANGE_COLUMN,
          width: WENT_BACK_WIDTH,
          align: 'right',
          sortable: true,
          render: (points: number | undefined, { target, share, before }: JourneyMove) => {
            if (points === undefined || !before) {
              const reason = before
                ? i18n.translate('xpack.digitalExperience.journeys.moves.couldBeChance', {
                    defaultMessage:
                      '{share} against {before} {when}: too few sessions to tell this change from chance.',
                    values: {
                      share: formatKpiPercent(share),
                      before: formatKpiPercent(before.share),
                      when: JOURNEY_COMPARISON_LABELS[comparison],
                    },
                  })
                : NO_STEP_BEFORE;
              return (
                <span title={reason} aria-label={reason}>
                  -
                </span>
              );
            }
            const hint = i18n.translate('xpack.digitalExperience.journeys.moves.changeTooltip', {
              defaultMessage:
                '{share} against {before} ({count, plural, one {# session} other {# sessions}}) {when}',
              values: {
                share: formatKpiPercent(share),
                before: formatKpiPercent(before.share),
                count: before.sessions,
                when: JOURNEY_COMPARISON_LABELS[comparison],
              },
            });
            const isExit = target.id === JOURNEY_EXIT_NODE_ID;
            const color =
              isExit && points >= JOURNEY_CHANGE_MIN_POINTS
                ? 'danger'
                : isExit && points <= -JOURNEY_CHANGE_MIN_POINTS
                  ? 'success'
                  : 'default';
            return (
              <EuiText
                size="s"
                color={color}
                component="span"
                title={hint}
                aria-label={`${formatShareChange(points)}, ${hint}`}
              >
                {formatShareChange(points)}
              </EuiText>
            );
          },
          'data-test-subj': 'digitalExperienceJourneysMoveChange',
        }
      : {
          field: 'wentBack',
          name: WENT_BACK_COLUMN,
          width: WENT_BACK_WIDTH,
          align: 'right',
          sortable: true,
          render: (wentBack: number, { sessions }: JourneyMove) =>
            wentBack > 0
              ? i18n.translate('xpack.digitalExperience.journeys.moves.wentBackValue', {
                  defaultMessage: '{count} ({share})',
                  values: {
                    count: formatNumber(wentBack),
                    share: formatKpiPercent(wentBack / sessions),
                  },
                })
              : '-',
          'data-test-subj': 'digitalExperienceJourneysMoveWentBack',
        },
    { width: ACTIONS_WIDTH, actions: [watchAction, showAction] },
  ];

  const onTableChange = ({ sort, page: nextPage }: Criteria<JourneyMove>) => {
    if (nextPage) {
      setPage({ index: nextPage.index, size: nextPage.size });
    }
    if (sort) {
      onViewChange({
        sort: { field: sort.field as JourneyMovesSortField, direction: sort.direction },
      });
    }
  };

  return (
    <>
      <EuiFlexGroup gutterSize="s" alignItems="center" wrap responsive={false}>
        <EuiFlexItem css={{ minWidth: 200 }}>
          <EuiFieldSearch
            compressed
            fullWidth
            isClearable
            value={view.search}
            onChange={(event) => onViewChange({ search: event.target.value })}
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
          <EuiSelect
            compressed
            prepend={i18n.translate('xpack.digitalExperience.journeys.moves.columnPrepend', {
              defaultMessage: 'Step',
            })}
            aria-label={i18n.translate('xpack.digitalExperience.journeys.moves.columnLabel', {
              defaultMessage: 'Show the transitions between two columns',
            })}
            options={columnOptions}
            value={view.column === undefined ? '' : String(view.column)}
            onChange={(event) =>
              onViewChange({
                column: event.target.value === '' ? undefined : Number(event.target.value),
              })
            }
            data-test-subj="digitalExperienceJourneysMovesColumn"
            {...getEbtProps({
              action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
              element: JOURNEYS_EBT_ELEMENTS.MOVES_COLUMN_FILTER,
            })}
          />
        </EuiFlexItem>
        <EuiFlexItem grow={false} css={{ width: 200 }}>
          <EuiFieldNumber
            compressed
            min={1}
            step={1}
            prepend={i18n.translate('xpack.digitalExperience.journeys.moves.minPrepend', {
              defaultMessage: 'Min sessions',
            })}
            aria-label={i18n.translate('xpack.digitalExperience.journeys.moves.minLabel', {
              defaultMessage: 'The least sessions a transition has',
            })}
            placeholder="1"
            value={view.minSessions ?? ''}
            onChange={(event) => {
              const value = Math.floor(Number(event.target.value));
              onViewChange({ minSessions: value > 1 ? value : undefined });
            }}
            data-test-subj="digitalExperienceJourneysMovesMin"
          />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiFilterGroup compressed>
            <EuiFilterButton
              isToggle
              isSelected={view.boundaryOnly}
              hasActiveFilters={view.boundaryOnly}
              onClick={() => onViewChange({ boundaryOnly: !view.boundaryOnly })}
              data-test-subj="digitalExperienceJourneysMovesBoundaryOnly"
              {...getEbtProps({
                action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
                element: JOURNEYS_EBT_ELEMENTS.MOVES_BOUNDARY_FILTER,
              })}
            >
              {forward
                ? i18n.translate('xpack.digitalExperience.journeys.moves.exitsOnly', {
                    defaultMessage: 'Exits only',
                  })
                : i18n.translate('xpack.digitalExperience.journeys.moves.entriesOnly', {
                    defaultMessage: 'Entries only',
                  })}
            </EuiFilterButton>
            <EuiFilterButton
              isToggle
              isSelected={view.wentBackOnly}
              hasActiveFilters={view.wentBackOnly}
              onClick={() => onViewChange({ wentBackOnly: !view.wentBackOnly })}
              data-test-subj="digitalExperienceJourneysMovesWentBackOnly"
              {...getEbtProps({
                action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
                element: JOURNEYS_EBT_ELEMENTS.MOVES_WENT_BACK_FILTER,
              })}
            >
              {WENT_BACK_COLUMN}
            </EuiFilterButton>
          </EuiFilterGroup>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiToolTip content={DOWNLOAD_LABEL} disableScreenReaderOutput>
            <EuiButtonIcon
              display="base"
              size="s"
              iconType="download"
              aria-label={DOWNLOAD_LABEL}
              isDisabled={shown.length === 0}
              onClick={() =>
                downloadCsv(journeyMovesCsv(shown, { describe, columnTitleOf }), `${fileName}.csv`)
              }
              data-test-subj="digitalExperienceJourneysMovesDownload"
              {...getEbtProps({
                action: DIGITAL_EXPERIENCE_EBT_ACTIONS.DOWNLOAD_CSV,
                element: JOURNEYS_EBT_ELEMENTS.MOVES_DOWNLOAD,
              })}
            />
          </EuiToolTip>
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="s" />
      <EuiBasicTable<JourneyMove>
        tableCaption={JOURNEY_MOVES_TITLE}
        items={items}
        columns={columns}
        sorting={{ sort: view.sort }}
        pagination={{
          pageIndex,
          pageSize: page.size,
          totalItemCount: shown.length,
          pageSizeOptions: PAGE_SIZES,
        }}
        onChange={onTableChange}
        rowProps={(move: JourneyMove) => ({
          // A row narrows the journey too, unless the click was on its own action, which does.
          onClick: (event: MouseEvent<HTMLElement>) => {
            if (!shouldSkipRowClick(event)) {
              onNarrow([move.source, move.target]);
            }
          },
          onMouseEnter: () => onHighlight([move.source, move.target]),
          onMouseLeave: () => onHighlight(undefined),
          css: { cursor: 'pointer' },
          'data-test-subj': 'digitalExperienceJourneysMoveRow',
          ...getEbtProps({
            action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
            element: JOURNEYS_EBT_ELEMENTS.MOVE_ROW,
          }),
        })}
        tableLayout="fixed"
        noItemsMessage={i18n.translate('xpack.digitalExperience.journeys.moves.empty', {
          defaultMessage: 'No transition matches.',
        })}
        data-test-subj="digitalExperienceJourneysMoves"
      />
    </>
  );
}
