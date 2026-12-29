/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ServiceGroupingSource, ServiceMapNode } from '../../../../common/service_map';
import type { GroupState } from './get_switched_group';
import { getSwitchedGroup } from './get_switched_group';

const groupNode = (
  id: string,
  type: GroupState['type'],
  { label = id, groupingSource = 'service.namespace' as ServiceGroupingSource } = {}
): ServiceMapNode => {
  const common = {
    id,
    label,
    isService: false as const,
    groupKind: 'attribute' as const,
    groupingSource,
    memberServiceIds: ['a', 'b'],
    memberCount: 2,
  };
  return {
    id,
    type,
    position: { x: 0, y: 0 },
    data:
      type === 'serviceGroupBox'
        ? { ...common, isServiceGroupBox: true }
        : { ...common, isServiceGroup: true },
  };
};

const serviceNode = (id: string): ServiceMapNode => ({
  id,
  type: 'service',
  position: { x: 0, y: 0 },
  data: { id, label: id, isService: true },
});

const closed = (groupingSource: ServiceGroupingSource = 'service.namespace'): GroupState => ({
  type: 'serviceGroup',
  groupingSource,
});
const open = (groupingSource: ServiceGroupingSource = 'service.namespace'): GroupState => ({
  type: 'serviceGroupBox',
  groupingSource,
});

describe('getSwitchedGroup', () => {
  it('has no switched group on the first call, and returns the state of each group', () => {
    const { currentGroups, switchedGroup } = getSwitchedGroup(new Map(), [
      groupNode('shop', 'serviceGroup'),
      groupNode('finance', 'serviceGroupBox', { groupingSource: 'namePrefix' }),
      serviceNode('a'),
    ]);

    expect(switchedGroup).toBeUndefined();
    expect(Array.from(currentGroups)).toEqual([
      ['shop', closed()],
      ['finance', open('namePrefix')],
    ]);
  });

  it('finds a group that was opened', () => {
    const { switchedGroup } = getSwitchedGroup(new Map([['shop', closed()]]), [
      groupNode('shop', 'serviceGroupBox', { label: 'Shop' }),
    ]);

    expect(switchedGroup).toEqual({ id: 'shop', label: 'Shop', isOpened: true });
  });

  it('finds a group that was closed', () => {
    const { switchedGroup } = getSwitchedGroup(new Map([['shop', open()]]), [
      groupNode('shop', 'serviceGroup', { label: 'Shop' }),
    ]);

    expect(switchedGroup).toEqual({ id: 'shop', label: 'Shop', isOpened: false });
  });

  it('falls back to the id when the group has no label', () => {
    const { switchedGroup } = getSwitchedGroup(new Map([['shop', closed()]]), [
      groupNode('shop', 'serviceGroupBox', { label: '' }),
    ]);

    expect(switchedGroup?.label).toBe('shop');
  });

  it('is not a switch when the group stays as it was, or appears or disappears', () => {
    const previous = new Map([
      ['shop', closed()],
      ['gone', closed()],
    ]);

    const { switchedGroup } = getSwitchedGroup(previous, [
      groupNode('shop', 'serviceGroup'),
      groupNode('new', 'serviceGroupBox'),
    ]);

    expect(switchedGroup).toBeUndefined();
  });

  it('is not a switch when a group of another strategy has the same id', () => {
    // An open `noValue` by name prefix, then a closed `noValue` by namespace after Group by changes.
    const { switchedGroup, currentGroups } = getSwitchedGroup(
      new Map([['noValue', open('namePrefix')]]),
      [groupNode('noValue', 'serviceGroup', { groupingSource: 'service.namespace' })]
    );

    expect(switchedGroup).toBeUndefined();
    expect(currentGroups.get('noValue')).toEqual(closed('service.namespace'));
  });
});
