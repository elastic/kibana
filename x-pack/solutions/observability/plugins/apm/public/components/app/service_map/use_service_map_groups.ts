/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo, useState } from 'react';
import {
  groupServiceNodes,
  isServiceGroupBoxNode,
  isServiceGroupNode,
  type ServiceGroupingSource,
  type ServiceGroupingStrategy,
  type ServiceMapEdge,
  type ServiceMapGrouping,
  type ServiceMapNode,
} from '../../../../common/service_map';
import { FETCH_STATUS } from '../../../hooks/use_fetcher';
import { useServiceMapGroupingEnabled } from '../../../hooks/use_service_map_grouping_enabled';
import { formatServiceGroupingCountLine } from './format_service_grouping_count_line';

export type ServiceMapGroupByValue = 'automatic' | 'none' | ServiceGroupingSource;

/**
 * What the map is drawn with: a strategy, or `none` to draw it ungrouped. Never `automatic`, which
 * resolves to the strategy the server chose.
 */
type DrawnGrouping = Exclude<ServiceMapGroupByValue, 'automatic'>;

export interface ServiceMapGroupBy {
  value: ServiceMapGroupByValue;
  /** The strategy the automatic server choice picked for this response. */
  automatic: ServiceGroupingSource;
  /** Every strategy in the response, in the order the response lists them. */
  strategies: ReadonlyArray<Pick<ServiceGroupingStrategy, 'source' | 'passes'>>;
  /** While the map loads again: the options are the last response's, and cannot be changed. */
  isLoading: boolean;
  onChange: (value: ServiceMapGroupByValue) => void;
}

export interface UseServiceMapGroupsResult {
  nodes: ServiceMapNode[];
  edges: ServiceMapEdge[];
  countLine?: string;
  /**
   * Missing when the map is not grouped: the flag is off, or the response has no grouping. While
   * a grouped map loads again, it keeps the last response's options.
   */
  groupBy?: ServiceMapGroupBy;
  openGroup: (groupId: string) => void;
  closeGroup: (groupId: string) => void;
}

const NO_OPEN_GROUPS: ReadonlySet<string> = new Set();

/** Whether a grouping offers the pick: `automatic` and `none` are in every grouping. */
const isPickAvailableIn = (
  grouping: ServiceMapGrouping | undefined,
  picked: ServiceMapGroupByValue
): boolean =>
  grouping !== undefined &&
  (picked === 'automatic' ||
    picked === 'none' ||
    grouping.strategies.some(({ source }) => source === picked));

/**
 * What a grouping is drawn with: the pick if the grouping offers it, otherwise its automatic
 * strategy. Nothing is drawn without a grouping.
 */
const getDrawnGrouping = (
  grouping: ServiceMapGrouping | undefined,
  picked: ServiceMapGroupByValue
): DrawnGrouping | undefined => {
  if (!grouping) {
    return undefined;
  }
  return picked !== 'automatic' && isPickAvailableIn(grouping, picked)
    ? picked
    : grouping.automatic;
};

/**
 * After badge merge: collapse groups of 2+ using API `serviceGrouping`, except the ones the user
 * has opened, which are drawn as a box around their members.
 *
 * The map is grouped by the strategy picked in Group by, or drawn ungrouped when `none` is picked.
 * If an explicit group by choice is not in the response, it goes back to automatic and the pick is dropped.
 * A successful response without grouping drops the pick and closes every open group too; loading and failed requests change neither.
 * Whenever the drawn strategy changes, any open group closes.
 */
export function useServiceMapGroups({
  nodes,
  edges,
  serviceGrouping,
  status,
}: {
  nodes: ServiceMapNode[];
  edges: ServiceMapEdge[];
  serviceGrouping?: ServiceMapGrouping;
  /** Status of the map request: only a successful response resets Group by. */
  status: FETCH_STATUS;
}): UseServiceMapGroupsResult {
  const isGroupingEnabled = useServiceMapGroupingEnabled();
  const [openGroupIds, setOpenGroupIds] = useState<ReadonlySet<string>>(NO_OPEN_GROUPS);
  const [picked, setPicked] = useState<ServiceMapGroupByValue>('automatic');
  // Missing until a grouped response is drawn.
  const [lastDrawn, setLastDrawn] = useState<DrawnGrouping | undefined>();
  const [lastGrouping, setLastGrouping] = useState<ServiceMapGrouping | undefined>();

  const grouping = isGroupingEnabled ? serviceGrouping : undefined;
  const drawn = getDrawnGrouping(grouping, picked);

  // Adjusted while rendering rather than in an effect. Setting state will cause React to discard
  // the current result and render again. The graph never gets the map grouped with a pick or open
  // groups that no longer apply, avoiding a costly stale render.
  // See https://react.dev/learn/you-might-not-need-an-effect#adjusting-some-state-when-a-prop-changes
  const isSuccess = status === FETCH_STATUS.SUCCESS;
  // A pick the successful response doesn't offer goes back to Automatic.
  if (isSuccess && picked !== 'automatic' && !isPickAvailableIn(grouping, picked)) {
    setPicked('automatic');
  }
  // Group ids belong to the strategy that drew them, so a new strategy closes every open group.
  if (drawn !== undefined && drawn !== lastDrawn) {
    setLastDrawn(drawn);
    setOpenGroupIds(NO_OPEN_GROUPS);
  }
  // A successful response without grouping starts over, so the groups open before it do not
  // reopen when a later response is grouped by the same strategy.
  if (isSuccess && !grouping && lastDrawn !== undefined) {
    setLastDrawn(undefined);
    setOpenGroupIds(NO_OPEN_GROUPS);
  }
  // The last grouping is kept only to show Group by while the map loads again, so it does not
  // disappear and come back on every refetch.
  const isLoading = status === FETCH_STATUS.LOADING;
  if (grouping && grouping !== lastGrouping) {
    setLastGrouping(grouping);
  } else if (!grouping && !isLoading && lastGrouping) {
    setLastGrouping(undefined);
  }

  // The same set when nothing changes, so the map is not grouped and laid out again for nothing.
  const openGroup = useCallback((groupId: string) => {
    setOpenGroupIds((previous) =>
      previous.has(groupId) ? previous : new Set(previous).add(groupId)
    );
  }, []);

  const closeGroup = useCallback((groupId: string) => {
    setOpenGroupIds((previous) => {
      if (!previous.has(groupId)) {
        return previous;
      }
      const next = new Set(previous);
      next.delete(groupId);
      return next;
    });
  }, []);

  const shownGrouping = grouping ?? (isLoading ? lastGrouping : undefined);
  const groupByValue: ServiceMapGroupByValue = isPickAvailableIn(shownGrouping, picked)
    ? picked
    : 'automatic';
  const groupBy = useMemo<ServiceMapGroupBy | undefined>(
    () =>
      shownGrouping
        ? {
            value: groupByValue,
            automatic: shownGrouping.automatic,
            strategies: shownGrouping.strategies,
            isLoading,
            onChange: setPicked,
          }
        : undefined,
    [shownGrouping, groupByValue, isLoading]
  );

  const grouped = useMemo(() => {
    if (!grouping || drawn === undefined || drawn === 'none') {
      return { nodes, edges };
    }

    const result = groupServiceNodes(nodes, edges, grouping, drawn, openGroupIds);
    // Open groups count too: they are still groups, just drawn as a box.
    const drawnGroupCount = result.nodes.filter(
      (node) => isServiceGroupNode(node) || isServiceGroupBoxNode(node)
    ).length;
    return {
      nodes: result.nodes,
      edges: result.edges,
      // No squares or boxes drawn → no count line (avoids "N services in 0 groups").
      countLine:
        drawnGroupCount > 0
          ? formatServiceGroupingCountLine(grouping, drawn, drawnGroupCount)
          : undefined,
    };
  }, [nodes, edges, grouping, drawn, openGroupIds]);

  return { ...grouped, groupBy, openGroup, closeGroup };
}
