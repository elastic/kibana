/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ConcreteTaskInstance } from '../../task';

// PoC: per task type fairness when filling the available capacity.
//
// - type_guarantee: a type that has due work and nothing running (or claimed this cycle)
//   gets the next slot; every other slot goes to the next task in claim order.
// - type_guarantee_capped: like type_guarantee, but only every other slot can be a guarantee.
// - type_equal_share: every slot goes to the type with the least capacity in use.
//
// Priority tiers stay strict: a lower tier only gets what a higher tier leaves.
export type ClaimFairnessMode = 'type_guarantee' | 'type_guarantee_capped' | 'type_equal_share';

type SelectableTask = Pick<ConcreteTaskInstance, 'id' | 'taskType'>;

interface SelectTasksFairlyOpts<T extends SelectableTask> {
  mode: ClaimFairnessMode;
  // candidates, already in claim order (priority, then due time)
  tasks: T[];
  capacity: number;
  getCost: (task: T) => number;
  getPriority: (task: T) => number;
  // cost currently running on this node for a task type
  getUsedCapacityByType: (taskType: string) => number;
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
  slotCounter,
}: SelectTasksFairlyOpts<T>): SelectTasksFairlyResult<T> {
  const selected: T[] = [];
  const leftOver: T[] = [];
  let remaining = capacity;
  let reorderedSlots = 0;

  // cost in use per type: running on this node plus claimed in this cycle
  const load = new Map<string, number>();
  const loadOf = (taskType: string) => {
    let value = load.get(taskType);
    if (value === undefined) {
      value = getUsedCapacityByType(taskType);
      load.set(taskType, value);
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
        let pickLoad = loadOf(inClaimOrder.taskType);
        for (const head of heads.values()) {
          const headLoad = loadOf(head.taskType);
          if (headLoad < pickLoad) {
            pick = head;
            pickLoad = headLoad;
          }
        }
      } else {
        const guaranteeAllowed = mode === 'type_guarantee' || slotCounter % 2 === 0;
        const idleHead = guaranteeAllowed
          ? fitting.find((task) => loadOf(task.taskType) === 0)
          : undefined;
        pick = idleHead ?? inClaimOrder;
      }

      if (pick !== inClaimOrder) reorderedSlots++;
      slotCounter++;
      remaining -= getCost(pick);
      load.set(pick.taskType, loadOf(pick.taskType) + getCost(pick));
      selected.push(pick);
      pending.splice(pending.indexOf(pick), 1);
    }

    leftOver.push(...pending);
  }

  return { selected, leftOver, slotCounter, reorderedSlots };
}
