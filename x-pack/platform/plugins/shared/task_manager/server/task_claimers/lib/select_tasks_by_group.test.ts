/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { selectTasksByGroup } from './select_tasks_by_group';

interface TestTask {
  id: string;
  taskType: string;
  priority?: number;
  cost?: number;
}

const tasksOf = (taskType: string, count: number, extra: Partial<TestTask> = {}): TestTask[] =>
  Array.from({ length: count }, (_, i) => ({ id: `${taskType}${i + 1}`, taskType, ...extra }));

// test types Xa, Xb... belong to group X; Ya, Yb... to group Y, etc. (the first letter of the
// task type is its group), unless getGroup overrides the mapping
const groupOf = (taskType: string) => taskType[0];

const select = (
  tasks: TestTask[],
  {
    capacity = 4,
    groupUsed = {},
    getGroup = groupOf,
  }: {
    capacity?: number;
    groupUsed?: Record<string, number>;
    getGroup?: (taskType: string) => string;
  } = {}
) =>
  selectTasksByGroup({
    tasks,
    capacity,
    getCost: (task) => task.cost ?? 1,
    getPriority: (task) => task.priority ?? 50,
    getGroup,
    getUsedCapacityByGroup: (group) => groupUsed[group] ?? 0,
  });

const ids = (tasks: TestTask[]) => tasks.map((task) => task.id);

describe('selectTasksByGroup', () => {
  it('picks the group with the least capacity in use', () => {
    // Xa and Xb are both group X; Ya is group Y
    const result = select([...tasksOf('Xa', 10), ...tasksOf('Ya', 10)], {
      groupUsed: { X: 3 },
      capacity: 4,
    });
    expect(ids(result.selected)).toEqual(['Ya1', 'Ya2', 'Ya3', 'Xa1']);
  });

  it('shares capacity across every type in a group, not per type', () => {
    // Xa and Xb share group X; a flood split across both types should still only get an
    // equal share against group Y, not double since it's two types
    const result = select(
      [...tasksOf('Xa', 10), ...tasksOf('Xb', 10), ...tasksOf('Ya', 10)],
      { capacity: 6 }
    );
    expect(ids(result.selected)).toEqual(['Xa1', 'Ya1', 'Xa2', 'Ya2', 'Xa3', 'Ya3']);
  });

  it('lends an idle group’s share to whichever group is next in claim order', () => {
    // only group X has any due work; it should fill the whole capacity
    const result = select(tasksOf('Xa', 10), { capacity: 4 });
    expect(ids(result.selected)).toEqual(['Xa1', 'Xa2', 'Xa3', 'Xa4']);
  });

  it('keeps priority tiers strict across groups', () => {
    // Ha (group H) is UserInteractive; Xa/Ya (groups X/Y) are Standard
    const result = select(
      [...tasksOf('Ha', 2, { priority: 100 }), ...tasksOf('Xa', 10), ...tasksOf('Ya', 1)],
      { capacity: 4 }
    );
    // the high priority tier is served first; group sharing only applies within a tier
    expect(ids(result.selected)).toEqual(['Ha1', 'Ha2', 'Xa1', 'Ya1']);
  });

  it('shares a flooded priority tier between the groups that have work at that tier', () => {
    // two groups flood at UserInteractive; a third group's Standard work waits its turn
    const result = select(
      [
        ...tasksOf('Ha', 10, { priority: 100 }),
        ...tasksOf('Ib', 10, { priority: 100 }),
        ...tasksOf('Za', 10, { priority: 50 }),
      ],
      { capacity: 4 }
    );
    expect(ids(result.selected)).toEqual(['Ha1', 'Ib1', 'Ha2', 'Ib2']);
  });

  it('interleaves groups with equal load', () => {
    const result = select([...tasksOf('Xa', 10), ...tasksOf('Ya', 10), ...tasksOf('Za', 10)]);
    expect(ids(result.selected)).toEqual(['Xa1', 'Ya1', 'Za1', 'Xa2']);
  });

  it('weighs by cost', () => {
    const result = select(
      [...tasksOf('Xa', 10, { cost: 2 }), ...tasksOf('Ya', 10, { cost: 1 })],
      { capacity: 6 }
    );
    // Xa1 (2), Ya1 (1), Ya2 (2), Ya3 (3 > 2 so X wins), Xa2 (4)... until capacity runs out
    expect(ids(result.selected)).toEqual(['Xa1', 'Ya1', 'Ya2', 'Xa2']);
  });

  it('skips tasks that do not fit and keeps filling with smaller ones', () => {
    const result = select([{ id: 'big', taskType: 'Ba', cost: 10 }, ...tasksOf('Xa', 5)], {
      capacity: 3,
    });
    expect(ids(result.selected)).toEqual(['Xa1', 'Xa2', 'Xa3']);
    expect(ids(result.leftOver)).toEqual(['big', 'Xa4', 'Xa5']);
  });

  it('returns nothing when there are no candidates', () => {
    expect(select([])).toEqual({
      selected: [],
      leftOver: [],
      reorderedSlots: 0,
    });
  });
});
