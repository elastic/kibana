/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ConcreteTaskInstance } from '../../task';

// PoC: fairness when filling the available capacity. Every slot goes to the feature group
// (see task_claimers/lib/claim_groups.ts) with the least capacity in use. Every group gets an
// equal share. A group with nothing due lends its share to whichever group is next in claim
// order.
//
// Priority tiers stay strict: a lower tier only gets what a higher tier leaves. Capacity is
// shared only among tasks of the same tier, so a flood of UserInteractive work from two groups
// is split between them before any Standard task anywhere is considered.

type SelectableTask = Pick<ConcreteTaskInstance, 'id' | 'taskType'>;

interface SelectTasksByGroupOpts<T extends SelectableTask> {
  // candidates, already in claim order (priority, then due time)
  tasks: T[];
  capacity: number;
  getCost: (task: T) => number;
  getPriority: (task: T) => number;
  // maps a task type to its feature group
  getGroup: (taskType: string) => string;
  // cost currently running on this node for a group, across all priority tiers (a group's load
  // in a high tier still counts against it in a lower tier)
  getUsedCapacityByGroup: (group: string) => number;
}

interface SelectTasksByGroupResult<T> {
  selected: T[];
  leftOver: T[];
  // slots that went to a different task than plain claim order would have chosen
  reorderedSlots: number;
}

export function selectTasksByGroup<T extends SelectableTask>({
  tasks,
  capacity,
  getCost,
  getPriority,
  getGroup,
  getUsedCapacityByGroup,
}: SelectTasksByGroupOpts<T>): SelectTasksByGroupResult<T> {
  const selected: T[] = [];
  const leftOver: T[] = [];
  let remaining = capacity;
  let reorderedSlots = 0;

  // cost in use per group: running on this node (any tier) plus claimed in this cycle
  const groupLoad = new Map<string, number>();
  const loadOfGroup = (group: string) => {
    let value = groupLoad.get(group);
    if (value === undefined) {
      value = getUsedCapacityByGroup(group);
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

      // the first task of each group is its head; choose the head of the least loaded group.
      // A group not represented here has nothing fitting in this tier, so its share is left
      // for whichever group needs it.
      const heads = new Map<string, T>();
      for (const task of fitting) {
        const group = getGroup(task.taskType);
        if (!heads.has(group)) heads.set(group, task);
      }
      let pick = inClaimOrder;
      let pickLoad = loadOfGroup(getGroup(inClaimOrder.taskType));
      for (const [group, head] of heads) {
        const headLoad = loadOfGroup(group);
        if (headLoad < pickLoad) {
          pick = head;
          pickLoad = headLoad;
        }
      }

      if (pick !== inClaimOrder) reorderedSlots++;
      remaining -= getCost(pick);
      const group = getGroup(pick.taskType);
      groupLoad.set(group, loadOfGroup(group) + getCost(pick));
      selected.push(pick);
      pending.splice(pending.indexOf(pick), 1);
    }

    leftOver.push(...pending);
  }

  return { selected, leftOver, reorderedSlots };
}
