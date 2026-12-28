/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import type {
  EuiDataGridColumn,
  EuiDataGridSchema,
  EuiDataGridSchemaDetector,
  EuiDataGridSorting,
  EuiThemeComputed,
} from '@elastic/eui';
import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiLoadingSpinner,
  EuiScreenReaderOnly,
  EuiText,
  EuiToolTip,
  logicalCSS,
  useDataGridColumnSelector,
  useDataGridColumnSorting,
  useDataGridDisplaySelector,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { CellActionsProvider } from '@kbn/cell-actions';
import { useQueryClient } from '@kbn/react-query';
import type {
  ApplicationStart,
  DocLinksStart,
  IUiSettingsClient,
  OverlayStart,
  ThemeServiceStart,
} from '@kbn/core/public';
import type { CoreStart } from '@kbn/core/public';
import type { HttpStart } from '@kbn/core-http-browser';
import type { NotificationsStart } from '@kbn/core-notifications-browser';
import type { DataPublicPluginStart } from '@kbn/data-plugin/public';
import type { DataViewsPublicPluginStart } from '@kbn/data-views-plugin/public';
import type { ExpressionsStart } from '@kbn/expressions-plugin/public';
import type { FieldFormatsStart } from '@kbn/field-formats-plugin/public';
import type { SharePluginStart } from '@kbn/share-plugin/public';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/public';
import type { Storage } from '@kbn/kibana-utils-browser';
import type { UiActionsStart } from '@kbn/ui-actions-plugin/public';
import type { UnifiedDocViewerStart } from '@kbn/unified-doc-viewer-plugin/public';
import type { TimeRange } from '@kbn/es-query';
import type { DataTableRecord } from '@kbn/discover-utils/types';
import type { RowControlColumn, RowControlRowProps } from '@kbn/discover-utils';
import type { RenderDocumentViewCallback, SortOrder } from '@kbn/unified-data-table';
import {
  DataLoadingState,
  ROWS_HEIGHT_OPTIONS,
  RowHeightSettings,
  UnifiedDataTable,
  getRenderCustomToolbarWithElements,
  getRowHeight,
  type CustomCellRenderer,
  type CustomGridColumnsConfiguration,
  type UnifiedDataTableRenderCustomToolbar,
  type UnifiedDataTableSettings,
} from '@kbn/unified-data-table';
import type { EpisodesFilterState, EpisodesSortState } from '@kbn/alerting-v2-common-queries';
import {
  ALERT_EPISODE_DETAILS_FLYOUT_TEST_SUBJ,
  AlertEpisodeDetailsFlyoutContent,
} from '../details/details_flyout';
import { AlertDetailsFrame } from '../details/alert_details_frame';
import type { AlertEpisodeDetailsServices } from '../details/types';
import { AlertEpisodeAssigneeCell } from '../assignee_cell';
import {
  EpisodeDurationCell,
  EpisodeGroupingCell,
  EpisodeReasonCell,
  EpisodeSuppressedCell,
  EpisodeSourceCell,
  EpisodeStatusCell,
  EpisodeTagsCell,
  EpisodeRuleCell,
  EpisodeRuleTagsCell,
  EpisodeSeverityCell,
} from '../episodes_table_cell_renderers';
import {
  CLASSIC_ALERT_DETAILS_FLYOUT_TEST_SUBJ,
  ClassicAlertDetailsFlyoutContent,
} from '../classic_alert_details_flyout';
import { OPEN_ALERT_EVENTS_HISTORY_ACTION_ID, type EpisodeAction } from '../../actions';
import { ALERT_EPISODES_LIST_PAGE_SIZE } from '../../constants';
import { episodeSupportsTimeline, type AlertEpisode } from '../../queries/episodes_query';
import { useAlertingRulesCache } from '../../hooks/use_alerting_rules_cache';
import { useAlertingRuleSourceDataViews } from '../../hooks/use_alerting_rule_source_data_views';
import { useEpisodeActions } from '../../hooks/use_episode_actions';
import { useEpisodesBulkActions } from '../../hooks/use_episodes_bulk_actions';
import { useAlertHost, type CachedRule } from '../../context/alert_host_context';
import { useAdditionalEpisodesDataSource } from '../../context/episode_data_source_context';
import { useSeverityRegistry } from '../../hooks/use_severity_registry';
import { resolveTableHeight, TABLE_ROW_LINE_HEIGHT_PX } from '../../utils/resolve_table_height';
import { useFetchAlertingEpisodesQuery } from '../../hooks/use_fetch_alerting_episodes_query';
import { hasFetchError } from '../../utils/should_swallow_fetch_error';
import { EpisodesFetchErrorCallOut } from '../episodes_fetch_error_callout';
import { useInvalidateEpisodeQueries } from '../../hooks/use_invalidate_episode_queries';
import { alertEpisodeToDataTableRecord } from '../../utils/alert_episode_to_data_table_record';
import { dataTableRecordToEpisode } from '../../utils/data_table_record_to_episode';
import {
  buildAlertGroupTree,
  getExtraClassicSourceFields,
  isAlertGroupByPreset,
  normalizeGroupByFields,
  type AlertGroupNode,
} from '../../utils/alert_grouping';
import { AlertsGroupBySelector } from '../grouping/alerts_group_by_selector';
import {
  GroupedAlertsCascadeView,
  type AlertCascadeLeafContext,
} from '../grouping/grouped_alerts_cascade_view';
import { getFlyoutPagination } from '../../utils/get_flyout_pagination';
import {
  DEFAULT_EPISODES_TABLE_COLUMN_SETTINGS,
  DEFAULT_EPISODES_TABLE_CONFIG,
  DEFAULT_EPISODES_TABLE_SORT,
  DEFAULT_EPISODES_TABLE_VISIBLE_COLUMNS,
  EPISODES_TABLE_COLUMN_IDS,
  EPISODES_TABLE_TIME_COLUMN_ID,
  isEpisodesTableColumnId,
  resolveSortForVisibleColumns,
  type EpisodesTableColumnSettings,
} from '../../utils/episodes_table_config';
import {
  EPISODES_TABLE_COLUMN_LABELS,
  SELECTOR_COLUMNS,
  SELECTOR_OPTIONS,
} from './episodes_table_columns';
import { createAlertsTableValueConverters } from './create_alerts_table_value_converters';
import {
  ALERTS_LIST_ROW_HEIGHT_LABEL,
  EPISODES_LIST_COLUMN_ALERT_TAGS,
  EPISODES_LIST_COLUMN_ASSIGNEES,
  EPISODES_LIST_COLUMN_GROUPING,
  EPISODES_LIST_COLUMN_REASON,
  EPISODES_LIST_COLUMN_SUPPRESSED,
  EPISODES_LIST_COLUMN_RULE_TAGS,
  EPISODES_LIST_COLUMN_SOURCE,
  EPISODES_LIST_FETCH_ERROR,
  EPISODES_LIST_ITEM_COUNT,
  EPISODES_LIST_ITEM_COUNT_CAPPED,
  EPISODES_LIST_ITEM_COUNT_CAPPED_TOOLTIP,
  EPISODES_LIST_TABLE_ARIA_LABEL,
} from '../translations';

const SUPPRESSED_COLUMN_ID = 'suppressed';

const NON_SORTABLE_COLUMN_IDS: ReadonlySet<string> = new Set([
  'tags',
  'rule_tags',
  'alerting_source',
  SUPPRESSED_COLUMN_ID,
  'reason',
  'grouping',
]);

const SORT_COLUMN_LABELS: Record<string, string> = {
  [EPISODES_TABLE_TIME_COLUMN_ID]: EPISODES_TABLE_TIME_COLUMN_ID,
  ...EPISODES_TABLE_COLUMN_LABELS,
};

const EMPTY_GRID_SCHEMA: EuiDataGridSchema = {};
const EMPTY_GRID_SCHEMA_DETECTORS: EuiDataGridSchemaDetector[] = [];

const EPISODES_TABLE_CONSUMER = 'alertingV2Alerts';
const CUSTOM_GROUP_BY_FIELDS_STORAGE_KEY = `${EPISODES_TABLE_CONSUMER}.customGroupByFields`;
const LEAF_TABLE_MIN_HEIGHT = 180;
const LEAF_TABLE_MAX_HEIGHT = 400;

const readCustomGroupByFieldsFromStorage = (storage?: Storage): string[] => {
  if (typeof storage?.get !== 'function') {
    return [];
  }
  const raw = storage.get(CUSTOM_GROUP_BY_FIELDS_STORAGE_KEY);
  if (!Array.isArray(raw)) {
    return [];
  }
  const seen = new Set<string>();
  const fields: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'string') {
      continue;
    }
    const trimmed = entry.trim();
    if (!trimmed || isAlertGroupByPreset(trimmed) || seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    fields.push(trimmed);
  }
  return fields;
};

const writeCustomGroupByFieldsToStorage = (storage: Storage | undefined, fields: string[]) => {
  if (fields.length === 0) {
    if (typeof storage?.remove === 'function') {
      storage.remove(CUSTOM_GROUP_BY_FIELDS_STORAGE_KEY);
    }
    return;
  }
  if (typeof storage?.set === 'function') {
    storage.set(CUSTOM_GROUP_BY_FIELDS_STORAGE_KEY, fields);
  }
};

/*
 * Some fields are not in the episodes query's `ALLOWLISTED_SORT_FIELDS`, so a
 * sort on them falls back to `@timestamp` and only looks like it works.
 */
const COLUMN_CUSTOMIZATIONS: CustomGridColumnsConfiguration = {
  tags: ({ column }: { column: EuiDataGridColumn }): EuiDataGridColumn => ({
    ...column,
    displayAsText: EPISODES_LIST_COLUMN_ALERT_TAGS,
    isSortable: false,
  }),
  rule_tags: ({ column }) => ({
    ...column,
    displayAsText: EPISODES_LIST_COLUMN_RULE_TAGS,
    isSortable: false,
  }),
  assignees: ({ column }) => ({
    ...column,
    displayAsText: EPISODES_LIST_COLUMN_ASSIGNEES,
  }),
  alerting_source: ({ column }) => ({
    ...column,
    displayAsText: EPISODES_LIST_COLUMN_SOURCE,
    isSortable: false,
  }),
  [SUPPRESSED_COLUMN_ID]: ({ column }) => ({
    ...column,
    displayAsText: EPISODES_LIST_COLUMN_SUPPRESSED,
    isSortable: false,
  }),
  reason: ({ column }) => ({
    ...column,
    displayAsText: EPISODES_LIST_COLUMN_REASON,
    isSortable: false,
  }),
  grouping: ({ column }) => ({
    ...column,
    displayAsText: EPISODES_LIST_COLUMN_GROUPING,
    isSortable: false,
  }),
  // Always shown, including when the data view has no time field and the grid would offer Remove.
  [EPISODES_TABLE_TIME_COLUMN_ID]: ({ column }) =>
    column.actions ? { ...column, actions: { ...column.actions, showHide: false } } : column,
};

/*
 * The Columns popover is the only way to reorder, so its order (hidden columns included) is the
 * single source of column order. Header moves would change the visible order behind its back.
 */
const withoutMoveActions = (column: EuiDataGridColumn): EuiDataGridColumn =>
  column.actions
    ? { ...column, actions: { ...column.actions, showMoveLeft: false, showMoveRight: false } }
    : column;

const CUSTOM_GRID_COLUMNS_CONFIGURATION: CustomGridColumnsConfiguration = Object.fromEntries(
  [EPISODES_TABLE_TIME_COLUMN_ID, ...EPISODES_TABLE_COLUMN_IDS].map((columnId) => [
    columnId,
    (props: Parameters<CustomGridColumnsConfiguration[string]>[0]) =>
      withoutMoveActions(COLUMN_CUSTOMIZATIONS[columnId]?.(props) ?? props.column),
  ])
);

/**
 * Two reasons this is a whole pixel value rather than the `1.6em` default:
 *
 * - The grid derives its row height from `parseInt` of the cell's computed line height, so the
 *   default (19.199px at the grid font size) under-allocates every row by ~1.6px.
 * - The row is one pixel taller than its cells (the row border is not part of the row height
 *   calculation), so the last line of a cell always loses a pixel to `overflow: hidden`.
 *
 * 24px leaves a 20px badge two pixels of slack per side, which survives that lost pixel. Other
 * data tables with badges in cells (asset inventory, entity analytics, cloud security) land on
 * the same value.
 */
const TABLE_ROW_LINE_HEIGHT = `${TABLE_ROW_LINE_HEIGHT_PX}px`;

const getTableCss = (
  euiTheme: EuiThemeComputed,
  height: CSSProperties['height'],
  { nested = false }: { nested?: boolean } = {}
) => css`
  height: ${typeof height === 'number' ? `${height}px` : height};
  ${
    nested
      ? ''
      : css`
          border-radius: ${euiTheme.border.radius.panel};
          border: ${euiTheme.border.thin};
        `
  }
  overflow: hidden;

  & .unifiedDataTableToolbar {
    padding-bottom: ${euiTheme.size.s};
  }

  & .unifiedDataTable__cellValue {
    font-family: unset;
  }

  & .euiDataGridRowCell__content:not(.euiDataGridRowCell__content--autoHeight) {
    block-size: 100%;
  }

  & .euiDataGridRowCell[data-gridcell-column-id='select'] .euiDataGridRowCell__content {
    justify-content: flex-start;
  }

  &
    .euiDataGridRowCell--controlColumn[data-gridcell-column-id='actions']
    .euiDataGridRowCell__content
    > .euiFlexGroup {
    justify-content: center;
  }
`;

export interface EpisodesTableServices {
  agentBuilder?: AlertEpisodeDetailsServices['agentBuilder'];
  application: ApplicationStart;
  data: DataPublicPluginStart;
  dataViews: DataViewsPublicPluginStart;
  docLinks: DocLinksStart;
  expressions: ExpressionsStart;
  fieldFormats: FieldFormatsStart;
  http: HttpStart;
  notifications: NotificationsStart;
  overlays: OverlayStart;
  rendering: CoreStart['rendering'];
  share: SharePluginStart;
  spaces: SpacesPluginStart;
  storage: Storage;
  theme: ThemeServiceStart;
  toastNotifications: CoreStart['notifications']['toasts'];
  uiActions: UiActionsStart;
  uiSettings: IUiSettingsClient;
  unifiedDocViewer: UnifiedDocViewerStart;
  userProfile: CoreStart['userProfile'];
}

export interface EpisodesTableProps {
  services: EpisodesTableServices;

  filterState: EpisodesFilterState;
  timeRange: TimeRange;
  fetchSize?: number;

  actions?: EpisodeAction[];

  visibleColumns?: string[];
  onVisibleColumnsChange?: (visibleColumns: string[]) => void;
  sort?: EpisodesSortState;
  onSortChange?: (sort: EpisodesSortState) => void;
  rowHeight?: number;
  onRowHeightChange?: (rowHeight: number) => void;
  columnSettings?: EpisodesTableColumnSettings;
  onColumnResize?: (resize: { columnId: string; width: number | undefined }) => void;
  groupBy?: string[];
  onGroupByChange?: (groupBy: string[]) => void;

  height?: CSSProperties['height'];
  minHeight?: number;
  maxHeight?: number;
  showLimitedResultsNotice?: boolean;

  renderAdditionalToolbarControls?: () => ReactNode;
  onRuleNameClick?: (
    ruleId: string,
    sourceRuleInfo?: { category?: string },
    cachedRule?: CachedRule
  ) => void;
  getRuleDetailsHref?: (ruleId: string, isSourceRule?: boolean) => string | undefined;
  getEpisodeDetailsHref?: (episodeId: string) => string;
}

const noRuleDetailsHref = (): string | undefined => undefined;
const noEpisodeDetailsHref = (): string => '';

const GRID_STYLE_OVERRIDE = {
  stripes: false,
  cellPadding: 'l' as const,
  header: 'shade' as const,
};

type SharedAlertsGridProps = Omit<
  React.ComponentProps<typeof UnifiedDataTable>,
  | 'css'
  | 'rows'
  | 'totalHits'
  | 'loadingState'
  | 'expandedDoc'
  | 'externalAdditionalControls'
  | 'renderCustomToolbar'
  | 'onFullScreenChange'
>;

interface LeafAlertsDataTableProps {
  alerts: AlertEpisode[];
  rowHeight: number;
  expandedDoc: DataTableRecord | undefined;
  sharedGridProps: SharedAlertsGridProps;
  leafContext: AlertCascadeLeafContext;
}

const LeafAlertsDataTable = ({
  alerts,
  rowHeight,
  expandedDoc,
  sharedGridProps,
  leafContext,
}: LeafAlertsDataTableProps) => {
  const { euiTheme } = useEuiTheme();
  const [isFullScreen, setIsFullScreen] = useState(false);
  const { cellId, rowIndex, virtualizerController } = leafContext;

  useLayoutEffect(() => {
    if (!isFullScreen) {
      return;
    }
    const handle = virtualizerController.connect(cellId, rowIndex);
    handle.detachScrollElement();
    return () => {
      handle.reattachScrollElement();
      handle.disconnect();
    };
  }, [cellId, isFullScreen, rowIndex, virtualizerController]);

  const leafRows = useMemo(() => alerts.map(alertEpisodeToDataTableRecord), [alerts]);

  const leafHeight = useMemo(
    () =>
      resolveTableHeight({
        height: 'auto',
        minHeight: LEAF_TABLE_MIN_HEIGHT,
        maxHeight: LEAF_TABLE_MAX_HEIGHT,
        rowHeightLines: rowHeight,
        rowCount: alerts.length,
        defaultRowHeightLines: DEFAULT_EPISODES_TABLE_CONFIG.rowHeight,
      }),
    [rowHeight, alerts.length]
  );

  const leafToolbar = useMemo<UnifiedDataTableRenderCustomToolbar>(() => {
    const renderToolbar = getRenderCustomToolbarWithElements({
      leftSide: (
        <EuiFlexGroup
          alignItems="center"
          responsive={false}
          gutterSize="xs"
          css={css`
            ${logicalCSS('padding-horizontal', euiTheme.size.s)}
          `}
          data-test-subj="alertsCascadeLeafToolbar"
        >
          <EuiFlexItem grow={false}>
            <EuiText size="xs" data-test-subj="alertsCascadeLeafItemCount">
              {EPISODES_LIST_ITEM_COUNT(alerts.length)}
            </EuiText>
          </EuiFlexItem>
        </EuiFlexGroup>
      ),
    });

    return (props) =>
      renderToolbar({
        ...props,
        toolbarProps: {
          ...props.toolbarProps,
          columnControl: null,
          columnSortingControl: null,
          displayControl: null,
        },
      });
  }, [alerts.length, euiTheme.size.s]);

  const leafExpandedDoc = useMemo(
    () =>
      expandedDoc && alerts.some((alert) => alert['episode.id'] === expandedDoc.id)
        ? expandedDoc
        : undefined,
    [alerts, expandedDoc]
  );

  return (
    <UnifiedDataTable
      {...sharedGridProps}
      css={getTableCss(euiTheme, leafHeight, { nested: true })}
      rows={leafRows}
      totalHits={alerts.length}
      loadingState={DataLoadingState.loaded}
      expandedDoc={leafExpandedDoc}
      renderCustomToolbar={leafToolbar}
      onFullScreenChange={setIsFullScreen}
    />
  );
};

export const EpisodesTable = ({
  services,
  filterState,
  timeRange,
  fetchSize = ALERT_EPISODES_LIST_PAGE_SIZE,
  actions: actionsProp,
  visibleColumns: visibleColumnsProp,
  onVisibleColumnsChange,
  sort: sortProp,
  onSortChange,
  rowHeight: rowHeightProp,
  onRowHeightChange,
  columnSettings: columnSettingsProp,
  onColumnResize,
  groupBy: groupByProp,
  onGroupByChange,
  height = '100%',
  minHeight,
  maxHeight,
  showLimitedResultsNotice = true,
  renderAdditionalToolbarControls,
  onRuleNameClick: onRuleNameClickProp,
  getRuleDetailsHref: getRuleDetailsHrefProp,
  getEpisodeDetailsHref: getEpisodeDetailsHrefProp,
}: EpisodesTableProps) => {
  const { euiTheme } = useEuiTheme();
  const ariaLabelId = useGeneratedHtmlId({ prefix: 'alertingEpisodesTable' });
  const queryClient = useQueryClient();
  const additionalDataSource = useAdditionalEpisodesDataSource();
  const alertSources = useMemo(
    () => (additionalDataSource ? [additionalDataSource] : undefined),
    [additionalDataSource]
  );
  const { registryMap: severityRegistryMap } = useSeverityRegistry();
  const host = useAlertHost();
  const getRuleDetailsHref = getRuleDetailsHrefProp ?? host.getRuleDetailsHref ?? noRuleDetailsHref;
  const getEpisodeDetailsHref =
    getEpisodeDetailsHrefProp ?? host.getEpisodeDetailsHref ?? noEpisodeDetailsHref;
  const invalidateEpisodeQueries = useInvalidateEpisodeQueries();

  const effectiveGroupBy = useMemo(() => normalizeGroupByFields(groupByProp), [groupByProp]);
  const extraSourceFields = useMemo(
    () => getExtraClassicSourceFields(effectiveGroupBy),
    [effectiveGroupBy]
  );

  const [visibleColumnsState, setVisibleColumnsState] = useState(
    DEFAULT_EPISODES_TABLE_VISIBLE_COLUMNS
  );
  const [sortState, setSortState] = useState<EpisodesSortState>(DEFAULT_EPISODES_TABLE_SORT);
  const [rowHeightState, setRowHeightState] = useState(
    () =>
      rowHeightProp ??
      getRowHeight({
        storage: services.storage,
        consumer: EPISODES_TABLE_CONSUMER,
        configRowHeight: DEFAULT_EPISODES_TABLE_CONFIG.rowHeight,
      })
  );
  const [columnSettingsState, setColumnSettingsState] = useState<EpisodesTableColumnSettings>(
    DEFAULT_EPISODES_TABLE_COLUMN_SETTINGS
  );

  const visibleColumns = visibleColumnsProp ?? visibleColumnsState;
  const episodesSort = sortProp ?? sortState;
  const rowHeight = rowHeightProp ?? rowHeightState;
  const columnSettings = columnSettingsProp ?? columnSettingsState;

  const setVisibleColumns = onVisibleColumnsChange ?? setVisibleColumnsState;
  const setSort = onSortChange ?? setSortState;
  const setRowHeight = onRowHeightChange ?? setRowHeightState;
  const handleColumnResize = useCallback(
    ({ columnId, width }: { columnId: string; width: number | undefined }) => {
      if (onColumnResize) {
        onColumnResize({ columnId, width });
        return;
      }
      setColumnSettingsState((prev) => ({ ...prev, [columnId]: { ...prev[columnId], width } }));
    },
    [onColumnResize]
  );

  const [expandedDoc, setExpandedDoc] = useState<DataTableRecord | undefined>();
  const closeFlyout = useCallback(() => setExpandedDoc(undefined), []);

  const { openRuleFlyout: hostOpenRuleFlyout, closeRuleFlyout: hostCloseRuleFlyout } = host;

  const expandDoc = useCallback(
    (doc?: DataTableRecord) => {
      if (doc) {
        hostCloseRuleFlyout?.();
      }
      setExpandedDoc(doc);
    },
    [hostCloseRuleFlyout]
  );

  const {
    data: episodesData,
    dataView,
    isLoading,
    error: episodesError,
    sourceErrors: episodesSourceErrors,
    refetch: refetchEpisodes,
  } = useFetchAlertingEpisodesQuery({
    pageSize: fetchSize,
    services,
    filterState,
    sortState: episodesSort,
    timeRange,
    ...(extraSourceFields.length > 0 ? { extraSourceFields } : {}),
  });

  const loadedEpisodesCount = episodesData?.length ?? 0;
  const isEpisodeListCapped = showLimitedResultsNotice && loadedEpisodesCount >= fetchSize;

  const sort: SortOrder[] = useMemo(
    () => [[episodesSort.sortField, episodesSort.sortDirection]],
    [episodesSort.sortField, episodesSort.sortDirection]
  );

  const settings: UnifiedDataTableSettings = useMemo(
    () => ({ columns: columnSettings }),
    [columnSettings]
  );

  const onSort = useCallback(
    (nextSort: string[][]) => {
      if (!nextSort.length) {
        setSort(DEFAULT_EPISODES_TABLE_SORT);
        return;
      }
      const [field, dir] = nextSort[nextSort.length - 1];
      if (field != null && dir != null) {
        setSort({
          sortField: String(field),
          sortDirection: dir === 'asc' ? 'asc' : 'desc',
        });
      }
    },
    [setSort]
  );

  const ruleIds = useMemo(
    () => [...new Set((episodesData ?? []).map((row) => row['rule.id']))],
    [episodesData]
  );

  const { rulesCache, loading: isLoadingRules } = useAlertingRulesCache({ ruleIds, services });

  const onRuleNameClick = useMemo(() => {
    const open = onRuleNameClickProp ?? hostOpenRuleFlyout;
    if (!open) {
      return undefined;
    }
    return (ruleId: string, sourceRuleInfo?: { category?: string }) => {
      setExpandedDoc(undefined);
      open(ruleId, sourceRuleInfo, rulesCache[ruleId]);
    };
  }, [onRuleNameClickProp, hostOpenRuleFlyout, rulesCache]);

  const sourceDataViewsByRule = useAlertingRuleSourceDataViews({
    rules: rulesCache,
    dataViews: services.dataViews,
    http: services.http,
  });

  const defaultActions = useEpisodeActions({
    services,
    rulesCache,
    canWriteAlerts: host.canWriteAlerts,
  });

  const actions = actionsProp ?? defaultActions;

  const tableActions = useMemo(
    () => actions.filter(({ id }) => id !== OPEN_ALERT_EVENTS_HISTORY_ACTION_ID),
    [actions]
  );

  const rows = useMemo(() => episodesData?.map(alertEpisodeToDataTableRecord), [episodesData]);

  const totalHits = useMemo(() => {
    if (!showLimitedResultsNotice) {
      return loadedEpisodesCount;
    }
    return isEpisodeListCapped ? fetchSize + 1 : loadedEpisodesCount;
  }, [showLimitedResultsNotice, isEpisodeListCapped, loadedEpisodesCount, fetchSize]);

  const resolvedHeight = useMemo(
    () =>
      resolveTableHeight({
        height,
        minHeight,
        maxHeight,
        rowHeightLines: rowHeight,
        rowCount: loadedEpisodesCount,
        defaultRowHeightLines: DEFAULT_EPISODES_TABLE_CONFIG.rowHeight,
      }),
    [height, minHeight, maxHeight, rowHeight, loadedEpisodesCount]
  );

  const applyVisibleColumns = useCallback(
    (columnIds: string[]) => {
      const nextVisibleColumns = columnIds.filter(isEpisodesTableColumnId);
      setVisibleColumns(nextVisibleColumns);
      const nextSort = resolveSortForVisibleColumns(episodesSort, nextVisibleColumns);
      if (
        nextSort.sortField !== episodesSort.sortField ||
        nextSort.sortDirection !== episodesSort.sortDirection
      ) {
        setSort(nextSort);
      }
    },
    [episodesSort, setSort, setVisibleColumns]
  );

  const gridColumns = useMemo(
    () => (visibleColumns.length > 0 ? [EPISODES_TABLE_TIME_COLUMN_ID, ...visibleColumns] : []),
    [visibleColumns]
  );

  const [columnSelector] = useDataGridColumnSelector(
    SELECTOR_COLUMNS,
    { visibleColumns, setVisibleColumns: applyVisibleColumns },
    SELECTOR_OPTIONS,
    EPISODES_TABLE_COLUMN_LABELS
  );

  const groupTree = useMemo(
    () =>
      effectiveGroupBy.length > 0 && episodesData
        ? buildAlertGroupTree(episodesData, effectiveGroupBy, {
            rulesCache,
            sourceDataViewsByRule,
            additionalSource: additionalDataSource,
          })
        : [],
    [effectiveGroupBy, episodesData, rulesCache, sourceDataViewsByRule, additionalDataSource]
  );

  const [isGroupByOpen, setIsGroupByOpen] = useState(false);
  const [customGroupByFields, setCustomGroupByFieldsState] = useState<string[]>(() =>
    readCustomGroupByFieldsFromStorage(services.storage)
  );
  const handleCustomGroupByFieldsChange = useCallback(
    (nextCustomFields: string[]) => {
      setCustomGroupByFieldsState(nextCustomFields);
      writeCustomGroupByFieldsToStorage(services.storage, nextCustomFields);
    },
    [services.storage]
  );

  const groupBySelector = useMemo(
    () =>
      onGroupByChange ? (
        <AlertsGroupBySelector
          groupBy={effectiveGroupBy}
          onGroupByChange={onGroupByChange}
          http={services.http}
          alerts={episodesData}
          isOpen={isGroupByOpen}
          onOpenChange={setIsGroupByOpen}
          customFields={customGroupByFields}
          onCustomFieldsChange={handleCustomGroupByFieldsChange}
        />
      ) : null,
    [
      customGroupByFields,
      effectiveGroupBy,
      episodesData,
      handleCustomGroupByFieldsChange,
      isGroupByOpen,
      onGroupByChange,
      services.http,
    ]
  );

  const sortableColumns = useMemo<EuiDataGridColumn[]>(
    () =>
      [EPISODES_TABLE_TIME_COLUMN_ID, ...visibleColumns].map((id) => ({
        id,
        ...(NON_SORTABLE_COLUMN_IDS.has(id) ? { isSortable: false } : {}),
      })),
    [visibleColumns]
  );

  const outerSorting = useMemo<EuiDataGridSorting>(
    () => ({
      columns: [{ id: episodesSort.sortField, direction: episodesSort.sortDirection }],
      onSort: (nextSortingColumns) => {
        onSort(nextSortingColumns.map(({ id, direction }) => [id, direction]));
      },
    }),
    [episodesSort.sortDirection, episodesSort.sortField, onSort]
  );

  const sortingControl = useDataGridColumnSorting({
    columns: sortableColumns,
    displayValues: SORT_COLUMN_LABELS,
    schema: EMPTY_GRID_SCHEMA,
    schemaDetectors: EMPTY_GRID_SCHEMA_DETECTORS,
    sorting: outerSorting,
  });

  const [rowHeightInput, setRowHeightInput] = useState<number | undefined>(() =>
    rowHeight > 0 ? rowHeight : DEFAULT_EPISODES_TABLE_CONFIG.rowHeight
  );

  useEffect(() => {
    if (rowHeight > 0) {
      setRowHeightInput(rowHeight);
    }
  }, [rowHeight]);

  const displaySelectorOptions = useMemo(
    () => ({
      allowDensity: false,
      allowRowHeight: true,
      allowResetButton: false,
      customRender: () => (
        <RowHeightSettings
          rowHeight={rowHeight === ROWS_HEIGHT_OPTIONS.auto ? 'auto' : 'custom'}
          label={ALERTS_LIST_ROW_HEIGHT_LABEL}
          lineCountInput={rowHeightInput}
          onChangeRowHeight={(mode) => {
            setRowHeight(
              mode === 'auto'
                ? ROWS_HEIGHT_OPTIONS.auto
                : rowHeightInput && rowHeightInput > 0
                  ? rowHeightInput
                  : DEFAULT_EPISODES_TABLE_CONFIG.rowHeight
            );
          }}
          onChangeLineCountInput={(nextLines, isValid) => {
            if (isValid) {
              setRowHeight(nextLines);
            }
            setRowHeightInput(nextLines === 0 ? undefined : nextLines);
          }}
          data-test-subj="alertsCascadeRowHeightSettings"
        />
      ),
    }),
    [rowHeight, rowHeightInput, setRowHeight]
  );

  const [displaySelector] = useDataGridDisplaySelector(displaySelectorOptions, GRID_STYLE_OVERRIDE);

  const renderCustomToolbar = useMemo<UnifiedDataTableRenderCustomToolbar>(() => {
    const renderToolbar = getRenderCustomToolbarWithElements({
      leftSide: (
        <EuiFlexGroup
          alignItems="center"
          responsive={false}
          gutterSize="xs"
          css={css`
            ${logicalCSS('padding-horizontal', euiTheme.size.s)}
          `}
        >
          <EuiFlexItem grow={false}>
            {isEpisodeListCapped ? (
              <EuiToolTip content={EPISODES_LIST_ITEM_COUNT_CAPPED_TOOLTIP(fetchSize)}>
                <EuiText size="xs" data-test-subj="alertEpisodesItemCount" tabIndex={0}>
                  {EPISODES_LIST_ITEM_COUNT_CAPPED(fetchSize)}
                </EuiText>
              </EuiToolTip>
            ) : (
              <EuiText size="xs" data-test-subj="alertEpisodesItemCount">
                {EPISODES_LIST_ITEM_COUNT(loadedEpisodesCount)}
              </EuiText>
            )}
          </EuiFlexItem>
          {renderAdditionalToolbarControls ? (
            <>
              <EuiFlexItem grow={false}>
                <EuiText size="xs" color="subdued">
                  |
                </EuiText>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>{renderAdditionalToolbarControls()}</EuiFlexItem>
            </>
          ) : null}
        </EuiFlexGroup>
      ),
    });
    // The grid's own column control can only reorder, so the selector takes its toolbar slot.
    return (props) =>
      renderToolbar({
        ...props,
        toolbarProps: { ...props.toolbarProps, columnControl: columnSelector },
      });
  }, [
    columnSelector,
    euiTheme.size.s,
    fetchSize,
    isEpisodeListCapped,
    loadedEpisodesCount,
    renderAdditionalToolbarControls,
  ]);

  const renderDocumentView = useCallback<RenderDocumentViewCallback>(
    (hit, displayedRows) => {
      const pagination = getFlyoutPagination(displayedRows, hit.id, expandDoc);
      const isClassic = !episodeSupportsTimeline(dataTableRecordToEpisode(hit));
      /*
       * One frame for both kinds keeps the flyout open while paging between Classic and
       * Universal alerts; only the declared details inside it change.
       */
      return (
        <AlertDetailsFrame
          alertId={hit.id}
          onClose={closeFlyout}
          pagination={pagination}
          data-test-subj={
            isClassic
              ? CLASSIC_ALERT_DETAILS_FLYOUT_TEST_SUBJ
              : ALERT_EPISODE_DETAILS_FLYOUT_TEST_SUBJ
          }
        >
          {isClassic ? (
            <ClassicAlertDetailsFlyoutContent
              alertId={hit.flattened['episode.id'] as string}
              onClose={closeFlyout}
              services={{ http: services.http }}
              actions={actions}
              onSuccess={invalidateEpisodeQueries}
            />
          ) : (
            <AlertEpisodeDetailsFlyoutContent
              episodeId={hit.flattened['episode.id'] as string}
              groupHash={hit.flattened.group_hash as string | undefined}
              sourceId={hit.flattened.source_id as string | undefined}
              onClose={closeFlyout}
              actions={actions}
              getRuleDetailsHref={(ruleId) => getRuleDetailsHref(ruleId) ?? ''}
              getEpisodeDetailsHref={getEpisodeDetailsHref}
              services={{
                agentBuilder: services.agentBuilder,
                application: services.application,
                data: services.data,
                http: services.http,
                notifications: services.notifications,
                expressions: services.expressions,
                userProfile: services.userProfile,
                spaces: services.spaces,
                uiSettings: services.uiSettings,
                unifiedDocViewer: services.unifiedDocViewer,
                dataViews: services.dataViews,
              }}
            />
          )}
        </AlertDetailsFrame>
      );
    },
    [
      actions,
      closeFlyout,
      expandDoc,
      getEpisodeDetailsHref,
      getRuleDetailsHref,
      invalidateEpisodeQueries,
      services,
    ]
  );

  const rowAdditionalLeadingControls: RowControlColumn[] = useMemo(
    () =>
      tableActions.map((action) => ({
        id: action.id,
        isAvailable: ({ record }: RowControlRowProps) => {
          const episodes = [dataTableRecordToEpisode(record)];
          return action.showWhenDisabled?.({ episodes }) || action.isCompatible({ episodes });
        },
        render: (Control, { record }) => {
          const episodes = [dataTableRecordToEpisode(record)];
          if (action.renderMenuItem) {
            return (
              <Fragment key={action.id}>
                {action.renderMenuItem({
                  episodes,
                  onSuccess: invalidateEpisodeQueries,
                  surface: 'row_menu',
                })}
              </Fragment>
            );
          }
          const compatible = action.isCompatible({ episodes });
          const disabled = !compatible;
          const control = (
            <Control
              iconType={action.iconType}
              label={action.displayName}
              disabled={disabled}
              onClick={() => action.execute({ episodes, onSuccess: invalidateEpisodeQueries })}
              tooltipContent={disabled ? undefined : action.displayName}
            />
          );
          if (disabled && action.disabledTooltip) {
            return (
              <EuiToolTip content={action.disabledTooltip}>
                <span tabIndex={0} css={{ display: 'contents' }}>
                  {control}
                </span>
              </EuiToolTip>
            );
          }
          return control;
        },
      })),
    [tableActions, invalidateEpisodeQueries]
  );

  const customBulkActions = useEpisodesBulkActions({
    actions: tableActions,
    episodesData,
    onSuccess: invalidateEpisodeQueries,
  });

  const externalCustomRenderers = useMemo<CustomCellRenderer>(
    () => ({
      'episode.status': (props) => <EpisodeStatusCell {...props} />,
      alerting_source: (props) => <EpisodeSourceCell {...props} />,
      [SUPPRESSED_COLUMN_ID]: (props) => <EpisodeSuppressedCell {...props} />,
      duration: (props) => <EpisodeDurationCell {...props} />,
      reason: (props) => <EpisodeReasonCell {...props} />,
      severity: (props) => <EpisodeSeverityCell {...props} />,
      tags: (props) => <EpisodeTagsCell {...props} />,
      rule_tags: (props) => (
        <EpisodeRuleTagsCell {...props} rulesCache={rulesCache} isLoadingRules={isLoadingRules} />
      ),
      'rule.id': (props) => (
        <EpisodeRuleCell
          {...props}
          rulesCache={rulesCache}
          isLoadingRules={isLoadingRules}
          getRuleDetailsHref={getRuleDetailsHref}
          onRuleNameClick={onRuleNameClick}
          sourceDataViewsByRule={sourceDataViewsByRule}
        />
      ),
      grouping: (props) => (
        <EpisodeGroupingCell
          {...props}
          rulesCache={rulesCache}
          isLoadingRules={isLoadingRules}
          sourceDataViewsByRule={sourceDataViewsByRule}
        />
      ),
      assignees: (props) => {
        const assigneeUid = props.row.flattened.last_assignee_uid as string | undefined;
        return (
          <AlertEpisodeAssigneeCell assigneeUid={assigneeUid} userProfile={services.userProfile} />
        );
      },
    }),
    [
      rulesCache,
      isLoadingRules,
      getRuleDetailsHref,
      onRuleNameClick,
      services.userProfile,
      sourceDataViewsByRule,
    ]
  );

  const copyValueConverters = useMemo(
    () =>
      createAlertsTableValueConverters({
        rulesCache,
        severityRegistryMap,
        alertSources,
        queryClient,
        sourceDataViewsByRule,
      }),
    [rulesCache, severityRegistryMap, alertSources, queryClient, sourceDataViewsByRule]
  );

  const sharedGridProps = useMemo<SharedAlertsGridProps | undefined>(
    () =>
      dataView
        ? {
            ariaLabelledBy: ariaLabelId,
            consumer: EPISODES_TABLE_CONSUMER,
            settings,
            gridStyleOverride: GRID_STYLE_OVERRIDE,
            rowLineHeightOverride: TABLE_ROW_LINE_HEIGHT,
            dataView,
            columns: gridColumns,
            onSetColumns: applyVisibleColumns,
            isColumnSelectorEnabled: false,
            showTimeCol: !!dataView.timeFieldName,
            customGridColumnsConfiguration: CUSTOM_GRID_COLUMNS_CONFIGURATION,
            externalCustomRenderers,
            copyValueConverters,
            isPaginationEnabled: true,
            paginationMode: 'singlePage',
            sampleSizeState: fetchSize,
            isSortEnabled: true,
            sort,
            onSort,
            onResize: handleColumnResize,
            rowHeightState: rowHeight,
            onUpdateRowHeight: setRowHeight,
            configRowHeight: DEFAULT_EPISODES_TABLE_CONFIG.rowHeight,
            customBulkActions,
            hideDefaultBulkActions: true,
            rowAdditionalLeadingControls,
            visibleRowLeadingControls: 3,
            enableComparisonMode: false,
            services,
            setExpandedDoc: expandDoc,
            renderDocumentView,
          }
        : undefined,
    [
      applyVisibleColumns,
      ariaLabelId,
      copyValueConverters,
      customBulkActions,
      dataView,
      expandDoc,
      externalCustomRenderers,
      fetchSize,
      gridColumns,
      handleColumnResize,
      onSort,
      renderDocumentView,
      rowAdditionalLeadingControls,
      rowHeight,
      services,
      setRowHeight,
      settings,
      sort,
    ]
  );

  const renderLeafTable = useCallback(
    (
      leafAlerts: AlertEpisode[],
      _groupNode: AlertGroupNode,
      leafContext: AlertCascadeLeafContext
    ) =>
      sharedGridProps ? (
        <LeafAlertsDataTable
          alerts={leafAlerts}
          rowHeight={rowHeight}
          expandedDoc={expandedDoc}
          sharedGridProps={sharedGridProps}
          leafContext={leafContext}
        />
      ) : null,
    [expandedDoc, rowHeight, sharedGridProps]
  );

  return (
    <CellActionsProvider
      getTriggerCompatibleActions={services.uiActions.getTriggerCompatibleActions}
    >
      <EuiScreenReaderOnly>
        <span id={ariaLabelId}>{EPISODES_LIST_TABLE_ARIA_LABEL}</span>
      </EuiScreenReaderOnly>
      {hasFetchError(episodesError, episodesSourceErrors) && (
        <EpisodesFetchErrorCallOut
          title={EPISODES_LIST_FETCH_ERROR}
          onRetry={refetchEpisodes}
          data-test-subj="alertingV2EpisodesListFetchError"
        />
      )}
      {!sharedGridProps ? (
        <EuiLoadingSpinner data-test-subj="alertingV2EpisodesListTable-loading" />
      ) : effectiveGroupBy.length > 0 ? (
        <GroupedAlertsCascadeView
          groups={groupTree}
          groupBy={effectiveGroupBy}
          totalAlertsCount={loadedEpisodesCount}
          isAlertListCapped={isEpisodeListCapped}
          fetchSize={fetchSize}
          isLoading={isLoading}
          isLoadingRules={isLoadingRules}
          rulesCache={rulesCache}
          sourceDataViewsByRule={sourceDataViewsByRule}
          actions={tableActions}
          onActionSuccess={invalidateEpisodeQueries}
          groupBySelector={groupBySelector}
          columnControl={columnSelector}
          columnSortingControl={sortingControl}
          displayControl={displaySelector}
          renderAdditionalToolbarControls={renderAdditionalToolbarControls}
          renderLeafTable={renderLeafTable}
        />
      ) : (
        <UnifiedDataTable
          {...sharedGridProps}
          css={getTableCss(euiTheme, resolvedHeight)}
          rows={rows}
          totalHits={totalHits}
          loadingState={isLoading ? DataLoadingState.loading : DataLoadingState.loaded}
          expandedDoc={expandedDoc}
          externalAdditionalControls={groupBySelector}
          renderCustomToolbar={renderCustomToolbar}
        />
      )}
    </CellActionsProvider>
  );
};
