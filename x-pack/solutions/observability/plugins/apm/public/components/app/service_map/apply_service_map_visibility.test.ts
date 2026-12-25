/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ALERT_STATUS_ACTIVE, ALERT_STATUS_RECOVERED } from '@kbn/rule-data-utils';
import { ML_ANOMALY_SEVERITY } from '@kbn/ml-anomaly-utils/anomaly_severity';
import type { ServiceMapNode, ServiceMapEdge } from '../../../../common/service_map';
import type { ConnectionFilter, ServiceMapViewFilters } from './apply_service_map_visibility';
import {
  applyServiceMapVisibility,
  DEFAULT_SERVICE_MAP_VIEW_FILTERS,
} from './apply_service_map_visibility';
import { mkEdge, mkIntraGroupEdge } from './test_helpers';

const mkService = (
  id: string,
  overrides: Partial<{
    alertsCount: number;
    alertsByStatus: Partial<Record<string, number>>;
    sloStatus: 'healthy' | 'noSLOs';
    anomalyScore: number;
  }> = {}
): ServiceMapNode => ({
  id,
  type: 'service',
  position: { x: 0, y: 0 },
  data: {
    id,
    label: id,
    isService: true,
    ...(overrides.alertsCount !== undefined ? { alertsCount: overrides.alertsCount } : {}),
    ...(overrides.alertsByStatus !== undefined ? { alertsByStatus: overrides.alertsByStatus } : {}),
    ...(overrides.sloStatus !== undefined ? { sloStatus: overrides.sloStatus } : {}),
    ...(overrides.anomalyScore !== undefined
      ? {
          serviceAnomalyStats: {
            anomalyScore: overrides.anomalyScore,
          },
        }
      : {}),
  },
});

describe('applyServiceMapVisibility', () => {
  it('hides services with no alerts in the selected alert statuses (OR across statuses)', () => {
    const nodes: ServiceMapNode[] = [
      mkService('a', { alertsCount: 2 }),
      mkService('b', { alertsCount: 0 }),
      mkService('c', {
        alertsByStatus: { [ALERT_STATUS_RECOVERED]: 1 },
        alertsCount: 0,
      }),
      {
        id: 'ext',
        type: 'dependency',
        position: { x: 0, y: 0 },
        data: { id: 'ext', label: 'redis', isService: false },
      },
    ];
    const edges: ServiceMapEdge[] = [
      mkEdge('e1', 'a', 'ext'),
      mkEdge('e2', 'ext', 'b'),
      mkEdge('e3', 'ext', 'c'),
    ];

    const { nodes: outNodesActive, edges: outEdgesActive } = applyServiceMapVisibility(
      nodes,
      edges,
      {
        ...DEFAULT_SERVICE_MAP_VIEW_FILTERS,
        alertStatusFilter: [ALERT_STATUS_ACTIVE],
      }
    );

    const byIdActive = Object.fromEntries(outNodesActive.map((n) => [n.id, n.hidden]));
    expect(byIdActive.a).toBe(false);
    expect(byIdActive.b).toBe(true);
    expect(byIdActive.c).toBe(true);
    expect(byIdActive.ext).toBe(false);

    const edgeHiddenActive = Object.fromEntries(outEdgesActive.map((e) => [e.id, e.hidden]));
    expect(edgeHiddenActive.e1).toBe(false);
    expect(edgeHiddenActive.e2).toBe(true);
    expect(edgeHiddenActive.e3).toBe(true);

    const { nodes: outNodesRecovered } = applyServiceMapVisibility(nodes, edges, {
      ...DEFAULT_SERVICE_MAP_VIEW_FILTERS,
      alertStatusFilter: [ALERT_STATUS_RECOVERED],
    });
    const byIdRecovered = Object.fromEntries(outNodesRecovered.map((n) => [n.id, n.hidden]));
    expect(byIdRecovered.c).toBe(false);
    expect(byIdRecovered.b).toBe(true);
  });

  it('shows all nodes when filters are default', () => {
    const nodes: ServiceMapNode[] = [mkService('a'), mkService('b')];
    const edges: ServiceMapEdge[] = [mkEdge('e1', 'a', 'b')];
    const { nodes: outNodes, edges: outEdges } = applyServiceMapVisibility(
      nodes,
      edges,
      DEFAULT_SERVICE_MAP_VIEW_FILTERS
    );
    expect(outNodes.every((n) => !n.hidden)).toBe(true);
    expect(outEdges.every((e) => !e.hidden)).toBe(true);
  });

  it('shows closed service groups with default filters even when only linked to a dependency', () => {
    const nodes: ServiceMapNode[] = [
      {
        id: 'namePrefix:opbeans',
        type: 'serviceGroup',
        position: { x: 0, y: 0 },
        data: {
          id: 'namePrefix:opbeans',
          label: 'opbeans',
          isService: false,
          isServiceGroup: true,
          groupKind: 'attribute',
          memberServiceIds: ['opbeans-go', 'opbeans-node'],
          memberCount: 2,
        },
      },
      {
        id: 'postgresql',
        type: 'dependency',
        position: { x: 0, y: 0 },
        data: { id: 'postgresql', label: 'postgresql', isService: false },
      },
    ];
    const edges: ServiceMapEdge[] = [mkEdge('e1', 'namePrefix:opbeans', 'postgresql')];
    const { nodes: outNodes } = applyServiceMapVisibility(
      nodes,
      edges,
      DEFAULT_SERVICE_MAP_VIEW_FILTERS
    );
    const byId = Object.fromEntries(outNodes.map((n) => [n.id, n.hidden]));
    expect(byId['namePrefix:opbeans']).toBe(false);
    expect(byId.postgresql).toBe(false);
  });

  describe('open groups', () => {
    const box: ServiceMapNode = {
      id: 'namePrefix:opbeans',
      type: 'serviceGroupBox',
      position: { x: 0, y: 0 },
      data: {
        id: 'namePrefix:opbeans',
        label: 'opbeans',
        isService: false,
        isServiceGroupBox: true,
        groupKind: 'attribute',
        memberServiceIds: ['opbeans-go', 'opbeans-node'],
        memberCount: 2,
      },
    };
    const member = (id: string, overrides: Parameters<typeof mkService>[1] = {}) => ({
      ...mkService(id, overrides),
      parentId: box.id,
    });

    it('shows the box and its members with default filters, with no edge on the box', () => {
      const nodes = [box, member('opbeans-go'), member('opbeans-node')];

      const { nodes: outNodes } = applyServiceMapVisibility(
        nodes,
        [mkEdge('e1', 'opbeans-go', 'opbeans-node')],
        DEFAULT_SERVICE_MAP_VIEW_FILTERS
      );

      expect(outNodes.map((n) => n.hidden)).toEqual([false, false, false]);
    });

    it('keeps the box while one member matches the filters, and hides the others', () => {
      const nodes = [
        box,
        member('opbeans-go', { alertsCount: 1 }),
        member('opbeans-node', { alertsCount: 0 }),
      ];

      const { nodes: outNodes } = applyServiceMapVisibility(nodes, [], {
        ...DEFAULT_SERVICE_MAP_VIEW_FILTERS,
        alertStatusFilter: [ALERT_STATUS_ACTIVE],
      });

      const byId = Object.fromEntries(outNodes.map((n) => [n.id, n.hidden]));
      expect(byId[box.id]).toBe(false);
      expect(byId['opbeans-go']).toBe(false);
      expect(byId['opbeans-node']).toBe(true);
    });

    describe('with connection filters', () => {
      const filterBy = (connectionFilter: ConnectionFilter[]) => ({
        ...DEFAULT_SERVICE_MAP_VIEW_FILTERS,
        connectionFilter,
      });
      const hiddenById = (outNodes: ServiceMapNode[]) =>
        Object.fromEntries(outNodes.map((n) => [n.id, n.hidden]));

      it('counts a call between two members as a connection', () => {
        const nodes = [box, member('opbeans-go'), member('opbeans-node')];
        const edges = [mkIntraGroupEdge('e1', 'opbeans-go', 'opbeans-node')];

        const connected = applyServiceMapVisibility(nodes, edges, filterBy(['connected']));
        const orphaned = applyServiceMapVisibility(nodes, edges, filterBy(['orphaned']));

        expect(connected.nodes.map((n) => n.hidden)).toEqual([false, false, false]);
        expect(orphaned.nodes.every((n) => n.hidden)).toBe(true);
      });

      it('tells each member by its own calls under the Orphaned filter', () => {
        const nodes = [box, member('opbeans-go'), member('opbeans-node'), mkService('frontend')];

        const { nodes: outNodes } = applyServiceMapVisibility(
          nodes,
          [mkEdge('e1', 'frontend', 'opbeans-go')],
          filterBy(['orphaned'])
        );

        expect(hiddenById(outNodes)).toEqual({
          [box.id]: false,
          'opbeans-go': true,
          'opbeans-node': false,
          frontend: true,
        });
      });

      it('tells each member by its own calls under the Connected filter', () => {
        const nodes = [box, member('opbeans-go'), member('opbeans-node'), mkService('frontend')];

        const { nodes: outNodes } = applyServiceMapVisibility(
          nodes,
          [mkEdge('e1', 'frontend', 'opbeans-go')],
          filterBy(['connected'])
        );

        expect(hiddenById(outNodes)).toEqual({
          [box.id]: false,
          'opbeans-go': false,
          'opbeans-node': true,
          frontend: false,
        });
      });

      it('says how many of its members match when the box hides some', () => {
        const nodes = [box, member('opbeans-go'), member('opbeans-node'), mkService('frontend')];

        const { nodes: outNodes } = applyServiceMapVisibility(
          nodes,
          [mkEdge('e1', 'frontend', 'opbeans-go')],
          filterBy(['orphaned'])
        );

        expect(outNodes.find((n) => n.id === box.id)?.data).toMatchObject({
          memberCount: 2,
          matchedMemberCount: 1,
        });
      });

      it('puts the count in the accessible name of the box', () => {
        const nodes = [box, member('opbeans-go'), member('opbeans-node'), mkService('frontend')];

        const { nodes: outNodes } = applyServiceMapVisibility(
          nodes,
          [mkEdge('e1', 'frontend', 'opbeans-go')],
          filterBy(['orphaned'])
        );

        expect(outNodes.find((n) => n.id === box.id)?.ariaLabel).toContain('1 of 2 services');
      });

      it('does not say it when every member matches', () => {
        const nodes = [box, member('opbeans-go'), member('opbeans-node')];

        const { nodes: outNodes } = applyServiceMapVisibility(nodes, [], filterBy(['orphaned']));

        expect(outNodes.find((n) => n.id === box.id)?.data.matchedMemberCount).toBeUndefined();
      });
    });

    it('hides the box when none of its members match the filters', () => {
      const nodes = [
        box,
        member('opbeans-go', { alertsCount: 0 }),
        member('opbeans-node', { alertsCount: 0 }),
      ];

      const { nodes: outNodes } = applyServiceMapVisibility(nodes, [], {
        ...DEFAULT_SERVICE_MAP_VIEW_FILTERS,
        alertStatusFilter: [ALERT_STATUS_ACTIVE],
      });

      expect(outNodes.every((n) => n.hidden)).toBe(true);
    });
  });

  describe('closed groups', () => {
    const mkClosedGroup = (
      id: string,
      members: Array<{ isConnected: boolean }>,
      {
        withMemberFilterData = true,
        matchedMemberCount,
        alertsCount,
      }: { withMemberFilterData?: boolean; matchedMemberCount?: number; alertsCount?: number } = {}
    ): ServiceMapNode => ({
      id,
      type: 'serviceGroup',
      position: { x: 0, y: 0 },
      data: {
        id,
        label: id,
        isService: false,
        isServiceGroup: true,
        groupKind: 'notConnected',
        memberServiceIds: members.map((_, index) => `${id}-${index}`),
        memberCount: members.length,
        ...(withMemberFilterData ? { memberFilterData: members } : {}),
        ...(matchedMemberCount !== undefined ? { matchedMemberCount } : {}),
        ...(alertsCount !== undefined ? { alertsCount } : {}),
      },
    });
    const filterBy = (filters: Partial<ServiceMapViewFilters>) => ({
      ...DEFAULT_SERVICE_MAP_VIEW_FILTERS,
      ...filters,
    });
    const find = (outNodes: ServiceMapNode[], id: string) => outNodes.find((n) => n.id === id);

    const mixed = mkClosedGroup('mixed', [
      { isConnected: true },
      { isConnected: false },
      { isConnected: false },
    ]);

    it('matches the Orphaned filter when any member has no calls, and says how many', () => {
      const { nodes: outNodes } = applyServiceMapVisibility(
        [mixed],
        [],
        filterBy({
          connectionFilter: ['orphaned'],
        })
      );

      expect(find(outNodes, 'mixed')?.hidden).toBe(false);
      expect(find(outNodes, 'mixed')?.data).toMatchObject({ matchedMemberCount: 2 });
    });

    it('matches the Connected filter when any member has calls, and says how many', () => {
      const { nodes: outNodes } = applyServiceMapVisibility(
        [mixed],
        [],
        filterBy({
          connectionFilter: ['connected'],
        })
      );

      expect(find(outNodes, 'mixed')?.hidden).toBe(false);
      expect(find(outNodes, 'mixed')?.data).toMatchObject({ matchedMemberCount: 1 });
    });

    it('hides a group where no member matches', () => {
      const connected = mkClosedGroup('connected', [{ isConnected: true }, { isConnected: true }]);

      const { nodes: outNodes } = applyServiceMapVisibility(
        [connected],
        [],
        filterBy({
          connectionFilter: ['orphaned'],
        })
      );

      expect(find(outNodes, 'connected')?.hidden).toBe(true);
    });

    it('does not say how many match when all of them do', () => {
      const { nodes: outNodes } = applyServiceMapVisibility(
        [mixed],
        [],
        DEFAULT_SERVICE_MAP_VIEW_FILTERS
      );

      expect(find(outNodes, 'mixed')?.hidden).toBe(false);
      expect(find(outNodes, 'mixed')?.data.matchedMemberCount).toBeUndefined();
    });

    it('reads the alert filter from the roll-up of the group, as for a service', () => {
      const members = [{ isConnected: true }, { isConnected: false }];
      const withAlerts = mkClosedGroup('withAlerts', members, { alertsCount: 2 });
      const withoutAlerts = mkClosedGroup('withoutAlerts', members, { alertsCount: 0 });

      const { nodes: outNodes } = applyServiceMapVisibility(
        [withAlerts, withoutAlerts],
        [],
        filterBy({
          connectionFilter: ['orphaned'],
          alertStatusFilter: [ALERT_STATUS_ACTIVE],
        })
      );

      expect(find(outNodes, 'withAlerts')?.hidden).toBe(false);
      expect(find(outNodes, 'withoutAlerts')?.hidden).toBe(true);
    });

    it('reads a group without its members as one service, from its edges', () => {
      const group = mkClosedGroup('whole', [{ isConnected: false }, { isConnected: false }], {
        withMemberFilterData: false,
      });

      const orphaned = applyServiceMapVisibility(
        [group],
        [],
        filterBy({
          connectionFilter: ['orphaned'],
        })
      );
      const connected = applyServiceMapVisibility(
        [group],
        [],
        filterBy({
          connectionFilter: ['connected'],
        })
      );

      expect(find(orphaned.nodes, 'whole')?.hidden).toBe(false);
      expect(find(orphaned.nodes, 'whole')?.data.matchedMemberCount).toBeUndefined();
      expect(find(connected.nodes, 'whole')?.hidden).toBe(true);
    });

    it('clears a count left by a previous pass', () => {
      const withCount = mkClosedGroup(
        'mixed',
        [{ isConnected: true }, { isConnected: false }, { isConnected: false }],
        { matchedMemberCount: 1 }
      );

      const { nodes: outNodes } = applyServiceMapVisibility(
        [withCount],
        [],
        DEFAULT_SERVICE_MAP_VIEW_FILTERS
      );

      expect(find(outNodes, 'mixed')?.data.matchedMemberCount).toBeUndefined();
    });

    it('keeps the accessible name of the node in step with the count', () => {
      const filtered = applyServiceMapVisibility(
        [mixed],
        [],
        filterBy({ connectionFilter: ['orphaned'] })
      );
      const unfiltered = applyServiceMapVisibility(
        filtered.nodes,
        [],
        DEFAULT_SERVICE_MAP_VIEW_FILTERS
      );

      expect(find(filtered.nodes, 'mixed')?.ariaLabel).toBe(
        'Service group: mixed, 2 of 3 services'
      );
      expect(find(unfiltered.nodes, 'mixed')?.ariaLabel).toBe('Service group: mixed, 3 services');
    });
  });

  it('treats sloStatus noSLOs like noData for SLO filter', () => {
    const nodes: ServiceMapNode[] = [
      mkService('a', { sloStatus: 'noSLOs' }),
      mkService('b', { sloStatus: 'healthy' }),
    ];
    const edges: ServiceMapEdge[] = [mkEdge('e1', 'a', 'b')];
    const { nodes: onlyNoData } = applyServiceMapVisibility(nodes, edges, {
      ...DEFAULT_SERVICE_MAP_VIEW_FILTERS,
      sloStatusFilter: ['noData'],
    });
    const byId = Object.fromEntries(onlyNoData.map((n) => [n.id, n.hidden]));
    expect(byId.a).toBe(false);
    expect(byId.b).toBe(true);

    const { nodes: onlyHealthy } = applyServiceMapVisibility(nodes, edges, {
      ...DEFAULT_SERVICE_MAP_VIEW_FILTERS,
      sloStatusFilter: ['healthy'],
    });
    const byIdH = Object.fromEntries(onlyHealthy.map((n) => [n.id, n.hidden]));
    expect(byIdH.a).toBe(true);
    expect(byIdH.b).toBe(false);
  });

  it('filters services by ML anomaly severity band (OR across selected severities)', () => {
    const nodes: ServiceMapNode[] = [
      mkService('crit', { anomalyScore: 90 }),
      mkService('major', { anomalyScore: 55 }),
      mkService('noMl', {}),
    ];
    const edges: ServiceMapEdge[] = [];

    const { nodes: onlyCritical } = applyServiceMapVisibility(nodes, edges, {
      ...DEFAULT_SERVICE_MAP_VIEW_FILTERS,
      anomalySeverityFilter: [ML_ANOMALY_SEVERITY.CRITICAL],
    });
    const hiddenCrit = Object.fromEntries(onlyCritical.map((n) => [n.id, n.hidden]));
    expect(hiddenCrit.crit).toBe(false);
    expect(hiddenCrit.major).toBe(true);
    expect(hiddenCrit.noMl).toBe(true);

    const { nodes: criticalOrMajor } = applyServiceMapVisibility(nodes, edges, {
      ...DEFAULT_SERVICE_MAP_VIEW_FILTERS,
      anomalySeverityFilter: [ML_ANOMALY_SEVERITY.CRITICAL, ML_ANOMALY_SEVERITY.MAJOR],
    });
    const hiddenBoth = Object.fromEntries(criticalOrMajor.map((n) => [n.id, n.hidden]));
    expect(hiddenBoth.crit).toBe(false);
    expect(hiddenBoth.major).toBe(false);
    expect(hiddenBoth.noMl).toBe(true);
  });

  it('pulls a multi-hop dependency chain into view in one pass', () => {
    const nodes: ServiceMapNode[] = [
      mkService('svc', { alertsCount: 1 }),
      {
        id: 'd1',
        type: 'dependency',
        position: { x: 0, y: 0 },
        data: { id: 'd1', label: 'd1', isService: false },
      },
      {
        id: 'd2',
        type: 'dependency',
        position: { x: 0, y: 0 },
        data: { id: 'd2', label: 'd2', isService: false },
      },
    ];
    const edges: ServiceMapEdge[] = [mkEdge('e1', 'svc', 'd1'), mkEdge('e2', 'd1', 'd2')];
    const { nodes: out } = applyServiceMapVisibility(
      nodes,
      edges,
      DEFAULT_SERVICE_MAP_VIEW_FILTERS
    );
    const hidden = Object.fromEntries(out.map((n) => [n.id, n.hidden]));
    expect(hidden.svc).toBe(false);
    expect(hidden.d1).toBe(false);
    expect(hidden.d2).toBe(false);
  });

  describe('connectionFilter', () => {
    const nodes: ServiceMapNode[] = [
      mkService('connected1'),
      mkService('connected2'),
      mkService('orphan'),
    ];
    const edges: ServiceMapEdge[] = [mkEdge('e1', 'connected1', 'connected2')];

    it('orphaned filter hides connected services and shows orphans', () => {
      const { nodes: out } = applyServiceMapVisibility(nodes, edges, {
        ...DEFAULT_SERVICE_MAP_VIEW_FILTERS,
        connectionFilter: ['orphaned'],
      });
      const hidden = Object.fromEntries(out.map((n) => [n.id, n.hidden]));
      expect(hidden.connected1).toBe(true);
      expect(hidden.connected2).toBe(true);
      expect(hidden.orphan).toBe(false);
    });

    it('connected filter hides orphans and shows connected services', () => {
      const { nodes: out } = applyServiceMapVisibility(nodes, edges, {
        ...DEFAULT_SERVICE_MAP_VIEW_FILTERS,
        connectionFilter: ['connected'],
      });
      const hidden = Object.fromEntries(out.map((n) => [n.id, n.hidden]));
      expect(hidden.connected1).toBe(false);
      expect(hidden.connected2).toBe(false);
      expect(hidden.orphan).toBe(true);
    });

    it('empty array (default) shows all services', () => {
      const { nodes: out } = applyServiceMapVisibility(nodes, edges, {
        ...DEFAULT_SERVICE_MAP_VIEW_FILTERS,
        connectionFilter: [],
      });
      expect(out.every((n) => !n.hidden)).toBe(true);
    });

    it('works in combination with other filters (AND semantics)', () => {
      const nodesWithAlerts: ServiceMapNode[] = [
        mkService('connectedWithAlert', { alertsCount: 1 }),
        mkService('connectedNoAlert'),
        mkService('orphanWithAlert', { alertsCount: 1 }),
        mkService('orphanNoAlert'),
      ];
      const edgesForCombo: ServiceMapEdge[] = [
        mkEdge('e1', 'connectedWithAlert', 'connectedNoAlert'),
      ];

      const { nodes: out } = applyServiceMapVisibility(nodesWithAlerts, edgesForCombo, {
        ...DEFAULT_SERVICE_MAP_VIEW_FILTERS,
        connectionFilter: ['connected'],
        alertStatusFilter: ['active'],
      });
      const hidden = Object.fromEntries(out.map((n) => [n.id, n.hidden]));
      expect(hidden.connectedWithAlert).toBe(false);
      expect(hidden.connectedNoAlert).toBe(true);
      expect(hidden.orphanWithAlert).toBe(true);
      expect(hidden.orphanNoAlert).toBe(true);
    });

    it('selecting both orphaned and connected shows all services (OR semantics)', () => {
      const { nodes: out } = applyServiceMapVisibility(nodes, edges, {
        ...DEFAULT_SERVICE_MAP_VIEW_FILTERS,
        connectionFilter: ['orphaned', 'connected'],
      });
      expect(out.every((n) => !n.hidden)).toBe(true);
    });

    it('counts a connection to a dependency as connected', () => {
      const nodesWithDep: ServiceMapNode[] = [
        mkService('svc'),
        {
          id: 'dep',
          type: 'dependency',
          position: { x: 0, y: 0 },
          data: { id: 'dep', label: 'redis', isService: false },
        },
        mkService('orphan'),
      ];
      const edgesWithDep: ServiceMapEdge[] = [mkEdge('e1', 'svc', 'dep')];

      const { nodes: out } = applyServiceMapVisibility(nodesWithDep, edgesWithDep, {
        ...DEFAULT_SERVICE_MAP_VIEW_FILTERS,
        connectionFilter: ['orphaned'],
      });
      const hidden = Object.fromEntries(out.map((n) => [n.id, n.hidden]));
      expect(hidden.svc).toBe(true);
      expect(hidden.orphan).toBe(false);
    });
  });
});
