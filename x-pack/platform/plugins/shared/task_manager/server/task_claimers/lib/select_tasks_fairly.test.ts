/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ClaimFairnessMode } from './select_tasks_fairly';
import { selectTasksFairly } from './select_tasks_fairly';

interface TestTask {
  id: string;
  taskType: string;
  priority?: number;
  cost?: number;
}

const tasksOf = (taskType: string, count: number, extra: Partial<TestTask> = {}): TestTask[] =>
  Array.from({ length: count }, (_, i) => ({ id: `${taskType}${i + 1}`, taskType, ...extra }));

const select = (
  mode: ClaimFairnessMode,
  tasks: TestTask[],
  {
    capacity = 4,
    used = {},
    slotCounter = 0,
  }: { capacity?: number; used?: Record<string, number>; slotCounter?: number } = {}
) =>
  selectTasksFairly({
    mode,
    tasks,
    capacity,
    getCost: (task) => task.cost ?? 1,
    getPriority: (task) => task.priority ?? 50,
    getUsedCapacityByType: (taskType) => used[taskType] ?? 0,
    slotCounter,
  });

// test types X1, X2... belong to group X; Y1, Y2... to group Y, etc. (the first letter of
// the task type is its group), unless groupOf overrides the mapping
const groupOf = (taskType: string) => taskType[0];

const selectByGroup = (
  tasks: TestTask[],
  {
    capacity = 4,
    groupUsed = {},
    getGroup = groupOf,
  }: { capacity?: number; groupUsed?: Record<string, number>; getGroup?: (taskType: string) => string } = {}
) =>
  selectTasksFairly({
    mode: 'group_share',
    tasks,
    capacity,
    getCost: (task) => task.cost ?? 1,
    getPriority: (task) => task.priority ?? 50,
    getUsedCapacityByType: () => 0,
    getGroup,
    getUsedCapacityByGroup: (group) => groupUsed[group] ?? 0,
    slotCounter: 0,
  });

const ids = (tasks: TestTask[]) => tasks.map((task) => task.id);

describe('selectTasksFairly', () => {
  describe('type_guarantee', () => {
    it('gives a lone type a slot even if it is last in claim order', () => {
      const result = select('type_guarantee', [...tasksOf('X', 10), ...tasksOf('Y', 1)]);
      expect(ids(result.selected)).toEqual(['X1', 'Y1', 'X2', 'X3']);
      expect(result.reorderedSlots).toBe(1);
    });

    it('takes one task from each type with nothing running before a second from any', () => {
      const result = select('type_guarantee', [
        ...tasksOf('X', 10),
        ...tasksOf('Y', 10),
        ...tasksOf('Z', 10),
      ]);
      expect(ids(result.selected)).toEqual(['X1', 'Y1', 'Z1', 'X2']);
    });

    it('does not guarantee types that already have something running', () => {
      const result = select('type_guarantee', [...tasksOf('X', 10), ...tasksOf('Y', 1)], {
        used: { Y: 1 },
      });
      expect(ids(result.selected)).toEqual(['X1', 'X2', 'X3', 'X4']);
      expect(result.reorderedSlots).toBe(0);
    });

    it('rotates between cycles when there are more types than slots', () => {
      const queue = ['A', 'B', 'C', 'D', 'E', 'F'].flatMap((type) => tasksOf(type, 5));
      const used: Record<string, number> = {};
      const firstCycle = select('type_guarantee', queue, { capacity: 2, used });
      expect(ids(firstCycle.selected)).toEqual(['A1', 'B1']);
      // the claimed tasks are now running on this node
      for (const task of firstCycle.selected) used[task.taskType] = 1;
      const secondCycle = select('type_guarantee', firstCycle.leftOver, { capacity: 2, used });
      expect(ids(secondCycle.selected)).toEqual(['C1', 'D1']);
    });

    it('fills the whole capacity with a single type', () => {
      const result = select('type_guarantee', tasksOf('X', 10), { capacity: 6 });
      expect(ids(result.selected)).toEqual(['X1', 'X2', 'X3', 'X4', 'X5', 'X6']);
      expect(result.leftOver).toHaveLength(4);
    });
  });

  describe('type_guarantee_capped', () => {
    it('only lets every other slot be a guarantee', () => {
      const result = select('type_guarantee_capped', [
        ...tasksOf('X', 10),
        ...tasksOf('Y', 10),
        ...tasksOf('Z', 10),
        ...tasksOf('W', 10),
      ]);
      // slot 0 guaranteed (X), slot 1 by claim order (X2), slot 2 guaranteed (Y), slot 3 claim order (X3)
      expect(ids(result.selected)).toEqual(['X1', 'X2', 'Y1', 'X3']);
      expect(result.slotCounter).toBe(4);
    });

    it('continues the alternation from the previous cycle', () => {
      const result = select('type_guarantee_capped', [...tasksOf('X', 10), ...tasksOf('Y', 1)], {
        capacity: 2,
        slotCounter: 1,
      });
      // slot 1 is not a guarantee, slot 2 is
      expect(ids(result.selected)).toEqual(['X1', 'Y1']);
    });
  });

  describe('type_equal_share', () => {
    it('picks the type with the least capacity in use', () => {
      const result = select('type_equal_share', [...tasksOf('X', 10), ...tasksOf('Y', 10)], {
        used: { X: 3 },
        capacity: 4,
      });
      expect(ids(result.selected)).toEqual(['Y1', 'Y2', 'Y3', 'X1']);
    });

    it('interleaves types with equal load', () => {
      const result = select('type_equal_share', [
        ...tasksOf('X', 10),
        ...tasksOf('Y', 10),
        ...tasksOf('Z', 10),
      ]);
      expect(ids(result.selected)).toEqual(['X1', 'Y1', 'Z1', 'X2']);
    });

    it('weighs by cost', () => {
      const result = select(
        'type_equal_share',
        [...tasksOf('X', 10, { cost: 2 }), ...tasksOf('Y', 10, { cost: 1 })],
        { capacity: 6 }
      );
      // X1 (2), Y1 (1), Y2 (2), Y3 (3 > 2 so X wins), X2 (4)... until capacity runs out
      expect(ids(result.selected)).toEqual(['X1', 'Y1', 'Y2', 'X2']);
    });
  });

  describe('group_share', () => {
    it('picks the group with the least capacity in use', () => {
      // Xa and Xb are both group X; Ya is group Y
      const result = selectByGroup([...tasksOf('Xa', 10), ...tasksOf('Ya', 10)], {
        groupUsed: { X: 3 },
        capacity: 4,
      });
      expect(ids(result.selected)).toEqual(['Ya1', 'Ya2', 'Ya3', 'Xa1']);
    });

    it('shares capacity across every type in a group, not per type', () => {
      // Xa and Xb share group X; a flood split across both types should still only get an
      // equal share against group Y, not double since it's two types
      const result = selectByGroup(
        [...tasksOf('Xa', 10), ...tasksOf('Xb', 10), ...tasksOf('Ya', 10)],
        { capacity: 6 }
      );
      expect(ids(result.selected)).toEqual(['Xa1', 'Ya1', 'Xa2', 'Ya2', 'Xa3', 'Ya3']);
    });

    it('lends an idle group’s share to whichever group is next in claim order', () => {
      // only group X has any due work; it should fill the whole capacity
      const result = selectByGroup(tasksOf('Xa', 10), { capacity: 4 });
      expect(ids(result.selected)).toEqual(['Xa1', 'Xa2', 'Xa3', 'Xa4']);
    });

    it('keeps priority tiers strict across groups', () => {
      // Ha (group H) is UserInteractive; Xa/Ya (groups X/Y) are Standard
      const result = selectByGroup(
        [
          ...tasksOf('Ha', 2, { priority: 100 }),
          ...tasksOf('Xa', 10),
          ...tasksOf('Ya', 1),
        ],
        { capacity: 4 }
      );
      // the high priority tier is served first; group sharing only applies within a tier
      expect(ids(result.selected)).toEqual(['Ha1', 'Ha2', 'Xa1', 'Ya1']);
    });

    it('shares a flooded priority tier between the groups that have work at that tier', () => {
      // two groups flood at UserInteractive; a third group's Standard work waits its turn
      const result = selectByGroup(
        [
          ...tasksOf('Ha', 10, { priority: 100 }),
          ...tasksOf('Ib', 10, { priority: 100 }),
          ...tasksOf('Za', 10, { priority: 50 }),
        ],
        { capacity: 4 }
      );
      expect(ids(result.selected)).toEqual(['Ha1', 'Ib1', 'Ha2', 'Ib2']);
    });
  });

  it('keeps priority tiers strict', () => {
    const result = select(
      'type_guarantee',
      [...tasksOf('H', 2, { priority: 100 }), ...tasksOf('X', 10), ...tasksOf('Y', 1)],
      { capacity: 4 }
    );
    // the high priority tier is served first, the guarantee applies within the next tier
    expect(ids(result.selected)).toEqual(['H1', 'H2', 'X1', 'Y1']);
  });

  it('skips tasks that do not fit and keeps filling with smaller ones', () => {
    const result = select(
      'type_guarantee',
      [{ id: 'big', taskType: 'B', cost: 10 }, ...tasksOf('X', 5)],
      { capacity: 3 }
    );
    expect(ids(result.selected)).toEqual(['X1', 'X2', 'X3']);
    expect(ids(result.leftOver)).toEqual(['big', 'X4', 'X5']);
  });

  it('returns nothing when there are no candidates', () => {
    expect(select('type_equal_share', [])).toEqual({
      selected: [],
      leftOver: [],
      slotCounter: 0,
      reorderedSlots: 0,
    });
  });
});
