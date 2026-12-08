/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ConcreteTaskInstance } from '../../task';

// PoC: fairness when filling the available capacity.
//
// - type_guarantee: a type that has due work and nothing running (or claimed this cycle)
//   gets the next slot; every other slot goes to the next task in claim order.
// - type_guarantee_capped: like type_guarantee, but only every other slot can be a guarantee.
// - type_equal_share: every slot goes to the type with the least capacity in use.
// - group_share: every slot goes to the feature group (see task_claimers/lib/claim_groups.ts)
//   with the least capacity in use. Every group gets an equal share. A group with nothing due
//   lends its share to whichever group is next in claim order.
//
// Priority tiers stay strict: a lower tier only gets what a higher tier leaves. group_share
// shares capacity only among tasks of the same tier, so a flood of UserInteractive work from
// two groups is split between them before any Standard task anywhere is considered.
export type ClaimFairnessMode =
  | 'type_guarantee'
  | 'type_guarantee_capped'
  | 'type_equal_share'
  | 'group_share';

type SelectableTask = Pick<ConcreteTaskInstance, 'id' | 'taskType'>;

interface SelectTasksFairlyOpts<T extends SelectableTask> {
  mode: ClaimFairnessMode;
  // candidates, already in claim order (priority, then due time)
  tasks: T[];
  capacity: number;
  getCost: (task: T) => number;
  getPriority: (task: T) => number;
  // cost currently running on this node for a task type, used by type_* modes
  getUsedCapacityByType: (taskType: string) => number;
  // required for group_share: maps a task type to its feature group
  getGroup?: (taskType: string) => string;
  // required for group_share: cost currently running on this node for a group, across all
  // priority tiers (a group's load in a high tier still counts against it in a lower tier)
  getUsedCapacityByGroup?: (group: string) => number;
  // number of slots handed out so far on this node, used to alternate in capped mode
  slotCounter: number;
}

interface SelectTasksFairlyResult<T> {
  selected: T[];
  leftOver: T[];
  slotCounter: number;
  // slots that went to a different task than plain claim order would have chosen
  reorderedSlots: number;
}

export function selectTasksFairly<T extends SelectableTask>({
  mode,
  tasks,
  capacity,
  getCost,
  getPriority,
  getUsedCapacityByType,
  getGroup,
  getUsedCapacityByGroup,
  slotCounter,
}: SelectTasksFairlyOpts<T>): SelectTasksFairlyResult<T> {
  if (mode === 'group_share' && (!getGroup || !getUsedCapacityByGroup)) {
    throw new Error('group_share mode requires getGroup and getUsedCapacityByGroup');
  }

  const selected: T[] = [];
  const leftOver: T[] = [];
  let remaining = capacity;
  let reorderedSlots = 0;

  // cost in use per type: running on this node plus claimed in this cycle
  const typeLoad = new Map<string, number>();
  const loadOfType = (taskType: string) => {
    let value = typeLoad.get(taskType);
    if (value === undefined) {
      value = getUsedCapacityByType(taskType);
      typeLoad.set(taskType, value);
    }
    return value;
  };

  // cost in use per group: running on this node (any tier) plus claimed in this cycle
  const groupLoad = new Map<string, number>();
  const loadOfGroup = (group: string) => {
    let value = groupLoad.get(group);
    if (value === undefined) {
      value = getUsedCapacityByGroup!(group);
      groupLoad.set(group, value);
    }
    return value;
  };

  const tiers = new Map<number, T[]>();
  for (const task of tasks) {
    const priority = getPriority(task);
    const tier = tiers.get(priority);
    if (tier) tier.push(task);
    else tiers.set(priority, [task]);
  }

  for (const priority of [...tiers.keys()].sort((a, b) => b - a)) {
    // tasks of this tier not selected yet, in claim order
    const pending = tiers.get(priority)!;

    while (remaining > 0 && pending.length > 0) {
      const fitting = pending.filter((task) => getCost(task) <= remaining);
      if (fitting.length === 0) break;

      const inClaimOrder = fitting[0];
      let pick: T;

      if (mode === 'type_equal_share') {
        // the first task of each type is its head; choose the head of the least loaded type
        const heads = new Map<string, T>();
        for (const task of fitting) {
          if (!heads.has(task.taskType)) heads.set(task.taskType, task);
        }
        pick = inClaimOrder;
        let pickLoad = loadOfType(inClaimOrder.taskType);
        for (const head of heads.values()) {
          const headLoad = loadOfType(head.taskType);
          if (headLoad < pickLoad) {
            pick = head;
            pickLoad = headLoad;
          }
        }
      } else if (mode === 'group_share') {
        // the first task of each group is its head; choose the head of the least loaded
        // group. A group not represented here has nothing fitting in this tier, so its
        // share is left for whichever group needs it.
        const heads = new Map<string, T>();
        for (const task of fitting) {
          const group = getGroup!(task.taskType);
          if (!heads.has(group)) heads.set(group, task);
        }
        pick = inClaimOrder;
        let pickLoad = loadOfGroup(getGroup!(inClaimOrder.taskType));
        for (const [group, head] of heads) {
          const headLoad = loadOfGroup(group);
          if (headLoad < pickLoad) {
            pick = head;
            pickLoad = headLoad;
          }
        }
      } else {
        const guaranteeAllowed = mode === 'type_guarantee' || slotCounter % 2 === 0;
        const idleHead = guaranteeAllowed
          ? fitting.find((task) => loadOfType(task.taskType) === 0)
          : undefined;
        pick = idleHead ?? inClaimOrder;
      }

      if (pick !== inClaimOrder) reorderedSlots++;
      slotCounter++;
      remaining -= getCost(pick);
      typeLoad.set(pick.taskType, loadOfType(pick.taskType) + getCost(pick));
      if (mode === 'group_share') {
        const group = getGroup!(pick.taskType);
        groupLoad.set(group, loadOfGroup(group) + getCost(pick));
      }
      selected.push(pick);
      pending.splice(pending.indexOf(pick), 1);
    }

    leftOver.push(...pending);
  }

  return { selected, leftOver, slotCounter, reorderedSlots };
}
