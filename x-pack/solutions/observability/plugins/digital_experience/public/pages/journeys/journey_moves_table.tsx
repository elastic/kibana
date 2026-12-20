/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState, type MouseEvent } from 'react';
import {
  EuiBasicTable,
  EuiButtonEmpty,
  EuiFieldNumber,
  EuiFieldSearch,
  EuiFilterButton,
  EuiFilterGroup,
  EuiFlexGroup,
  EuiFlexItem,
  EuiSelect,
  EuiSpacer,
  EuiText,
  type Criteria,
  type DefaultItemAction,
  type EuiBasicTableColumn,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import {
  JOURNEY_EXIT_NODE_ID,
  type JourneyDirection,
  type JourneyNodeRef,
} from '../../../common/journeys';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, JOURNEYS_EBT_ELEMENTS } from '../../ebt_constants';
import { useFormatters } from '../../hooks/use_formatters';
import type { JourneyMovesSortField } from '../../utils/journey_url_query';
import { shouldSkipRowClick } from '../../utils/should_skip_row_click';
import {
  BarCell,
  formatOrDash,
  formatStepTime,
  FRUSTRATION_COLUMN,
  JS_ERRORS_COLUMN,
  SESSIONS_COLUMN,
  SHOW_ACTION,
  SHOW_DESCRIPTION,
  StepChips,
} from './journey_insight_cells';
import { isBoundaryMove, type JourneyMove, type JourneyNodeDescription } from './to_journey_chart';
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

const WENT_BACK_COLUMN = i18n.translate('xpack.digitalExperience.journeys.moves.wentBack', {
  defaultMessage: 'Went back',
});

const TIME_TOOLTIP = i18n.translate('xpack.digitalExperience.journeys.moves.timeTooltip', {
  defaultMessage: 'How long sessions took from the step they left to the next one.',
});

const ISSUES_TOOLTIP = i18n.translate('xpack.digitalExperience.journeys.moves.issuesTooltip', {
  defaultMessage:
    'Of the sessions read that made the move, those that hit it on the step they left, or on their first step for a session that started there.',
});

const WENT_BACK_TOOLTIP = i18n.translate('xpack.digitalExperience.journeys.moves.wentBackTooltip', {
  defaultMessage:
    'The sessions that went back to the step they were on before the one they left, which can mean they did not find what they looked for.',
});

const ALL_COLUMNS = i18n.translate('xpack.digitalExperience.journeys.moves.allColumns', {
  defaultMessage: 'All steps',
});

const WATCH_ACTION = i18n.translate('xpack.digitalExperience.journeys.moves.watch', {
  defaultMessage: 'Watch sessions',
});

const WATCH_DESCRIPTION = i18n.translate(
  'xpack.digitalExperience.journeys.moves.watchDescription',
  {
    defaultMessage: 'Open the sessions that made this move in the Sessions list',
  }
);

const PAGE_SIZES = [10, 25, 50];

// Room for each header's tooltip icon and sort arrow.
const NUMBER_WIDTH = '96px';
const SHARE_WIDTH = '136px';
const TIME_WIDTH = '132px';
const ISSUE_WIDTH = '112px';
const FRUSTRATION_WIDTH = '124px';
const WENT_BACK_WIDTH = '124px';
const ACTIONS_WIDTH = '80px';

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
      JS_ERRORS_COLUMN,
      FRUSTRATION_COLUMN,
      WENT_BACK_COLUMN,
    ],
    ...moves.map(
      ({ source, target, sessions, share, medianMs, jsErrors, frustration, wentBack }) => [
        `${columnTitleOf(source.offset)} → ${columnTitleOf(target.offset)}`,
        describe(source).name,
        describe(target).name,
        sessions,
        Number(share.toFixed(4)),
        typeof medianMs === 'number' ? Math.round(medianMs) : undefined,
        typeof jsErrors === 'number' ? Number(jsErrors.toFixed(4)) : undefined,
        typeof frustration === 'number' ? Number(frustration.toFixed(4)) : undefined,
        wentBack,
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
  onWatch: (move: JourneyMove) => Promise<void>;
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
      onWatch(move).finally(() => setWatching(undefined));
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
      render: (sessions: number) => formatNumber(sessions),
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
      nameTooltip: { content: TIME_TOOLTIP },
      width: TIME_WIDTH,
      align: 'right',
      sortable: true,
      render: (medianMs: number | null | undefined) => formatOrDash(medianMs, formatStepTime),
      'data-test-subj': 'digitalExperienceJourneysMoveTime',
    },
    {
      field: 'jsErrors',
      name: JS_ERRORS_COLUMN,
      nameTooltip: { content: ISSUES_TOOLTIP },
      width: ISSUE_WIDTH,
      align: 'right',
      sortable: true,
      render: (share: number | null | undefined) => formatOrDash(share, formatKpiPercent),
      'data-test-subj': 'digitalExperienceJourneysMoveJsErrors',
    },
    {
      field: 'frustration',
      name: FRUSTRATION_COLUMN,
      nameTooltip: { content: ISSUES_TOOLTIP },
      width: FRUSTRATION_WIDTH,
      align: 'right',
      sortable: true,
      render: (share: number | null | undefined) => formatOrDash(share, formatKpiPercent),
      'data-test-subj': 'digitalExperienceJourneysMoveFrustration',
    },
    {
      field: 'wentBack',
      name: WENT_BACK_COLUMN,
      nameTooltip: { content: WENT_BACK_TOOLTIP },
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
        <EuiFlexItem css={{ minWidth: 240 }}>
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
          <EuiButtonEmpty
            size="s"
            iconType="download"
            isDisabled={shown.length === 0}
            onClick={() =>
              downloadCsv(journeyMovesCsv(shown, { describe, columnTitleOf }), `${fileName}.csv`)
            }
            data-test-subj="digitalExperienceJourneysMovesDownload"
            {...getEbtProps({
              action: DIGITAL_EXPERIENCE_EBT_ACTIONS.DOWNLOAD_CSV,
              element: JOURNEYS_EBT_ELEMENTS.MOVES_DOWNLOAD,
            })}
          >
            {i18n.translate('xpack.digitalExperience.journeys.moves.download', {
              defaultMessage: 'Download CSV',
            })}
          </EuiButtonEmpty>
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
