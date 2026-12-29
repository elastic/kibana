/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import type {
  ServiceGroupingStrategy,
  ServiceMapEdge,
  ServiceMapGrouping,
  ServiceMapNode,
} from '../../../../common/service_map';
import {
  createEdgeMarker,
  getEdgeId,
  isServiceGroupBoxNode,
  isServiceGroupNode,
} from '../../../../common/service_map';
import { DEFAULT_EDGE_STYLE } from '../../../../common/service_map/constants';
import { EMPTY_STRATEGY_SCORE } from '../../../../common/service_map/test_fixtures';
import { FETCH_STATUS } from '../../../hooks/use_fetcher';
import { useServiceMapGroupingEnabled } from '../../../hooks/use_service_map_grouping_enabled';
import { formatServiceGroupingCountLine } from './format_service_grouping_count_line';
import { useServiceMapGroups } from './use_service_map_groups';

jest.mock('../../../hooks/use_service_map_grouping_enabled', () => ({
  useServiceMapGroupingEnabled: jest.fn(),
}));

const mockedUseServiceMapGroupingEnabled = jest.mocked(useServiceMapGroupingEnabled);

function serviceNode(id: string): ServiceMapNode {
  return {
    id,
    type: 'service',
    position: { x: 0, y: 0 },
    data: { id, label: id, isService: true },
  };
}

function edge(source: string, target: string): ServiceMapEdge {
  return {
    id: getEdgeId(source, target),
    source,
    target,
    type: 'default',
    style: DEFAULT_EDGE_STYLE,
    markerEnd: createEdgeMarker(DEFAULT_EDGE_STYLE.stroke),
    data: { isBidirectional: false },
  };
}

describe('useServiceMapGroups', () => {
  const nodes = [serviceNode('a'), serviceNode('b')];
  const edges = [edge('a', 'b')];

  /** Would collapse a+b into one square when the flag is on. */
  const collapsibleGrouping: ServiceMapGrouping = {
    services: ['a', 'b'],
    automatic: 'namePrefix',
    strategies: [
      {
        source: 'namePrefix',
        passes: true,
        ...EMPTY_STRATEGY_SCORE,
        groups: [
          { id: 'namePrefix:app', kind: 'attribute', attribute: 'namePrefix', value: 'app' },
        ],
        assignment: [0, 0],
      },
    ],
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('does not collapse when the grouping flag is off, even if serviceGrouping is present', () => {
    mockedUseServiceMapGroupingEnabled.mockReturnValue(false);

    const { result } = renderHook(() =>
      useServiceMapGroups({
        nodes,
        edges,
        serviceGrouping: collapsibleGrouping,
        status: FETCH_STATUS.SUCCESS,
      })
    );

    expect(result.current.nodes).toBe(nodes);
    expect(result.current.edges).toBe(edges);
    expect(result.current.countLine).toBeUndefined();
  });

  it('passes through when the flag is on but there is no grouping', () => {
    mockedUseServiceMapGroupingEnabled.mockReturnValue(true);

    const { result } = renderHook(() =>
      useServiceMapGroups({
        nodes,
        edges,
        serviceGrouping: undefined,
        status: FETCH_STATUS.SUCCESS,
      })
    );

    expect(result.current.nodes).toBe(nodes);
    expect(result.current.edges).toBe(edges);
    expect(result.current.countLine).toBeUndefined();
  });

  it('omits the count line when grouping is present but nothing collapses', () => {
    mockedUseServiceMapGroupingEnabled.mockReturnValue(true);
    const grouping: ServiceMapGrouping = {
      services: ['a', 'b'],
      automatic: 'namePrefix',
      strategies: [
        {
          source: 'namePrefix',
          passes: true,
          ...EMPTY_STRATEGY_SCORE,
          groups: [
            { id: 'namePrefix:a', kind: 'attribute', attribute: 'namePrefix', value: 'a' },
            { id: 'namePrefix:b', kind: 'attribute', attribute: 'namePrefix', value: 'b' },
          ],
          // Each service alone → groups of 1 stay as service nodes.
          assignment: [0, 1],
        },
      ],
    };

    const { result } = renderHook(() =>
      useServiceMapGroups({ nodes, edges, serviceGrouping: grouping, status: FETCH_STATUS.SUCCESS })
    );

    expect(result.current.nodes).toHaveLength(2);
    expect(result.current.countLine).toBeUndefined();
  });

  it('returns a count line when at least one closed group is drawn', () => {
    mockedUseServiceMapGroupingEnabled.mockReturnValue(true);

    const { result } = renderHook(() =>
      useServiceMapGroups({
        nodes,
        edges,
        serviceGrouping: collapsibleGrouping,
        status: FETCH_STATUS.SUCCESS,
      })
    );

    expect(result.current.countLine).toBe('2 services in 1 group, by name prefix');
  });

  describe('opening and closing a group', () => {
    const groupId = 'namePrefix:app';

    it('opens a group as a box around its members, and closes it again', () => {
      mockedUseServiceMapGroupingEnabled.mockReturnValue(true);
      const { result } = renderHook(() =>
        useServiceMapGroups({
          nodes,
          edges,
          serviceGrouping: collapsibleGrouping,
          status: FETCH_STATUS.SUCCESS,
        })
      );
      expect(result.current.nodes.map(({ id }) => id)).toEqual([groupId]);

      act(() => result.current.openGroup(groupId));

      expect(result.current.nodes.map(({ id }) => id)).toEqual([groupId, 'a', 'b']);
      expect(result.current.nodes.filter(isServiceGroupBoxNode)).toHaveLength(1);
      expect(result.current.nodes.filter(({ parentId }) => parentId === groupId)).toHaveLength(2);

      act(() => result.current.closeGroup(groupId));

      expect(result.current.nodes.map(({ id }) => id)).toEqual([groupId]);
      expect(result.current.nodes.filter(isServiceGroupNode)).toHaveLength(1);
    });

    it('still counts an open group in the count line', () => {
      mockedUseServiceMapGroupingEnabled.mockReturnValue(true);
      const { result } = renderHook(() =>
        useServiceMapGroups({
          nodes,
          edges,
          serviceGrouping: collapsibleGrouping,
          status: FETCH_STATUS.SUCCESS,
        })
      );

      act(() => result.current.openGroup(groupId));

      expect(result.current.countLine).toBe('2 services in 1 group, by name prefix');
    });

    it('keeps the same callbacks across renders', () => {
      mockedUseServiceMapGroupingEnabled.mockReturnValue(true);
      const { result, rerender } = renderHook(() =>
        useServiceMapGroups({
          nodes,
          edges,
          serviceGrouping: collapsibleGrouping,
          status: FETCH_STATUS.SUCCESS,
        })
      );
      const { openGroup, closeGroup } = result.current;

      act(() => openGroup(groupId));
      rerender();

      expect(result.current.openGroup).toBe(openGroup);
      expect(result.current.closeGroup).toBe(closeGroup);
    });

    it('does not group the map again when a group is opened that is already open', () => {
      mockedUseServiceMapGroupingEnabled.mockReturnValue(true);
      const { result } = renderHook(() =>
        useServiceMapGroups({
          nodes,
          edges,
          serviceGrouping: collapsibleGrouping,
          status: FETCH_STATUS.SUCCESS,
        })
      );
      act(() => result.current.openGroup(groupId));
      const openNodes = result.current.nodes;

      act(() => result.current.openGroup(groupId));

      expect(result.current.nodes).toBe(openNodes);
    });

    it('does not group the map again when a group is closed that is not open', () => {
      mockedUseServiceMapGroupingEnabled.mockReturnValue(true);
      const { result } = renderHook(() =>
        useServiceMapGroups({
          nodes,
          edges,
          serviceGrouping: collapsibleGrouping,
          status: FETCH_STATUS.SUCCESS,
        })
      );
      const closedNodes = result.current.nodes;

      act(() => result.current.closeGroup(groupId));
      act(() => result.current.closeGroup('namePrefix:other'));

      expect(result.current.nodes).toBe(closedNodes);
    });

    it('ignores opening a group while the grouping flag is off', () => {
      mockedUseServiceMapGroupingEnabled.mockReturnValue(false);
      const { result } = renderHook(() =>
        useServiceMapGroups({
          nodes,
          edges,
          serviceGrouping: collapsibleGrouping,
          status: FETCH_STATUS.SUCCESS,
        })
      );

      act(() => result.current.openGroup(groupId));

      expect(result.current.nodes).toBe(nodes);
    });
  });

  describe('Group by', () => {
    const threeNodes = [serviceNode('a'), serviceNode('b'), serviceNode('c')];
    const threeEdges = [edge('a', 'b'), edge('b', 'c')];

    const strategy = (
      source: ServiceGroupingStrategy['source'],
      groups: ServiceGroupingStrategy['groups'],
      assignment: number[]
    ): ServiceGroupingStrategy => ({
      source,
      passes: true,
      ...EMPTY_STRATEGY_SCORE,
      groups,
      assignment,
    });

    // Both strategies have a catch-all with the same id, `noValue`, holding different services:
    // a and b by name prefix, b and c by namespace.
    const byNamePrefix = strategy(
      'namePrefix',
      [
        { id: 'noValue', kind: 'noValue', attribute: 'namePrefix' },
        { id: 'namePrefix:c', kind: 'attribute', attribute: 'namePrefix', value: 'c' },
      ],
      [0, 0, 1]
    );
    const byNamespace = strategy(
      'service.namespace',
      [
        {
          id: 'service.namespace:shop',
          kind: 'attribute',
          attribute: 'service.namespace',
          value: 'shop',
        },
        { id: 'noValue', kind: 'noValue', attribute: 'service.namespace' },
      ],
      [0, 1, 1]
    );
    const grouping: ServiceMapGrouping = {
      services: ['a', 'b', 'c'],
      automatic: 'namePrefix',
      strategies: [byNamePrefix, byNamespace],
    };
    // Drawn by name prefix, c stays a service; by namespace, a does.
    const drawnByNamePrefix = ['c', 'noValue'];
    const drawnByNamespace = ['a', 'noValue'];

    const drawnIds = (drawn: ServiceMapNode[]) => drawn.map(({ id }) => id).sort();
    const openBoxIds = (drawn: ServiceMapNode[]) =>
      drawn.filter(isServiceGroupBoxNode).map(({ id }) => id);

    interface Response {
      serviceGrouping?: ServiceMapGrouping;
      /** Successful unless set. */
      status?: FETCH_STATUS;
    }
    const loading: Response = { serviceGrouping: undefined, status: FETCH_STATUS.LOADING };
    const failed: Response = { serviceGrouping: undefined, status: FETCH_STATUS.FAILURE };
    const tooFewServices: Response = { serviceGrouping: undefined };

    const renderGroups = (initialProps: Response = { serviceGrouping: grouping }) =>
      renderHook(
        ({ serviceGrouping, status = FETCH_STATUS.SUCCESS }: Response) =>
          useServiceMapGroups({ nodes: threeNodes, edges: threeEdges, serviceGrouping, status }),
        { initialProps }
      );

    beforeEach(() => {
      mockedUseServiceMapGroupingEnabled.mockReturnValue(true);
    });

    it('is missing when the grouping flag is off', () => {
      mockedUseServiceMapGroupingEnabled.mockReturnValue(false);

      const { result } = renderGroups();

      expect(result.current.groupBy).toBeUndefined();
    });

    describe('while the map loads again', () => {
      it('keeps the options of the last response, which cannot be changed', () => {
        const { result, rerender } = renderGroups();

        rerender(loading);

        expect(result.current.groupBy).toEqual({
          value: 'automatic',
          automatic: 'namePrefix',
          strategies: [byNamePrefix, byNamespace],
          isLoading: true,
          onChange: expect.any(Function),
        });
        // Nothing is drawn grouped: there is no response to group.
        expect(result.current.nodes).toBe(threeNodes);
        expect(result.current.countLine).toBeUndefined();
      });

      it('shows the strategy picked', () => {
        const { result, rerender } = renderGroups();
        act(() => result.current.groupBy?.onChange('service.namespace'));

        rerender(loading);

        expect(result.current.groupBy).toMatchObject({
          value: 'service.namespace',
          isLoading: true,
        });
      });

      it('takes the options of the new response once it arrives', () => {
        const { result, rerender } = renderGroups();
        rerender(loading);

        rerender({ serviceGrouping: { ...grouping, automatic: 'service.namespace' } });

        expect(result.current.groupBy).toMatchObject({
          automatic: 'service.namespace',
          isLoading: false,
        });
      });

      it('is missing while the map loads for the first time', () => {
        const { result } = renderGroups(loading);

        expect(result.current.groupBy).toBeUndefined();
      });

      it.each([
        ['a successful response without grouping', tooFewServices],
        ['a failed request', failed],
      ])('is missing after %s, and while the map loads again after it', (_, response) => {
        const { result, rerender } = renderGroups();

        rerender(response);
        expect(result.current.groupBy).toBeUndefined();

        rerender(loading);
        expect(result.current.groupBy).toBeUndefined();
      });

      it('is missing when the grouping flag is off', () => {
        mockedUseServiceMapGroupingEnabled.mockReturnValue(false);
        const { result, rerender } = renderGroups();

        rerender(loading);

        expect(result.current.groupBy).toBeUndefined();
      });
    });

    it('is missing when the response has no grouping', () => {
      const { result } = renderGroups({ serviceGrouping: undefined });

      expect(result.current.groupBy).toBeUndefined();
    });

    it('starts on automatic, with every strategy in the response', () => {
      const { result } = renderGroups();

      expect(result.current.groupBy).toEqual({
        value: 'automatic',
        automatic: 'namePrefix',
        strategies: [byNamePrefix, byNamespace],
        isLoading: false,
        onChange: expect.any(Function),
      });
      expect(drawnIds(result.current.nodes)).toEqual(drawnByNamePrefix);
      expect(result.current.countLine).toBe(
        formatServiceGroupingCountLine(grouping, 'namePrefix', 1)
      );
    });

    it('groups the map by the strategy picked, and back by automatic', () => {
      const { result } = renderGroups();

      act(() => result.current.groupBy?.onChange('service.namespace'));

      expect(result.current.groupBy).toMatchObject({
        value: 'service.namespace',
        automatic: 'namePrefix',
      });
      expect(drawnIds(result.current.nodes)).toEqual(drawnByNamespace);
      expect(result.current.countLine).toBe(
        formatServiceGroupingCountLine(grouping, 'service.namespace', 1)
      );

      act(() => result.current.groupBy?.onChange('automatic'));

      expect(result.current.groupBy).toMatchObject({
        value: 'automatic',
      });
      expect(drawnIds(result.current.nodes)).toEqual(drawnByNamePrefix);
    });

    it('follows the automatic strategy of each new response', () => {
      const { result, rerender } = renderGroups();

      rerender({ serviceGrouping: { ...grouping, automatic: 'service.namespace' } });

      expect(result.current.groupBy).toMatchObject({
        value: 'automatic',
        automatic: 'service.namespace',
      });
      expect(drawnIds(result.current.nodes)).toEqual(drawnByNamespace);
    });

    it('keeps the strategy picked while new responses have it, whatever their automatic one', () => {
      const { result, rerender } = renderGroups();
      act(() => result.current.groupBy?.onChange('namePrefix'));

      rerender({ serviceGrouping: { ...grouping, automatic: 'service.namespace' } });

      expect(result.current.groupBy).toMatchObject({
        value: 'namePrefix',
        automatic: 'service.namespace',
      });
      expect(drawnIds(result.current.nodes)).toEqual(drawnByNamePrefix);
    });

    it('goes back to automatic, and drops the pick, when a response does not have it', () => {
      const { result, rerender } = renderGroups();
      act(() => result.current.groupBy?.onChange('service.namespace'));

      rerender({ serviceGrouping: { ...grouping, strategies: [byNamePrefix] } });

      expect(result.current.groupBy).toMatchObject({
        value: 'automatic',
      });
      expect(drawnIds(result.current.nodes)).toEqual(drawnByNamePrefix);

      // Back in a later response, it is not drawn until it is picked again.
      rerender({ serviceGrouping: grouping });

      expect(result.current.groupBy?.value).toBe('automatic');
      expect(drawnIds(result.current.nodes)).toEqual(drawnByNamePrefix);
    });

    it.each([
      ['loading', loading],
      ['failed', failed],
    ])('keeps the strategy picked through a %s request', (_, response) => {
      const { result, rerender } = renderGroups();
      act(() => result.current.groupBy?.onChange('service.namespace'));

      rerender(response);
      rerender({ serviceGrouping: { ...grouping } });

      expect(result.current.groupBy?.value).toBe('service.namespace');
      expect(drawnIds(result.current.nodes)).toEqual(drawnByNamespace);
    });

    it('drops the strategy picked on a successful response without grouping', () => {
      const { result, rerender } = renderGroups();
      act(() => result.current.groupBy?.onChange('service.namespace'));

      rerender(tooFewServices);
      expect(result.current.groupBy).toBeUndefined();

      // Grouped again, with the strategy picked: drawn by automatic until it is picked again.
      rerender({ serviceGrouping: grouping });

      expect(result.current.groupBy?.value).toBe('automatic');
      expect(drawnIds(result.current.nodes)).toEqual(drawnByNamePrefix);
    });

    describe('none', () => {
      it('draws the map ungrouped, without a count line', () => {
        const { result } = renderGroups();

        act(() => result.current.groupBy?.onChange('none'));

        expect(result.current.groupBy?.value).toBe('none');
        expect(result.current.nodes).toBe(threeNodes);
        expect(result.current.edges).toBe(threeEdges);
        expect(result.current.countLine).toBeUndefined();
      });

      it('groups the map again when automatic or a strategy is picked', () => {
        const { result } = renderGroups();
        act(() => result.current.groupBy?.onChange('none'));

        act(() => result.current.groupBy?.onChange('service.namespace'));
        expect(drawnIds(result.current.nodes)).toEqual(drawnByNamespace);

        act(() => result.current.groupBy?.onChange('none'));
        act(() => result.current.groupBy?.onChange('automatic'));
        expect(drawnIds(result.current.nodes)).toEqual(drawnByNamePrefix);
      });

      it('stays picked through new responses, whatever their automatic strategy', () => {
        const { result, rerender } = renderGroups();
        act(() => result.current.groupBy?.onChange('none'));

        rerender({ serviceGrouping: { ...grouping, automatic: 'service.namespace' } });
        rerender({ serviceGrouping: { ...grouping, strategies: [byNamespace] } });

        expect(result.current.groupBy?.value).toBe('none');
        expect(result.current.nodes).toBe(threeNodes);
      });

      it('is shown while the map loads again', () => {
        const { result, rerender } = renderGroups();
        act(() => result.current.groupBy?.onChange('none'));

        rerender(loading);

        expect(result.current.groupBy).toMatchObject({ value: 'none', isLoading: true });
      });

      it('is dropped by a successful response without grouping', () => {
        const { result, rerender } = renderGroups();
        act(() => result.current.groupBy?.onChange('none'));

        rerender(tooFewServices);
        rerender({ serviceGrouping: grouping });

        expect(result.current.groupBy?.value).toBe('automatic');
        expect(drawnIds(result.current.nodes)).toEqual(drawnByNamePrefix);
      });

      it('closes every open group, which do not reopen when grouped again', () => {
        const { result } = renderGroups();
        act(() => result.current.openGroup('noValue'));

        act(() => result.current.groupBy?.onChange('none'));
        act(() => result.current.groupBy?.onChange('automatic'));

        expect(openBoxIds(result.current.nodes)).toEqual([]);
        expect(drawnIds(result.current.nodes)).toEqual(drawnByNamePrefix);
      });
    });

    describe('open groups', () => {
      it('closes every open group when another strategy is picked, even one with the same id', () => {
        const { result } = renderGroups();
        act(() => result.current.openGroup('noValue'));
        expect(openBoxIds(result.current.nodes)).toEqual(['noValue']);

        act(() => result.current.groupBy?.onChange('service.namespace'));

        expect(openBoxIds(result.current.nodes)).toEqual([]);
        expect(drawnIds(result.current.nodes)).toEqual(drawnByNamespace);

        // Not remembered for the strategy they were opened in either.
        act(() => result.current.groupBy?.onChange('automatic'));

        expect(openBoxIds(result.current.nodes)).toEqual([]);
      });

      it('closes every open group when automatic resolves to another strategy', () => {
        const { result, rerender } = renderGroups();
        act(() => result.current.openGroup('noValue'));

        rerender({ serviceGrouping: { ...grouping, automatic: 'service.namespace' } });

        expect(openBoxIds(result.current.nodes)).toEqual([]);
        expect(drawnIds(result.current.nodes)).toEqual(drawnByNamespace);
      });

      it('closes every open group when a pick goes back to automatic for a response without it', () => {
        const { result, rerender } = renderGroups();
        act(() => result.current.groupBy?.onChange('service.namespace'));
        act(() => result.current.openGroup('noValue'));

        rerender({ serviceGrouping: { ...grouping, strategies: [byNamePrefix] } });

        expect(openBoxIds(result.current.nodes)).toEqual([]);
      });

      it('keeps open groups through new responses drawn with the same strategy', () => {
        const { result, rerender } = renderGroups();
        act(() => result.current.openGroup('noValue'));

        rerender({ serviceGrouping: { ...grouping } });
        expect(openBoxIds(result.current.nodes)).toEqual(['noValue']);
      });

      it.each([
        ['loading', loading],
        ['failed', failed],
      ])('keeps open groups through a %s request', (_, response) => {
        const { result, rerender } = renderGroups();
        act(() => result.current.openGroup('noValue'));

        rerender(response);
        rerender({ serviceGrouping: { ...grouping } });

        expect(openBoxIds(result.current.nodes)).toEqual(['noValue']);
      });

      it('closes every open group on a successful response without grouping', () => {
        const { result, rerender } = renderGroups();
        act(() => result.current.openGroup('noValue'));

        rerender(tooFewServices);
        // Grouped again by the same strategy: what was open before does not reopen.
        rerender({ serviceGrouping: { ...grouping } });

        expect(openBoxIds(result.current.nodes)).toEqual([]);
        expect(drawnIds(result.current.nodes)).toEqual(drawnByNamePrefix);
      });

      it('keeps open groups when the strategy picked is the one automatic resolved to', () => {
        const { result } = renderGroups();
        act(() => result.current.openGroup('noValue'));

        act(() => result.current.groupBy?.onChange('namePrefix'));

        expect(openBoxIds(result.current.nodes)).toEqual(['noValue']);
      });
    });
  });
});
