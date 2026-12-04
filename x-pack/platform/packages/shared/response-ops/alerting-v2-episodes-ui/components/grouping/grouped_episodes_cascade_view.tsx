/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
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
import type { EpisodeGroupNode } from '../../utils/episode_grouping';
import {
  EPISODES_GROUP_ALERTS_SLOT_LABEL,
  EPISODES_GROUP_BY_EMPTY_DESCRIPTION,
  EPISODES_GROUP_BY_EMPTY_TITLE,
  EPISODES_GROUP_GROUPS_SLOT_LABEL,
  EPISODES_GROUP_TAKE_ACTION_BUTTON,
  EPISODES_LIST_ITEM_COUNT,
  EPISODES_LIST_ITEM_COUNT_CAPPED,
  EPISODES_LIST_ITEM_COUNT_CAPPED_TOOLTIP,
  getEpisodesGroupCountLabel,
  getEpisodesGroupTakeActionAriaLabel,
} from '../translations';
import { GroupHeaderContent, type CachedRule } from './group_header_content';

const GROUP_ACTION_MENU_PANEL_ID = 'episodesGroupActionMenuPanel';

/**
 * A cascade group row. `DataCascade` reads `id`, `children`, and one key per selected group-by
 * column (used to build the node path and the leaf cache key), so the episode group node is
 * decorated with its ancestors' group keys.
 */
type EpisodeCascadeGroupNode = GroupNode & {
  node: EpisodeGroupNode;
  children?: EpisodeCascadeGroupNode[];
};

/**
 * The cascade fetches leaf data per expanded innermost group. The episodes are rendered by the
 * consumer's own table, so a single leaf carrying the group node is enough.
 */
type EpisodeCascadeLeafNode = LeafNode & { node: EpisodeGroupNode };

export interface GroupedEpisodesCascadeViewProps {
  groups: readonly EpisodeGroupNode[];
  groupBy: readonly string[];
  totalAlertsCount: number;
  isEpisodeListCapped: boolean;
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
  renderLeafTable: (episodes: AlertEpisode[], groupNode: EpisodeGroupNode) => ReactNode;
  onGroupByChange?: (groupBy: string[]) => void;
}

const collectGroupEpisodes = (node: EpisodeGroupNode): AlertEpisode[] =>
  node.children.length === 0 ? [...node.episodes] : node.children.flatMap(collectGroupEpisodes);

const toCascadeNodes = (
  nodes: readonly EpisodeGroupNode[],
  groupBy: readonly string[],
  ancestorKeys: Readonly<Record<string, string>>
): EpisodeCascadeGroupNode[] =>
  nodes.map((node) => {
    const pathKeys = { ...ancestorKeys, [groupBy[node.level] ?? node.field]: node.key };
    return {
      ...pathKeys,
      id: node.id,
      node,
      ...(node.children.length > 0
        ? { children: toCascadeNodes(node.children, groupBy, pathKeys) }
        : {}),
    };
  });

export const GroupedEpisodesCascadeView = ({
  groups,
  groupBy,
  totalAlertsCount,
  isEpisodeListCapped,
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
  onGroupByChange,
}: GroupedEpisodesCascadeViewProps) => {
  const { euiTheme } = useEuiTheme();

  const cascadeGroups = useMemo(() => [...groupBy], [groupBy]);
  const cascadeData = useMemo(() => toCascadeNodes(groups, groupBy, {}), [groups, groupBy]);
  const bulkActions = useMemo(
    () => (actions ?? []).filter((action) => action.supportsBulk !== false),
    [actions]
  );

  const actionPopoverAnchorRef = useRef<HTMLElement | null>(null);
  const [activeActionNode, setActiveActionNode] = useState<EpisodeGroupNode | null>(null);

  const closeActionMenu = useCallback(() => {
    actionPopoverAnchorRef.current = null;
    setActiveActionNode(null);
  }, []);

  const toggleActionMenu = useCallback((node: EpisodeGroupNode, anchor: HTMLElement) => {
    setActiveActionNode((prev) => {
      if (prev?.id === node.id) {
        actionPopoverAnchorRef.current = null;
        return null;
      }
      actionPopoverAnchorRef.current = anchor;
      return node;
    });
  }, []);

  useEffect(() => {
    closeActionMenu();
  }, [groups, closeActionMenu]);

  const activeActionMenuItems = useMemo<EuiContextMenuPanelItemDescriptor[]>(() => {
    if (!activeActionNode) {
      return [];
    }
    const episodes = collectGroupEpisodes(activeActionNode);
    if (episodes.length === 0) {
      return [];
    }

    return bulkActions.reduce<EuiContextMenuPanelItemDescriptor[]>((items, action) => {
      const disabledReason = action.getBulkDisabledReason?.(episodes);
      if (disabledReason === undefined && !action.isCompatible({ episodes })) {
        return items;
      }

      items.push({
        name: action.displayName,
        icon: action.iconType,
        disabled: disabledReason !== undefined,
        toolTipContent: disabledReason,
        'data-test-subj': `episodesGroupAction-${activeActionNode.id}-${action.id}`,
        onClick: () => {
          closeActionMenu();
          void action.execute({ episodes, onSuccess: onActionSuccess });
        },
      });
      return items;
    }, []);
  }, [activeActionNode, bulkActions, closeActionMenu, onActionSuccess]);

  const showFieldPrefix = groupBy.length > 1;

  const renderCascadeToolbar = useMemo(
    () =>
      getRenderCustomToolbarWithElements({
        leftSide: (
          <EuiFlexGroup
            alignItems="center"
            responsive={false}
            gutterSize="xs"
            data-test-subj="episodesCascadeViewToolbar"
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
                {getEpisodesGroupCountLabel(groups.length)}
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
      fetchSize,
      groups.length,
      isEpisodeListCapped,
      renderAdditionalToolbarControls,
      totalAlertsCount,
    ]
  );

  const customTableHeader = useCallback<
    NonNullable<
      DataCascadeProps<EpisodeCascadeGroupNode, EpisodeCascadeLeafNode>['customTableHeader']
    >
  >(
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

  const rowHeaderTitleSlot = useCallback<
    DataCascadeRowProps<EpisodeCascadeGroupNode, EpisodeCascadeLeafNode>['rowHeaderTitleSlot']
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
      DataCascadeRowProps<EpisodeCascadeGroupNode, EpisodeCascadeLeafNode>['rowHeaderMetaSlots']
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
          EPISODES_GROUP_GROUPS_SLOT_LABEL,
          node.children.length,
          `episodesGroupSubgroupCount-${rowDepth}`
        )
      );
    }

    slots.push(
      renderCountSlot(
        EPISODES_GROUP_ALERTS_SLOT_LABEL,
        node.count,
        `episodesGroupAlertCount-${rowDepth}`
      )
    );

    return slots;
  }, []);

  const rowHeaderActions = useCallback<
    NonNullable<
      DataCascadeRowProps<EpisodeCascadeGroupNode, EpisodeCascadeLeafNode>['rowHeaderActions']
    >
  >(
    ({ rowData }) => {
      const episodes = collectGroupEpisodes(rowData.node);
      if (episodes.length === 0) {
        return [];
      }

      const hasAvailableAction = bulkActions.some(
        (action) =>
          action.getBulkDisabledReason?.(episodes) !== undefined ||
          action.isCompatible({ episodes })
      );
      if (!hasAvailableAction) {
        return [];
      }

      return [
        {
          iconType: 'chevronSingleDown',
          iconSide: 'right',
          label: EPISODES_GROUP_TAKE_ACTION_BUTTON,
          'aria-label': getEpisodesGroupTakeActionAriaLabel(rowData.node.label),
          'data-test-subj': `episodesGroupTakeActionButton-${rowData.node.id}`,
          onClick: (event) => {
            event.stopPropagation();
            toggleActionMenu(rowData.node, event.currentTarget as HTMLElement);
          },
        },
      ];
    },
    [bulkActions, toggleActionMenu]
  );

  const onCascadeGroupNodeExpanded = useCallback<
    DataCascadeRowProps<
      EpisodeCascadeGroupNode,
      EpisodeCascadeLeafNode
    >['onCascadeGroupNodeExpanded']
  >(async ({ row }) => row.children ?? [], []);

  const onCascadeLeafNodeExpanded = useCallback<
    DataCascadeRowCellProps<
      EpisodeCascadeGroupNode,
      EpisodeCascadeLeafNode
    >['onCascadeLeafNodeExpanded']
  >(async ({ row }) => [{ id: row.id, node: row.node }], []);

  const cascadeLeafRenderer = useCallback<
    DataCascadeRowCellProps<EpisodeCascadeGroupNode, EpisodeCascadeLeafNode>['children']
  >(
    ({ data }) => {
      const leaf = data?.[0];
      if (!leaf) {
        return null;
      }
      return (
        <div data-test-subj={`episodesCascadeLeafTable-${leaf.node.key}`}>
          {renderLeafTable(leaf.node.episodes, leaf.node)}
        </div>
      );
    },
    [renderLeafTable]
  );

  const onCascadeGroupingChange = useCallback(
    (nextGroupBy: string[]) => onGroupByChange?.(nextGroupBy),
    [onGroupByChange]
  );

  return (
    <div
      data-test-subj="episodesCascadeView"
      css={css`
        display: flex;
        flex-direction: column;
        block-size: 100%;
        min-block-size: 0;
      `}
    >
      {isLoading ? (
        <EuiProgress size="xs" color="accent" data-test-subj="episodesCascadeViewLoading" />
      ) : null}

      {groups.length === 0 && !isLoading ? (
        <EuiEmptyPrompt
          title={<h3>{EPISODES_GROUP_BY_EMPTY_TITLE}</h3>}
          body={<p>{EPISODES_GROUP_BY_EMPTY_DESCRIPTION}</p>}
          titleSize="xs"
          data-test-subj="episodesCascadeViewEmpty"
        />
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
          <DataCascade<EpisodeCascadeGroupNode, EpisodeCascadeLeafNode>
            size="s"
            allowMultipleRowToggle
            data={cascadeData}
            cascadeGroups={cascadeGroups}
            initialGroupColumn={cascadeGroups}
            customTableHeader={customTableHeader}
            onCascadeGroupingChange={onCascadeGroupingChange}
          >
            <DataCascadeRow<EpisodeCascadeGroupNode, EpisodeCascadeLeafNode>
              rowHeaderTitleSlot={rowHeaderTitleSlot}
              rowHeaderMetaSlots={rowHeaderMetaSlots}
              rowHeaderActions={bulkActions.length > 0 ? rowHeaderActions : undefined}
              onCascadeGroupNodeExpanded={onCascadeGroupNodeExpanded}
            >
              <DataCascadeRowCell<EpisodeCascadeGroupNode, EpisodeCascadeLeafNode>
                onCascadeLeafNodeExpanded={onCascadeLeafNodeExpanded}
              >
                {cascadeLeafRenderer}
              </DataCascadeRowCell>
            </DataCascadeRow>
          </DataCascade>
          {activeActionNode && actionPopoverAnchorRef.current ? (
            <EuiWrappingPopover
              button={actionPopoverAnchorRef.current}
              isOpen
              closePopover={closeActionMenu}
              panelPaddingSize="none"
              aria-label={getEpisodesGroupTakeActionAriaLabel(activeActionNode.label)}
              data-test-subj="episodesGroupTakeActionPopover"
            >
              <EuiContextMenu
                initialPanelId={GROUP_ACTION_MENU_PANEL_ID}
                panels={[
                  {
                    id: GROUP_ACTION_MENU_PANEL_ID,
                    items: activeActionMenuItems,
                  },
                ]}
                data-test-subj="episodesGroupTakeActionMenu"
              />
            </EuiWrappingPopover>
          ) : null}
        </div>
      )}
    </div>
  );
};
