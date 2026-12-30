/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { css } from '@emotion/react';
import {
  EuiBadge,
  EuiContextMenu,
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiFlexItem,
  EuiProgress,
  EuiText,
  EuiToolTip,
  EuiWrappingPopover,
  logicalCSS,
  useEuiTheme,
  type EuiContextMenuPanelDescriptor,
  type EuiContextMenuPanelItemDescriptor,
} from '@elastic/eui';
import {
  DataCascade,
  DataCascadeRow,
  DataCascadeRowCell,
  toRestorableState,
  type ChildVirtualizerController,
  type DataCascadeImplRef,
  type DataCascadeProps,
  type DataCascadeRestorableState,
  type DataCascadeRowCellProps,
  type DataCascadeRowProps,
  type GroupNode,
  type LeafNode,
} from '@kbn/shared-ux-document-data-cascade';
import { getRenderCustomToolbarWithElements } from '@kbn/unified-data-table';
import type { DataView } from '@kbn/data-views-plugin/common';
import type { EpisodeAction } from '../../actions';
import type { AlertEpisode } from '../../queries/episodes_query';
import { collectGroupAlerts, type AlertGroupNode } from '../../utils/alert_grouping';
import {
  ALERTS_GROUP_ALERTS_SLOT_LABEL,
  ALERTS_GROUP_BY_EMPTY_DESCRIPTION,
  ALERTS_GROUP_BY_EMPTY_TITLE,
  ALERTS_GROUP_GROUPS_SLOT_LABEL,
  ALERTS_GROUP_TAKE_ACTION_BUTTON,
  EPISODES_LIST_ITEM_COUNT,
  EPISODES_LIST_ITEM_COUNT_CAPPED,
  EPISODES_LIST_ITEM_COUNT_CAPPED_TOOLTIP,
  getAlertsGroupCountLabel,
  getAlertsGroupTakeActionAriaLabel,
} from '../translations';
import { GroupHeaderContent, type CachedRule } from './group_header_content';

const GROUP_ACTION_MENU_PANEL_ID = 'alertsGroupActionMenuPanel';

const toCascadeColumnKey = (level: number, field: string): string => `group_${level}:${field}`;

type AlertCascadeGroupNode = GroupNode & {
  node: AlertGroupNode;
  children?: AlertCascadeGroupNode[];
};

type AlertCascadeLeafNode = LeafNode & { node: AlertGroupNode };

interface ActiveActionMenuState {
  node: AlertGroupNode;
  anchor: HTMLElement;
}

export interface AlertCascadeLeafContext {
  cellId: string;
  rowIndex: number;
  virtualizerController: ChildVirtualizerController;
}

export interface GroupedAlertsCascadeViewProps {
  groups: readonly AlertGroupNode[];
  groupBy: readonly string[];
  totalAlertsCount: number;
  isAlertListCapped: boolean;
  fetchSize: number;
  isLoading: boolean;
  isLoadingRules: boolean;
  rulesCache: Record<string, CachedRule>;
  sourceDataViewsByRule?: Map<string, DataView>;
  actions?: readonly EpisodeAction[];
  onActionSuccess?: () => void;
  groupBySelector?: ReactNode;
  columnControl?: ReactNode;
  columnSortingControl?: ReactNode;
  displayControl?: ReactNode;
  renderAdditionalToolbarControls?: () => ReactNode;
  renderLeafTable: (
    alerts: AlertEpisode[],
    groupNode: AlertGroupNode,
    leafContext: AlertCascadeLeafContext
  ) => ReactNode;
}

const toCascadeNodes = (
  nodes: readonly AlertGroupNode[],
  cascadeGroups: readonly string[],
  ancestorKeys: Readonly<Record<string, string>>
): AlertCascadeGroupNode[] =>
  nodes.map((node) => {
    const columnKey = cascadeGroups[node.level] ?? toCascadeColumnKey(node.level, node.field);
    const pathKeys = { ...ancestorKeys, [columnKey]: node.key };
    return {
      ...pathKeys,
      id: node.id,
      node,
      ...(node.children.length > 0
        ? { children: toCascadeNodes(node.children, cascadeGroups, pathKeys) }
        : {}),
    };
  });

const indexGroupTree = (
  nodes: readonly AlertGroupNode[],
  parentId: string | null,
  nodesById: Map<string, AlertGroupNode>,
  parentIdById: Map<string, string | null>
): void => {
  for (const node of nodes) {
    nodesById.set(node.id, node);
    parentIdById.set(node.id, parentId);
    if (node.children.length > 0) {
      indexGroupTree(node.children, node.id, nodesById, parentIdById);
    }
  }
};

const buildTreeStructureKey = (nodes: readonly AlertGroupNode[]): string =>
  nodes
    .map((node) =>
      node.children.length > 0
        ? `${JSON.stringify(node.id)}[${buildTreeStructureKey(node.children)}]`
        : JSON.stringify(node.id)
    )
    .join(',');

const buildRestorableExpanded = (
  previousExpanded: DataCascadeRestorableState['expanded'],
  mountedLeafIds: ReadonlySet<string>,
  previousParentIdById: ReadonlyMap<string, string | null>,
  nodesById: ReadonlyMap<string, AlertGroupNode>,
  parentIdById: ReadonlyMap<string, string | null>
): Record<string, boolean> => {
  const candidateExpanded: Record<string, boolean> = {};
  if (previousExpanded) {
    for (const [id, isExpanded] of Object.entries(previousExpanded)) {
      if (isExpanded) {
        candidateExpanded[id] = true;
      }
    }
  }
  for (const leafId of mountedLeafIds) {
    if (nodesById.has(leafId)) {
      candidateExpanded[leafId] = true;
    }
    let parentId = previousParentIdById.get(leafId) ?? parentIdById.get(leafId) ?? null;
    while (parentId !== null) {
      if (nodesById.has(parentId)) {
        candidateExpanded[parentId] = true;
      }
      parentId = previousParentIdById.get(parentId) ?? parentIdById.get(parentId) ?? null;
    }
  }

  const validExpanded: Record<string, boolean> = {};
  for (const id of Object.keys(candidateExpanded)) {
    if (!nodesById.has(id)) {
      continue;
    }
    let ancestorsValid = true;
    let parentId = parentIdById.get(id) ?? null;
    while (parentId !== null) {
      if (!candidateExpanded[parentId] || !nodesById.has(parentId)) {
        ancestorsValid = false;
        break;
      }
      parentId = parentIdById.get(parentId) ?? null;
    }
    if (ancestorsValid) {
      validExpanded[id] = true;
    }
  }
  return validExpanded;
};

interface CascadeInstanceState {
  groupByKey: string;
  treeStructureKey: string;
  resetKey: number;
  cascadeData: AlertCascadeGroupNode[];
  parentIdById: ReadonlyMap<string, string | null>;
  initialState: DataCascadeRestorableState | undefined;
  mountedLeafIds: Set<string>;
  hasSnapshotEmitted: boolean;
}

interface AlertCascadeLeafRenderContextValue {
  nodesById: ReadonlyMap<string, AlertGroupNode>;
  renderLeafTable: GroupedAlertsCascadeViewProps['renderLeafTable'];
  mountedLeafIds: Set<string>;
}

const AlertCascadeLeafRenderContext = createContext<AlertCascadeLeafRenderContextValue | null>(
  null
);

const AlertCascadeLeafCell: DataCascadeRowCellProps<
  AlertCascadeGroupNode,
  AlertCascadeLeafNode
>['children'] = ({ data, cellId, rowIndex, virtualizerController }) => {
  const leafContext = useContext(AlertCascadeLeafRenderContext);
  const leaf = data?.[0];
  const leafId = leaf?.id;
  const mountedLeafIds = leafContext?.mountedLeafIds;

  useEffect(() => {
    if (!leafId || !mountedLeafIds) {
      return;
    }
    mountedLeafIds.add(leafId);
    return () => {
      mountedLeafIds.delete(leafId);
    };
  }, [leafId, mountedLeafIds]);

  if (!leaf || !leafContext) {
    return null;
  }

  const latestNode = leafContext.nodesById.get(leaf.id) ?? leaf.node;
  return (
    <div data-test-subj={`alertsCascadeLeafTable-${latestNode.key}`}>
      {leafContext.renderLeafTable(latestNode.alerts, latestNode, {
        cellId,
        rowIndex,
        virtualizerController,
      })}
    </div>
  );
};

export const GroupedAlertsCascadeView = ({
  groups,
  groupBy,
  totalAlertsCount,
  isAlertListCapped,
  fetchSize,
  isLoading,
  isLoadingRules,
  rulesCache,
  sourceDataViewsByRule,
  actions,
  onActionSuccess,
  groupBySelector,
  columnControl,
  columnSortingControl,
  displayControl,
  renderAdditionalToolbarControls,
  renderLeafTable,
}: GroupedAlertsCascadeViewProps): React.ReactElement => {
  const { euiTheme } = useEuiTheme();

  const groupByKey = JSON.stringify(groupBy);
  const cascadeGroups = useMemo(
    () =>
      (JSON.parse(groupByKey) as string[]).map((field, index) => toCascadeColumnKey(index, field)),
    [groupByKey]
  );

  const { nodesById, parentIdById, treeStructureKey } = useMemo(() => {
    const nextNodesById = new Map<string, AlertGroupNode>();
    const nextParentIdById = new Map<string, string | null>();
    indexGroupTree(groups, null, nextNodesById, nextParentIdById);
    return {
      nodesById: nextNodesById,
      parentIdById: nextParentIdById,
      treeStructureKey: buildTreeStructureKey(groups),
    };
  }, [groups]);

  const cascadeRef = useRef<DataCascadeImplRef<AlertCascadeGroupNode, AlertCascadeLeafNode> | null>(
    null
  );
  const cascadeStateRef = useRef<CascadeInstanceState | null>(null);
  if (cascadeStateRef.current === null) {
    cascadeStateRef.current = {
      groupByKey,
      treeStructureKey,
      resetKey: 0,
      cascadeData: toCascadeNodes(groups, cascadeGroups, {}),
      parentIdById,
      initialState: undefined,
      mountedLeafIds: new Set(),
      hasSnapshotEmitted: false,
    };
  } else if (cascadeStateRef.current.groupByKey !== groupByKey) {
    cascadeStateRef.current = {
      groupByKey,
      treeStructureKey,
      resetKey: cascadeStateRef.current.resetKey + 1,
      cascadeData: toCascadeNodes(groups, cascadeGroups, {}),
      parentIdById,
      initialState: undefined,
      mountedLeafIds: new Set(),
      hasSnapshotEmitted: false,
    };
  } else if (cascadeStateRef.current.treeStructureKey !== treeStructureKey) {
    const prev = cascadeStateRef.current;
    const snapshotStore = cascadeRef.current?.getUISnapshotStore() ?? null;
    const liveRestorable =
      prev.hasSnapshotEmitted && snapshotStore
        ? toRestorableState(snapshotStore.getSnapshot())
        : prev.initialState;
    const mergedExpanded = buildRestorableExpanded(
      liveRestorable?.expanded,
      prev.mountedLeafIds,
      prev.parentIdById,
      nodesById,
      parentIdById
    );
    const hasExpanded = Object.keys(mergedExpanded).length > 0;
    const scrollRect =
      liveRestorable?.scrollRect &&
      liveRestorable.scrollRect.width > 0 &&
      liveRestorable.scrollRect.height > 0
        ? liveRestorable.scrollRect
        : undefined;
    const scrollAnchorItemIndex =
      liveRestorable?.scrollAnchorItemIndex != null && liveRestorable.scrollAnchorItemIndex > 0
        ? liveRestorable.scrollAnchorItemIndex
        : undefined;
    const nextInitialState: DataCascadeRestorableState | undefined =
      hasExpanded || scrollRect || scrollAnchorItemIndex !== undefined
        ? {
            ...(hasExpanded ? { expanded: mergedExpanded } : {}),
            ...(scrollRect ? { scrollRect } : {}),
            ...(scrollAnchorItemIndex !== undefined ? { scrollAnchorItemIndex } : {}),
          }
        : undefined;

    cascadeStateRef.current = {
      groupByKey,
      treeStructureKey,
      resetKey: prev.resetKey + 1,
      cascadeData: toCascadeNodes(groups, cascadeGroups, {}),
      parentIdById,
      initialState: nextInitialState,
      mountedLeafIds: new Set(),
      hasSnapshotEmitted: false,
    };
  }

  const cascadeState = cascadeStateRef.current;
  const cascadeKey = `${cascadeState.groupByKey}:${cascadeState.resetKey}`;
  const isEmpty = groups.length === 0 && !isLoading;

  useEffect(() => {
    if (isEmpty) {
      return;
    }
    const snapshotStore = cascadeRef.current?.getUISnapshotStore();
    if (!snapshotStore) {
      return;
    }
    return snapshotStore.subscribe(() => {
      cascadeState.hasSnapshotEmitted = true;
    });
  }, [cascadeKey, cascadeState, isEmpty]);

  const leafRenderContextValue = useMemo<AlertCascadeLeafRenderContextValue>(
    () => ({
      nodesById,
      renderLeafTable,
      mountedLeafIds: cascadeState.mountedLeafIds,
    }),
    [cascadeState.mountedLeafIds, nodesById, renderLeafTable]
  );

  const bulkActions = useMemo(
    () => (actions ?? []).filter((action) => action.supportsBulk !== false),
    [actions]
  );

  const [activeActionMenu, setActiveActionMenu] = useState<ActiveActionMenuState | null>(null);

  const closeActionMenu = useCallback(() => {
    setActiveActionMenu(null);
  }, []);

  const toggleActionMenu = useCallback((node: AlertGroupNode, anchor: HTMLElement) => {
    setActiveActionMenu((prev) => (prev?.node.id === node.id ? null : { node, anchor }));
  }, []);

  useEffect(() => {
    closeActionMenu();
  }, [groups, closeActionMenu]);

  const activeActionMenuItems = useMemo<EuiContextMenuPanelItemDescriptor[]>(() => {
    if (!activeActionMenu) {
      return [];
    }
    const alerts = collectGroupAlerts(activeActionMenu.node);
    if (alerts.length === 0) {
      return [];
    }

    return bulkActions.reduce<EuiContextMenuPanelItemDescriptor[]>((items, action) => {
      const disabledReason = action.getBulkDisabledReason?.(alerts);
      if (disabledReason === undefined && !action.isCompatible({ episodes: alerts })) {
        return items;
      }

      items.push({
        name: action.displayName,
        icon: action.iconType,
        disabled: disabledReason !== undefined,
        toolTipContent: disabledReason,
        'data-test-subj': `alertsGroupAction-${activeActionMenu.node.id}-${action.id}`,
        onClick: () => {
          closeActionMenu();
          void action.execute({ episodes: alerts, onSuccess: onActionSuccess });
        },
      });
      return items;
    }, []);
  }, [activeActionMenu, bulkActions, closeActionMenu, onActionSuccess]);

  const actionMenuPanels = useMemo<EuiContextMenuPanelDescriptor[]>(
    () => [
      {
        id: GROUP_ACTION_MENU_PANEL_ID,
        items: activeActionMenuItems,
      },
    ],
    [activeActionMenuItems]
  );

  const showFieldPrefix = groupBy.length > 1;

  const renderCascadeToolbar = useMemo(
    () =>
      getRenderCustomToolbarWithElements({
        leftSide: (
          <EuiFlexGroup
            alignItems="center"
            responsive={false}
            gutterSize="xs"
            css={css`
              ${logicalCSS('padding-horizontal', euiTheme.size.s)}
            `}
            data-test-subj="alertsCascadeViewToolbar"
          >
            <EuiFlexItem grow={false}>
              {isAlertListCapped ? (
                <EuiToolTip content={EPISODES_LIST_ITEM_COUNT_CAPPED_TOOLTIP(fetchSize)}>
                  <EuiText size="xs" data-test-subj="alertEpisodesItemCount" tabIndex={0}>
                    {EPISODES_LIST_ITEM_COUNT_CAPPED(fetchSize)}
                  </EuiText>
                </EuiToolTip>
              ) : (
                <EuiText size="xs" data-test-subj="alertEpisodesItemCount">
                  {EPISODES_LIST_ITEM_COUNT(totalAlertsCount)}
                </EuiText>
              )}
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiText size="xs" color="subdued">
                |
              </EuiText>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiText size="xs" data-test-subj="alertEpisodesGroupCount">
                {getAlertsGroupCountLabel(groups.length)}
              </EuiText>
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
      }),
    [
      euiTheme.size.s,
      fetchSize,
      groups.length,
      isAlertListCapped,
      renderAdditionalToolbarControls,
      totalAlertsCount,
    ]
  );

  const renderToolbar = useCallback(
    () =>
      renderCascadeToolbar({
        toolbarProps: {
          hasRoomForGridControls: true,
          columnControl: columnControl ?? null,
          columnSortingControl: columnSortingControl ?? null,
          displayControl: displayControl ?? null,
          fullScreenControl: null,
          keyboardShortcutsControl: null,
        },
        gridProps: {
          additionalControls: groupBySelector,
        },
      }),
    [columnControl, columnSortingControl, displayControl, groupBySelector, renderCascadeToolbar]
  );

  const customTableHeader = useCallback<
    NonNullable<DataCascadeProps<AlertCascadeGroupNode, AlertCascadeLeafNode>['customTableHeader']>
  >(() => renderToolbar(), [renderToolbar]);

  const rowHeaderTitleSlot = useCallback<
    DataCascadeRowProps<AlertCascadeGroupNode, AlertCascadeLeafNode>['rowHeaderTitleSlot']
  >(
    ({ rowData }) => (
      <GroupHeaderContent
        node={nodesById.get(rowData.id) ?? rowData.node}
        showFieldPrefix={showFieldPrefix}
        isLoadingRules={isLoadingRules}
        rulesCache={rulesCache}
        sourceDataViewsByRule={sourceDataViewsByRule}
      />
    ),
    [isLoadingRules, nodesById, rulesCache, showFieldPrefix, sourceDataViewsByRule]
  );

  const rowHeaderMetaSlots = useCallback<
    NonNullable<
      DataCascadeRowProps<AlertCascadeGroupNode, AlertCascadeLeafNode>['rowHeaderMetaSlots']
    >
  >(
    ({ rowData, rowDepth }) => {
      const node = nodesById.get(rowData.id) ?? rowData.node;
      const slots: ReactNode[] = [];

      const renderCountSlot = (label: string, count: number, testSubj: string) => (
        <EuiFlexGroup
          alignItems="center"
          gutterSize="xs"
          responsive={false}
          data-test-subj={testSubj}
        >
          <EuiFlexItem grow={false}>
            <EuiText size="xs" color="subdued">
              {label}
            </EuiText>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiBadge color="hollow">{count}</EuiBadge>
          </EuiFlexItem>
        </EuiFlexGroup>
      );

      if (node.children.length > 0) {
        slots.push(
          renderCountSlot(
            ALERTS_GROUP_GROUPS_SLOT_LABEL,
            node.children.length,
            `alertsGroupSubgroupCount-${rowDepth}`
          )
        );
      }

      slots.push(
        renderCountSlot(
          ALERTS_GROUP_ALERTS_SLOT_LABEL,
          node.count,
          `alertsGroupAlertCount-${rowDepth}`
        )
      );

      return slots;
    },
    [nodesById]
  );

  const rowHeaderActions = useCallback<
    NonNullable<
      DataCascadeRowProps<AlertCascadeGroupNode, AlertCascadeLeafNode>['rowHeaderActions']
    >
  >(
    ({ rowData }) => {
      const node = nodesById.get(rowData.id) ?? rowData.node;
      const alerts = collectGroupAlerts(node);
      if (alerts.length === 0) {
        return [];
      }

      const hasAvailableAction = bulkActions.some(
        (action) =>
          action.getBulkDisabledReason?.(alerts) !== undefined ||
          action.isCompatible({ episodes: alerts })
      );
      if (!hasAvailableAction) {
        return [];
      }

      return [
        {
          iconType: 'chevronSingleDown',
          iconSide: 'right',
          label: ALERTS_GROUP_TAKE_ACTION_BUTTON,
          'aria-label': getAlertsGroupTakeActionAriaLabel(node.label),
          'data-test-subj': `alertsGroupTakeActionButton-${node.id}`,
          onClick: (event) => {
            event.stopPropagation();
            if (event.currentTarget instanceof HTMLElement) {
              toggleActionMenu(node, event.currentTarget);
            }
          },
        },
      ];
    },
    [bulkActions, nodesById, toggleActionMenu]
  );

  const onCascadeGroupNodeExpanded = useCallback<
    DataCascadeRowProps<AlertCascadeGroupNode, AlertCascadeLeafNode>['onCascadeGroupNodeExpanded']
  >(async ({ row }) => row.children ?? [], []);

  const onCascadeLeafNodeExpanded = useCallback<
    DataCascadeRowCellProps<
      AlertCascadeGroupNode,
      AlertCascadeLeafNode
    >['onCascadeLeafNodeExpanded']
  >(async ({ row }) => [{ id: row.id, node: row.node }], []);

  const cascadeRowCellElement = useMemo(
    () => (
      <DataCascadeRowCell<AlertCascadeGroupNode, AlertCascadeLeafNode>
        onCascadeLeafNodeExpanded={onCascadeLeafNodeExpanded}
      >
        {AlertCascadeLeafCell}
      </DataCascadeRowCell>
    ),
    [onCascadeLeafNodeExpanded]
  );

  return (
    <div
      data-test-subj="alertsCascadeView"
      css={css`
        display: flex;
        flex-direction: column;
        block-size: 100%;
        min-block-size: 0;
      `}
    >
      {isLoading ? (
        <EuiProgress size="xs" color="accent" data-test-subj="alertsCascadeViewLoading" />
      ) : null}

      {isEmpty ? (
        <>
          <div
            css={css`
              padding-block-end: ${euiTheme.size.s};
            `}
          >
            {renderToolbar()}
          </div>
          <EuiEmptyPrompt
            title={<h3>{ALERTS_GROUP_BY_EMPTY_TITLE}</h3>}
            body={<p>{ALERTS_GROUP_BY_EMPTY_DESCRIPTION}</p>}
            titleSize="xs"
            data-test-subj="alertsCascadeViewEmpty"
          />
        </>
      ) : (
        <div
          css={css`
            display: flex;
            flex: 1;
            min-block-size: 0;
            border-radius: ${euiTheme.border.radius.panel};
            overflow: hidden;
          `}
        >
          <AlertCascadeLeafRenderContext.Provider value={leafRenderContextValue}>
            <DataCascade<AlertCascadeGroupNode, AlertCascadeLeafNode>
              key={cascadeKey}
              ref={cascadeRef}
              size="s"
              allowMultipleRowToggle
              data={cascadeState.cascadeData}
              cascadeGroups={cascadeGroups}
              initialGroupColumn={cascadeGroups}
              initialState={cascadeState.initialState}
              customTableHeader={customTableHeader}
            >
              <DataCascadeRow<AlertCascadeGroupNode, AlertCascadeLeafNode>
                rowHeaderTitleSlot={rowHeaderTitleSlot}
                rowHeaderMetaSlots={rowHeaderMetaSlots}
                rowHeaderActions={bulkActions.length > 0 ? rowHeaderActions : undefined}
                onCascadeGroupNodeExpanded={onCascadeGroupNodeExpanded}
              >
                {cascadeRowCellElement}
              </DataCascadeRow>
            </DataCascade>
          </AlertCascadeLeafRenderContext.Provider>
          {activeActionMenu && activeActionMenuItems.length > 0 ? (
            <EuiWrappingPopover
              key={activeActionMenu.node.id}
              button={activeActionMenu.anchor}
              isOpen
              closePopover={closeActionMenu}
              panelPaddingSize="none"
              aria-label={getAlertsGroupTakeActionAriaLabel(activeActionMenu.node.label)}
              data-test-subj="alertsGroupTakeActionPopover"
            >
              <EuiContextMenu
                initialPanelId={GROUP_ACTION_MENU_PANEL_ID}
                panels={actionMenuPanels}
                data-test-subj="alertsGroupTakeActionMenu"
              />
            </EuiWrappingPopover>
          ) : null}
        </div>
      )}
    </div>
  );
};
