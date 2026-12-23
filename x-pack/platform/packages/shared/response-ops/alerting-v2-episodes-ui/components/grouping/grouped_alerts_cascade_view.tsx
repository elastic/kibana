/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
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
  useEuiTheme,
  type EuiContextMenuPanelDescriptor,
  type EuiContextMenuPanelItemDescriptor,
} from '@elastic/eui';
import {
  DataCascade,
  DataCascadeRow,
  DataCascadeRowCell,
  type DataCascadeProps,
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
  renderLeafTable: (alerts: AlertEpisode[], groupNode: AlertGroupNode) => ReactNode;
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

  const cascadeGroups = useMemo(
    () => groupBy.map((field, index) => toCascadeColumnKey(index, field)),
    [groupBy]
  );
  const cascadeData = useMemo(
    () => toCascadeNodes(groups, cascadeGroups, {}),
    [groups, cascadeGroups]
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
    [fetchSize, groups.length, isAlertListCapped, renderAdditionalToolbarControls, totalAlertsCount]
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
        node={rowData.node}
        showFieldPrefix={showFieldPrefix}
        isLoadingRules={isLoadingRules}
        rulesCache={rulesCache}
        sourceDataViewsByRule={sourceDataViewsByRule}
      />
    ),
    [isLoadingRules, rulesCache, showFieldPrefix, sourceDataViewsByRule]
  );

  const rowHeaderMetaSlots = useCallback<
    NonNullable<
      DataCascadeRowProps<AlertCascadeGroupNode, AlertCascadeLeafNode>['rowHeaderMetaSlots']
    >
  >(({ rowData, rowDepth }) => {
    const { node } = rowData;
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
  }, []);

  const rowHeaderActions = useCallback<
    NonNullable<
      DataCascadeRowProps<AlertCascadeGroupNode, AlertCascadeLeafNode>['rowHeaderActions']
    >
  >(
    ({ rowData }) => {
      const alerts = collectGroupAlerts(rowData.node);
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
          'aria-label': getAlertsGroupTakeActionAriaLabel(rowData.node.label),
          'data-test-subj': `alertsGroupTakeActionButton-${rowData.node.id}`,
          onClick: (event) => {
            event.stopPropagation();
            if (event.currentTarget instanceof HTMLElement) {
              toggleActionMenu(rowData.node, event.currentTarget);
            }
          },
        },
      ];
    },
    [bulkActions, toggleActionMenu]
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

  const cascadeLeafRenderer = useCallback<
    DataCascadeRowCellProps<AlertCascadeGroupNode, AlertCascadeLeafNode>['children']
  >(
    ({ data }) => {
      const leaf = data?.[0];
      if (!leaf) {
        return null;
      }
      return (
        <div data-test-subj={`alertsCascadeLeafTable-${leaf.node.key}`}>
          {renderLeafTable(leaf.node.alerts, leaf.node)}
        </div>
      );
    },
    [renderLeafTable]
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

      {groups.length === 0 && !isLoading ? (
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
          <DataCascade<AlertCascadeGroupNode, AlertCascadeLeafNode>
            size="s"
            allowMultipleRowToggle
            data={cascadeData}
            cascadeGroups={cascadeGroups}
            initialGroupColumn={cascadeGroups}
            customTableHeader={customTableHeader}
          >
            <DataCascadeRow<AlertCascadeGroupNode, AlertCascadeLeafNode>
              rowHeaderTitleSlot={rowHeaderTitleSlot}
              rowHeaderMetaSlots={rowHeaderMetaSlots}
              rowHeaderActions={bulkActions.length > 0 ? rowHeaderActions : undefined}
              onCascadeGroupNodeExpanded={onCascadeGroupNodeExpanded}
            >
              <DataCascadeRowCell<AlertCascadeGroupNode, AlertCascadeLeafNode>
                onCascadeLeafNodeExpanded={onCascadeLeafNodeExpanded}
              >
                {cascadeLeafRenderer}
              </DataCascadeRowCell>
            </DataCascadeRow>
          </DataCascade>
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
