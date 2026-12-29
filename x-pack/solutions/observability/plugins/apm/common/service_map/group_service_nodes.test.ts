/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SPAN_DESTINATION_SERVICE_RESOURCE, SPAN_SUBTYPE, SPAN_TYPE } from '../es_fields/apm';
import type {
  GroupedConnectionInfo,
  ServiceMapEdge,
  ServiceMapGrouping,
  ServiceMapNode,
  ServiceNodeData,
} from './types';
import { isServiceGroupBoxNodeData, isServiceGroupNodeData, isServiceNodeData } from './types';
import { groupServiceNodes } from './group_service_nodes';
import { createEdgeMarker, getEdgeId } from './utils';
import { DEFAULT_EDGE_STYLE, GROUP_BOX_DRAG_HANDLE_CLASS_NAME } from './constants';
import { EMPTY_STRATEGY_SCORE } from './test_fixtures';

/** Illustration payload (service.namespace strategy). */
const ILLUSTRATION_GROUPING: ServiceMapGrouping = {
  services: [
    'auth',
    'billing',
    'cart',
    'checkout',
    'cron-job',
    'frontend',
    'indexer',
    'ledger',
    'search',
  ],
  automatic: 'service.namespace',
  strategies: [
    {
      source: 'service.namespace',
      passes: true,
      ...EMPTY_STRATEGY_SCORE,
      groups: [
        { id: 'shared', kind: 'shared' },
        {
          id: 'service.namespace:shop',
          kind: 'attribute',
          attribute: 'service.namespace',
          value: 'shop',
        },
        {
          id: 'service.namespace:finance',
          kind: 'attribute',
          attribute: 'service.namespace',
          value: 'finance',
        },
        { id: 'notConnected', kind: 'notConnected' },
        { id: 'calls:search', kind: 'calls', busiestService: 'search' },
      ],
      // auth→shared, billing→finance, cart→shop, checkout→shop, cron→notConnected,
      // frontend→shop, indexer→calls:search, ledger→finance, search→calls:search
      assignment: [0, 2, 1, 1, 3, 1, 4, 2, 4],
    },
  ],
};

function serviceNode(id: string, extra: Partial<ServiceNodeData> = {}): ServiceMapNode {
  return {
    id,
    type: 'service',
    position: { x: 0, y: 0 },
    data: { id, label: id, isService: true, ...extra },
  };
}

function dependencyNode(id: string): ServiceMapNode {
  return {
    id,
    type: 'dependency',
    position: { x: 0, y: 0 },
    data: { id, label: id, isService: false },
  };
}

function memberConnection(
  source: string,
  target: string,
  extra: {
    targetLabel?: string;
    resources?: string[];
    isGrouped?: boolean;
    groupedConnections?: GroupedConnectionInfo[];
  } = {}
) {
  return { source, target, sourceLabel: source, targetLabel: target, ...extra };
}

function groupedResourcesNode(
  id: string,
  label: string,
  groupedConnections: GroupedConnectionInfo[],
  count = groupedConnections.length
): ServiceMapNode {
  return {
    id,
    type: 'groupedResources',
    position: { x: 0, y: 0 },
    data: { id, label, isService: false, isGrouped: true, groupedConnections, count },
  };
}

function edge(source: string, target: string, bidirectional = false): ServiceMapEdge {
  const marker = createEdgeMarker(DEFAULT_EDGE_STYLE.stroke);
  return {
    id: getEdgeId(source, target),
    source,
    target,
    type: 'default',
    style: DEFAULT_EDGE_STYLE,
    markerEnd: marker,
    ...(bidirectional ? { markerStart: marker } : {}),
    data: { isBidirectional: bidirectional },
  };
}

function illustrationNodes(): ServiceMapNode[] {
  return ILLUSTRATION_GROUPING.services.map((name) =>
    serviceNode(name, {
      stats: {
        transactionType: 'request',
        throughput: 10,
        failedTransactionRate: 0.1,
        latency: 1_000,
        requestCount: 100,
      },
    })
  );
}

describe('groupServiceNodes', () => {
  it('is a no-op without serviceGrouping', () => {
    const nodes = [serviceNode('a'), serviceNode('b')];
    const edges = [edge('a', 'b')];
    const result = groupServiceNodes(nodes, edges, undefined);
    expect(result.nodes).toBe(nodes);
    expect(result.edges).toBe(edges);
  });

  it('collapses groups of 2+ and leaves singles and dependencies', () => {
    const nodes = [...illustrationNodes(), dependencyNode('postgres')];
    const edges = [
      edge('frontend', 'cart'),
      edge('cart', 'checkout'),
      edge('checkout', 'billing'),
      edge('billing', 'ledger'),
      edge('frontend', 'auth'),
      edge('search', 'indexer'),
      edge('checkout', 'postgres'),
    ];

    const { nodes: nextNodes, edges: nextEdges } = groupServiceNodes(
      nodes,
      edges,
      ILLUSTRATION_GROUPING
    );

    const groupNodes = nextNodes.filter((n) => isServiceGroupNodeData(n.data));
    const serviceNodes = nextNodes.filter((n) => isServiceNodeData(n.data));
    const deps = nextNodes.filter((n) => n.type === 'dependency');

    // shop: frontend, cart, checkout (3)
    // finance: billing, ledger (2)
    // calls:search: indexer, search (2)
    // shared: auth (1) — stays a service
    // notConnected: cron-job (1) — stays a service
    expect(groupNodes).toHaveLength(3);
    expect(serviceNodes.map((n) => n.id).sort()).toEqual(['auth', 'cron-job']);
    expect(deps).toHaveLength(1);

    const shop = groupNodes.find((n) => n.id === 'service.namespace:shop');
    expect(shop?.data).toMatchObject({
      label: 'shop',
      memberCount: 3,
      groupKind: 'attribute',
    });
    expect(isServiceGroupNodeData(shop!.data) && shop!.data.stats).toMatchObject({
      throughput: 30,
      requestCount: 300,
      failedTransactionRate: 0.1,
      latency: 1_000,
    });

    // Intra-group edges dropped; checkout→billing becomes shop→finance; checkout→postgres → shop→postgres
    const edgeKeys = nextEdges.map((e) => `${e.source}>${e.target}`).sort();
    expect(edgeKeys).toContain('service.namespace:shop>service.namespace:finance');
    expect(edgeKeys).toContain('service.namespace:shop>postgres');
    expect(edgeKeys).toContain('service.namespace:shop>auth');
    expect(edgeKeys.some((k) => k.includes('frontend') || k.includes('cart'))).toBe(false);
    expect(edgeKeys).not.toContain('search>indexer');
    expect(edgeKeys.every((k) => !k.startsWith('calls:search>calls:search'))).toBe(true);
  });

  it('keeps bidirectional markers when merging edges onto a closed group', () => {
    const grouping: ServiceMapGrouping = {
      services: ['app-a', 'app-b'],
      automatic: 'namePrefix',
      strategies: [
        {
          source: 'namePrefix',
          passes: true,
          ...EMPTY_STRATEGY_SCORE,
          groups: [
            {
              id: 'namePrefix:app',
              kind: 'attribute',
              attribute: 'namePrefix',
              value: 'app',
            },
          ],
          assignment: [0, 0],
        },
      ],
    };
    const nodes = [serviceNode('app-a'), serviceNode('app-b'), dependencyNode('postgres')];
    // First edge is one-way; second is both ways. Both become namePrefix:app → postgres.
    const edges = [edge('app-a', 'postgres'), edge('app-b', 'postgres', true)];

    const { edges: nextEdges } = groupServiceNodes(nodes, edges, grouping);
    const toPostgres = nextEdges.find(
      (e) => e.source === 'namePrefix:app' && e.target === 'postgres'
    );

    expect(toPostgres?.data?.isBidirectional).toBe(true);
    expect(toPostgres?.markerStart).toBeDefined();
    expect(toPostgres?.markerEnd).toBeDefined();
  });

  it('merges opposite remapped edges into one bidirectional edge', () => {
    // checkout→billing and ledger→cart become shop→finance and finance→shop; keep one ↔ edge.
    const nodes = [
      serviceNode('checkout'),
      serviceNode('cart'),
      serviceNode('billing'),
      serviceNode('ledger'),
      ...ILLUSTRATION_GROUPING.services
        .filter((n) => !['checkout', 'cart', 'billing', 'ledger'].includes(n))
        .map((n) => serviceNode(n)),
    ];
    const edges = [edge('checkout', 'billing'), edge('ledger', 'cart')];

    const { edges: nextEdges } = groupServiceNodes(nodes, edges, ILLUSTRATION_GROUPING);
    const betweenGroups = nextEdges.filter(
      (e) =>
        (e.source === 'service.namespace:shop' && e.target === 'service.namespace:finance') ||
        (e.source === 'service.namespace:finance' && e.target === 'service.namespace:shop')
    );

    expect(betweenGroups).toHaveLength(1);
    expect(betweenGroups[0].data?.isBidirectional).toBe(true);
    expect(betweenGroups[0].markerStart).toBeDefined();
    expect(betweenGroups[0].markerEnd).toBeDefined();
  });

  it('keeps the other direction when opposite edges merge onto groups', () => {
    const nodes = [
      serviceNode('checkout'),
      serviceNode('cart'),
      serviceNode('billing'),
      serviceNode('ledger'),
      ...ILLUSTRATION_GROUPING.services
        .filter((name) => !['checkout', 'cart', 'billing', 'ledger'].includes(name))
        .map((name) => serviceNode(name)),
    ];
    const shopToFinance = edge('checkout', 'billing');
    shopToFinance.data = {
      isBidirectional: false,
      sourceLabel: 'checkout',
      targetLabel: 'billing',
      resources: ['billing:8080'],
    };
    const financeToShop = edge('ledger', 'cart');
    financeToShop.data = {
      isBidirectional: false,
      sourceLabel: 'ledger',
      targetLabel: 'cart',
      resources: ['cart:8080'],
    };

    const { edges: nextEdges } = groupServiceNodes(
      nodes,
      [shopToFinance, financeToShop],
      ILLUSTRATION_GROUPING
    );
    const betweenGroups = nextEdges.filter((nextEdge) => nextEdge.data?.isBidirectional);

    expect(betweenGroups).toHaveLength(1);
    expect(betweenGroups[0].data?.sourceLabel).toBe('shop');
    expect(betweenGroups[0].data?.targetLabel).toBe('finance');
    expect(betweenGroups[0].data?.serviceGroupConnections).toEqual([
      memberConnection('checkout', 'billing', { resources: ['billing:8080'] }),
    ]);
    expect(betweenGroups[0].data?.reverse).toEqual({
      sourceLabel: 'finance',
      targetLabel: 'shop',
      serviceGroupConnections: [memberConnection('ledger', 'cart', { resources: ['cart:8080'] })],
    });
  });

  it('keeps every member pair on a closed group edge, including a single one', () => {
    const nodes = [...illustrationNodes(), dependencyNode('postgres')];
    const edges = [
      edge('checkout', 'postgres'),
      edge('cart', 'postgres'),
      edge('frontend', 'auth'),
    ];

    const { edges: nextEdges } = groupServiceNodes(nodes, edges, ILLUSTRATION_GROUPING);
    const toPostgres = nextEdges.find(
      (nextEdge) => nextEdge.source === 'service.namespace:shop' && nextEdge.target === 'postgres'
    );
    const toAuth = nextEdges.find((nextEdge) => nextEdge.target === 'auth');

    expect(toPostgres?.data?.sourceLabel).toBe('shop');
    expect(toPostgres?.data?.targetLabel).toBe('postgres');
    expect(toPostgres?.data?.serviceGroupConnections).toEqual([
      memberConnection('checkout', 'postgres'),
      memberConnection('cart', 'postgres'),
    ]);
    expect(toAuth?.data?.serviceGroupConnections).toEqual([memberConnection('frontend', 'auth')]);
  });

  it('keeps the member and its resources on a group to N resources edge', () => {
    const resources: GroupedConnectionInfo[] = [
      { id: 'res-a', label: 'GET /a', [SPAN_DESTINATION_SERVICE_RESOURCE]: 'api/a' },
      { id: 'res-b', label: 'GET /b', [SPAN_DESTINATION_SERVICE_RESOURCE]: 'api/b' },
    ];
    const resourceGroup = groupedResourcesNode('resources', '2 http resources', resources);
    const fromCheckout = edge('checkout', 'resources');
    fromCheckout.data = {
      isBidirectional: false,
      isGrouped: true,
      groupedConnections: resources,
      sourceLabel: 'checkout',
      targetLabel: '2 http resources',
    };
    const fromCart = edge('cart', 'resources');
    fromCart.data = {
      isBidirectional: false,
      isGrouped: true,
      groupedConnections: resources,
      sourceLabel: 'cart',
      targetLabel: '2 http resources',
    };

    const { edges: nextEdges } = groupServiceNodes(
      [...illustrationNodes(), resourceGroup],
      [fromCheckout, fromCart],
      ILLUSTRATION_GROUPING
    );
    const grouped = nextEdges.find((nextEdge) => nextEdge.target === 'resources');

    expect(grouped?.data?.sourceLabel).toBe('shop');
    expect(grouped?.data?.targetLabel).toBe('2 http resources');
    expect(grouped?.data?.serviceGroupConnections).toEqual([
      memberConnection('checkout', 'resources', {
        targetLabel: '2 http resources',
        isGrouped: true,
        groupedConnections: resources,
      }),
      memberConnection('cart', 'resources', {
        targetLabel: '2 http resources',
        isGrouped: true,
        groupedConnections: resources,
      }),
    ]);
  });

  it('titles a queue or N resources edge with the group name and does not list its pairs', () => {
    const queue: ServiceMapNode = {
      id: '>orders',
      type: 'dependency',
      position: { x: 0, y: 0 },
      data: { id: '>orders', label: 'orders', isService: false },
    };
    const queueEdge = edge('>orders', 'checkout');
    queueEdge.data = {
      isBidirectional: false,
      sourceLabel: 'orders',
      targetLabel: 'checkout',
      sourceData: {
        id: '>orders',
        [SPAN_DESTINATION_SERVICE_RESOURCE]: 'orders',
        [SPAN_TYPE]: 'messaging',
        [SPAN_SUBTYPE]: 'kafka',
      },
    };
    const resourceEdge = edge('resources', 'billing');
    resourceEdge.data = {
      isBidirectional: false,
      isGrouped: true,
      sourceLabel: 'resources',
      targetLabel: 'billing',
    };
    const resourceGroup = groupedResourcesNode('resources', '4 http resources', [], 4);

    const { edges: nextEdges } = groupServiceNodes(
      [...illustrationNodes(), queue, resourceGroup],
      [queueEdge, resourceEdge],
      ILLUSTRATION_GROUPING
    );
    const toShop = nextEdges.find((nextEdge) => nextEdge.source === '>orders');
    const toFinance = nextEdges.find((nextEdge) => nextEdge.source === 'resources');

    expect(toShop?.data).toMatchObject({
      sourceLabel: 'orders',
      targetLabel: 'shop',
    });
    expect(toShop?.data?.serviceGroupConnections).toBeUndefined();
    expect(toFinance?.data).toMatchObject({
      sourceLabel: '4 http resources',
      targetLabel: 'finance',
    });
    expect(toFinance?.data?.serviceGroupConnections).toBeUndefined();
  });

  it('does not list pairs that stay on open-group members', () => {
    const nodes = [...illustrationNodes(), dependencyNode('postgres')];
    const edges = [
      edge('frontend', 'cart'),
      edge('checkout', 'postgres'),
      edge('checkout', 'billing'),
    ];

    const { edges: nextEdges } = groupServiceNodes(
      nodes,
      edges,
      ILLUSTRATION_GROUPING,
      undefined,
      new Set(['service.namespace:shop'])
    );

    expect(
      nextEdges.find((nextEdge) => nextEdge.source === 'frontend')?.data?.serviceGroupConnections
    ).toBeUndefined();
    expect(
      nextEdges.find((nextEdge) => nextEdge.target === 'postgres')?.data?.serviceGroupConnections
    ).toBeUndefined();
    // checkout stays a service because shop is open, and billing is inside the closed finance group.
    const toFinance = nextEdges.find((nextEdge) => nextEdge.target === 'service.namespace:finance');
    expect(toFinance?.data?.sourceLabel).toBe('checkout');
    expect(toFinance?.data?.targetLabel).toBe('finance');
    expect(toFinance?.data?.serviceGroupConnections).toEqual([
      memberConnection('checkout', 'billing'),
    ]);
  });

  it('keeps the transaction type with the most requests', () => {
    const grouping: ServiceMapGrouping = {
      services: ['alpha', 'beta'],
      automatic: 'namePrefix',
      strategies: [
        {
          source: 'namePrefix',
          passes: true,
          ...EMPTY_STRATEGY_SCORE,
          groups: [
            {
              id: 'namePrefix:app',
              kind: 'attribute',
              attribute: 'namePrefix',
              value: 'app',
            },
          ],
          assignment: [0, 0],
        },
      ],
    };
    const nodes = [
      serviceNode('alpha', {
        stats: {
          transactionType: 'request',
          throughput: 1,
          failedTransactionRate: 0,
          latency: 100,
          requestCount: 10,
        },
      }),
      serviceNode('beta', {
        stats: {
          transactionType: 'messaging',
          throughput: 9,
          failedTransactionRate: 0,
          latency: 200,
          requestCount: 90,
        },
      }),
    ];

    const { nodes: nextNodes } = groupServiceNodes(nodes, [], grouping);
    const group = nextNodes.find((node) => isServiceGroupNodeData(node.data));

    expect(isServiceGroupNodeData(group!.data) && group!.data.stats).toMatchObject({
      transactionType: 'messaging',
      throughput: 10,
      requestCount: 100,
    });
  });

  it('rolls up alerts, SLO, and highest anomaly', () => {
    const nodes = [
      serviceNode('frontend', {
        alertsCount: 2,
        sloStatus: 'degrading',
        sloCount: 1,
        serviceAnomalyStats: { anomalyScore: 40 },
        stats: {
          transactionType: 'request',
          throughput: 10,
          failedTransactionRate: 0,
          latency: 100,
          requestCount: 50,
        },
      }),
      serviceNode('cart', {
        alertsCount: 1,
        sloStatus: 'violated',
        sloCount: 2,
        serviceAnomalyStats: { anomalyScore: 90 },
        stats: {
          transactionType: 'request',
          throughput: 5,
          failedTransactionRate: 0.2,
          latency: 500,
          requestCount: 50,
        },
      }),
      serviceNode('checkout', {
        stats: {
          transactionType: 'request',
          throughput: 5,
          failedTransactionRate: null,
          latency: 200,
          requestCount: 50,
        },
      }),
      // keep other services so assignment indices resolve
      ...ILLUSTRATION_GROUPING.services
        .filter((n) => !['frontend', 'cart', 'checkout'].includes(n))
        .map((n) => serviceNode(n)),
    ];

    const { nodes: nextNodes } = groupServiceNodes(nodes, [], ILLUSTRATION_GROUPING);
    const shop = nextNodes.find((n) => n.id === 'service.namespace:shop');
    expect(shop?.data).toMatchObject({
      alertsCount: 3,
      // Worst status is violated; only cart's violated count (2), not frontend's degrading (1)
      sloStatus: 'violated',
      sloCount: 2,
      serviceAnomalyStats: { anomalyScore: 90 },
      stats: {
        throughput: 20,
        requestCount: 150,
        failedTransactionRate: 0.1, // (0*50 + 0.2*50) / 100 — null member ignored
        latency: 500,
      },
    });
  });

  it('sums sloCount only for members matching the rolled-up worst status', () => {
    // Per-service sloCount is status-scoped (getWorstSloStatus). Mixing statuses must not
    // inflate the badge — e.g. 1 violated + 10 healthy must stay "1 Violated", not "11".
    const grouping: ServiceMapGrouping = {
      services: ['alpha', 'beta', 'gamma'],
      automatic: 'namePrefix',
      strategies: [
        {
          source: 'namePrefix',
          passes: true,
          ...EMPTY_STRATEGY_SCORE,
          groups: [
            {
              id: 'namePrefix:service.namespace:svc',
              kind: 'attribute',
              attribute: 'namePrefix',
              value: 'svc',
            },
          ],
          assignment: [0, 0, 0],
        },
      ],
    };
    const nodes = [
      serviceNode('alpha', { sloStatus: 'violated', sloCount: 1 }),
      serviceNode('beta', { sloStatus: 'healthy', sloCount: 10 }),
      serviceNode('gamma', { sloStatus: 'degrading', sloCount: 3 }),
    ];

    const { nodes: nextNodes } = groupServiceNodes(nodes, [], grouping);
    const group = nextNodes.find((node) => isServiceGroupNodeData(node.data));

    expect(group?.data).toMatchObject({
      sloStatus: 'violated',
      sloCount: 1,
    });
  });

  it('uses the requested strategy source when provided', () => {
    const grouping: ServiceMapGrouping = {
      services: ['a', 'b', 'c'],
      automatic: 'calls',
      strategies: [
        {
          source: 'calls',
          passes: true,
          ...EMPTY_STRATEGY_SCORE,
          groups: [{ id: 'calls:a', kind: 'calls', busiestService: 'a' }],
          assignment: [0, 0, 0],
        },
        {
          source: 'namePrefix',
          passes: true,
          ...EMPTY_STRATEGY_SCORE,
          groups: [
            { id: 'namePrefix:x', kind: 'attribute', attribute: 'namePrefix', value: 'x' },
            { id: 'namePrefix:y', kind: 'attribute', attribute: 'namePrefix', value: 'y' },
          ],
          assignment: [0, 0, 1],
        },
      ],
    };
    const nodes = [serviceNode('a'), serviceNode('b'), serviceNode('c')];

    const auto = groupServiceNodes(nodes, [], grouping);
    expect(auto.nodes.filter((n) => isServiceGroupNodeData(n.data))).toHaveLength(1);
    expect(auto.nodes.find((n) => isServiceGroupNodeData(n.data))?.data.label).toBe('a');

    const byPrefix = groupServiceNodes(nodes, [], grouping, 'namePrefix');
    expect(byPrefix.nodes.filter((n) => isServiceGroupNodeData(n.data))).toHaveLength(1);
    expect(byPrefix.nodes.find((n) => n.id === 'namePrefix:x')?.data).toMatchObject({
      label: 'x*',
      memberCount: 2,
    });
    expect(byPrefix.nodes.some((n) => n.id === 'c' && isServiceNodeData(n.data))).toBe(true);
  });

  it('records the strategy each group comes from, on closed groups and the box of an open one', () => {
    const nodes = illustrationNodes();
    const sourcesOf = (result: ReturnType<typeof groupServiceNodes>) =>
      result.nodes.flatMap(({ id, type, data }) =>
        isServiceGroupNodeData(data) || isServiceGroupBoxNodeData(data)
          ? [[id, type, data.groupingSource]]
          : []
      );

    expect(
      sourcesOf(
        groupServiceNodes(
          nodes,
          [],
          ILLUSTRATION_GROUPING,
          'service.namespace',
          new Set(['service.namespace:shop'])
        )
      )
    ).toEqual([
      ['service.namespace:shop', 'serviceGroupBox', 'service.namespace'],
      ['service.namespace:finance', 'serviceGroup', 'service.namespace'],
      ['calls:search', 'serviceGroup', 'service.namespace'],
    ]);
  });

  describe('open groups', () => {
    const SHOP = 'service.namespace:shop';
    const FINANCE = 'service.namespace:finance';

    const openNodes = () => [...illustrationNodes(), dependencyNode('postgres')];
    const open = (...ids: string[]) => new Set(ids);

    it('is the same as closing every group when no group is open', () => {
      const nodes = openNodes();
      const edges = [edge('frontend', 'cart'), edge('checkout', 'billing')];

      const closed = groupServiceNodes(nodes, edges, ILLUSTRATION_GROUPING);

      expect(groupServiceNodes(nodes, edges, ILLUSTRATION_GROUPING, undefined, open())).toEqual(
        closed
      );
    });

    it('names the closed groups and the box of an open group for the element that takes the focus', () => {
      const { nodes: nextNodes } = groupServiceNodes(
        openNodes(),
        [],
        ILLUSTRATION_GROUPING,
        undefined,
        open(SHOP)
      );

      expect(nextNodes.find((n) => n.id === SHOP)?.ariaLabel).toBe(
        'Open service group: shop, 3 services. Press Enter or Escape to close the group.'
      );
      expect(nextNodes.find((n) => n.id === FINANCE)?.ariaLabel).toBe(
        'Service group: finance, 2 services'
      );
    });

    it('draws an open group as a box followed by its members, and leaves the others closed', () => {
      const { nodes: nextNodes } = groupServiceNodes(
        openNodes(),
        [],
        ILLUSTRATION_GROUPING,
        undefined,
        open(SHOP)
      );

      const boxIndex = nextNodes.findIndex((n) => n.id === SHOP);
      const box = nextNodes[boxIndex];
      expect(box).toMatchObject({
        type: 'serviceGroupBox',
        data: {
          label: 'shop',
          memberCount: 3,
          memberServiceIds: ['cart', 'checkout', 'frontend'],
          groupKind: 'attribute',
        },
      });
      expect(isServiceGroupBoxNodeData(box.data)).toBe(true);
      expect(isServiceGroupNodeData(box.data)).toBe(false);

      // the parent comes before its children, which keep being service nodes
      const members = nextNodes.filter((n) => n.parentId === SHOP);
      expect(members.map((n) => n.id).sort()).toEqual(['cart', 'checkout', 'frontend']);
      expect(members.every((n) => isServiceNodeData(n.data))).toBe(true);
      expect(members.every((n) => n.extent === 'parent')).toBe(true);
      expect(members.every((n) => nextNodes.indexOf(n) > boxIndex)).toBe(true);

      // only the handle of the box moves the group, the rest lets the pointer through to pan the
      // map, and the members can be dragged inside the box
      expect(box?.draggable).not.toBe(false);
      expect(box?.dragHandle).toBe(`.${GROUP_BOX_DRAG_HANDLE_CLASS_NAME}`);
      expect(box?.style).toEqual({ pointerEvents: 'none' });
      // selected, it would be moved by the arrow keys that move the focus between nodes
      expect(box?.selectable).toBe(false);
      expect(members.every((n) => n.draggable !== false)).toBe(true);

      // the other groups stay closed, so each service is on the map exactly once
      expect(
        nextNodes
          .filter((n) => isServiceGroupNodeData(n.data))
          .map((n) => n.id)
          .sort()
      ).toEqual([FINANCE, 'calls:search'].sort());
      expect(nextNodes.filter((n) => n.id === 'cart')).toHaveLength(1);
    });

    it('keeps the members of an open group on their own edges, and flags the calls between them', () => {
      const nodes = openNodes();
      const edges = [
        edge('frontend', 'cart'), // inside shop
        edge('cart', 'checkout'), // inside shop
        edge('checkout', 'billing'), // shop → finance
        edge('checkout', 'postgres'), // shop → dependency
        edge('frontend', 'auth'), // shop → ordinary service
      ];

      const { edges: nextEdges } = groupServiceNodes(
        nodes,
        edges,
        ILLUSTRATION_GROUPING,
        undefined,
        open(SHOP)
      );

      const byKey = new Map(nextEdges.map((e) => [`${e.source}>${e.target}`, e]));
      expect([...byKey.keys()].sort()).toEqual(
        [
          'frontend>cart',
          'cart>checkout',
          // the closed group is the far end, the open member keeps its own end
          `checkout>${FINANCE}`,
          'checkout>postgres',
          'frontend>auth',
        ].sort()
      );
      expect(byKey.get('frontend>cart')?.data?.isIntraGroup).toBe(true);
      expect(byKey.get('cart>checkout')?.data?.isIntraGroup).toBe(true);
      expect(byKey.get('checkout>postgres')?.data?.isIntraGroup).toBeUndefined();
      expect(byKey.get('frontend>auth')?.data?.isIntraGroup).toBeUndefined();
    });

    it('keeps calls between two open groups on their members, without flagging them', () => {
      const edges = [edge('checkout', 'billing'), edge('billing', 'ledger')];

      const { edges: nextEdges } = groupServiceNodes(
        openNodes(),
        edges,
        ILLUSTRATION_GROUPING,
        undefined,
        open(SHOP, FINANCE)
      );

      const byKey = new Map(nextEdges.map((e) => [`${e.source}>${e.target}`, e]));
      expect([...byKey.keys()].sort()).toEqual(['billing>ledger', 'checkout>billing']);
      expect(byKey.get('checkout>billing')?.data?.isIntraGroup).toBeUndefined();
      expect(byKey.get('billing>ledger')?.data?.isIntraGroup).toBe(true);
    });

    it('still merges the edges of the closed groups around an open one', () => {
      // checkout→billing and ledger→billing both end on the closed finance group's side
      const edges = [edge('checkout', 'billing'), edge('checkout', 'ledger')];

      const { edges: nextEdges } = groupServiceNodes(
        openNodes(),
        edges,
        ILLUSTRATION_GROUPING,
        undefined,
        open(SHOP)
      );

      expect(nextEdges.map((e) => `${e.source}>${e.target}`)).toEqual([`checkout>${FINANCE}`]);
    });

    it('ignores ids of groups that do not exist or are a single service', () => {
      const nodes = openNodes();
      const edges = [edge('frontend', 'cart'), edge('checkout', 'billing')];

      const closed = groupServiceNodes(nodes, edges, ILLUSTRATION_GROUPING);
      const withStale = groupServiceNodes(
        nodes,
        edges,
        ILLUSTRATION_GROUPING,
        undefined,
        // `shared` has one service, so it is not a group on the map
        open('shared', 'service.namespace:gone')
      );

      expect(withStale).toEqual(closed);
    });
  });
});
