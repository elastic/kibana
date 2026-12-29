/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  isServiceGroupBoxNode,
  isServiceGroupNode,
  type ServiceGroupingSource,
  type ServiceMapNode,
} from '../../../../common/service_map';

export interface SwitchedGroup {
  id: string;
  label: string;
  /** `true` when the group went from closed to open, `false` when it went from open to closed. */
  isOpened: boolean;
}

/** How a group was drawn: closed (`serviceGroup`) or open (`serviceGroupBox`), and its strategy. */
export interface GroupState {
  type: 'serviceGroup' | 'serviceGroupBox';
  groupingSource: ServiceGroupingSource;
}

export interface GroupSwitchResult {
  /** The state of every group in `nodes`, by id. */
  currentGroups: Map<string, GroupState>;
  /** The group that switched, or the last one if several did. */
  switchedGroup?: SwitchedGroup;
}

/**
 * Tells which group was opened or closed, from the state each group had before (`previousGroups`,
 * the `currentGroups` of the last call) and the nodes now. A group keeps its id when it switches, so
 * only its type tells. Ids only name one group within a strategy, so a group of another strategy
 * with the same id, such as `noValue` after Group by changes, is not a switch.
 */
export const getSwitchedGroup = (
  previousGroups: ReadonlyMap<string, GroupState>,
  nodes: readonly ServiceMapNode[]
): GroupSwitchResult => {
  const currentGroups = new Map<string, GroupState>();
  let switchedGroup: SwitchedGroup | undefined;

  for (const node of nodes) {
    if (!isServiceGroupNode(node) && !isServiceGroupBoxNode(node)) {
      continue;
    }
    const { id, data } = node;
    const type = isServiceGroupBoxNode(node) ? 'serviceGroupBox' : 'serviceGroup';
    currentGroups.set(id, { type, groupingSource: data.groupingSource });
    const previous = previousGroups.get(id);
    if (previous && previous.groupingSource === data.groupingSource && previous.type !== type) {
      switchedGroup = { id, label: data.label || id, isOpened: type === 'serviceGroupBox' };
    }
  }

  return { currentGroups, switchedGroup };
};
