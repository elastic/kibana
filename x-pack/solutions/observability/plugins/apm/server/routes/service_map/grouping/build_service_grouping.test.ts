/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ServiceGroupingSource, ServiceMapGrouping } from '@kbn/apm-types';
import type { ServiceCallGraph } from '../get_service_call_graph';
import type { ServiceGroupingAttributes } from '../get_service_grouping_attributes';
import { buildServiceGrouping } from './build_service_grouping';
import { chooseAutomaticGroupingStrategy } from './choose_automatic_grouping_strategy';
import { SERVICE_GROUPING_MIN_SERVICES } from './constants';
import { scoreGroupingStrategy } from './score_grouping_strategy';
import type { SyntheticEstate } from './test_helpers';
import { shuffled, syntheticEstate } from './test_helpers';
import { compareNames } from './utils';

/** The estate's calls as the call graph query returns them, destinations named after services. */
function callGraphOf(estate: SyntheticEstate): ServiceCallGraph {
  return Object.fromEntries(
    Object.entries(estate.callGraph).map(([caller, callees]) => [
      caller,
      callees.map(({ service, calls }) => ({ destination: service, calls })),
    ])
  );
}

/** The group of `service` in the strategy grouping by `source`. */
function groupOf(
  grouping: Omit<ServiceMapGrouping, 'services'>,
  services: readonly string[],
  source: string,
  service: string
) {
  const strategy = grouping.strategies.find((candidate) => candidate.source === source);
  return strategy?.groups[strategy.assignment[services.indexOf(service)]];
}

const names = (count: number) =>
  Array.from({ length: count }, (_, index) => `svc-${String(index).padStart(3, '0')}`);

describe('buildServiceGrouping', () => {
  it('it still offers grouping by calls when there are no calls', () => {
    const grouping = buildServiceGrouping({
      callGraph: {},
      spans: [],
      services: names(SERVICE_GROUPING_MIN_SERVICES),
    });

    expect(grouping.strategies.map(({ source }) => source)).toContain('calls');
  });

  it("scores every strategy on the calls between the map's services, and shows the one chosen", () => {
    const estate = syntheticEstate({ teams: 30, servicesPerTeam: 20, seed: 5 });
    const services = [...estate.services].sort(compareNames);

    const grouping = buildServiceGrouping({
      callGraph: callGraphOf(estate),
      spans: [],
      services,
      attributes: Object.fromEntries(
        services.map((service) => [service, { serviceNamespace: estate.teamOf.get(service) }])
      ),
    });

    for (const { source, groups, assignment, ...scored } of grouping.strategies) {
      expect(scored).toEqual(
        scoreGroupingStrategy({
          partition: { source, groups, assignment },
          services,
          edges: estate.edges,
        })
      );
    }
    expect(grouping.automatic).toBe(
      chooseAutomaticGroupingStrategy({ strategies: grouping.strategies })
    );
  });

  it('gives the same grouping whatever order the calls arrive in', () => {
    const estate = syntheticEstate({ teams: 30, servicesPerTeam: 20, sharedServices: 2, seed: 5 });
    const services = [...estate.services].sort(compareNames);
    const attributes: ServiceGroupingAttributes = Object.fromEntries(
      services.map((service) => [service, { serviceNamespace: estate.teamOf.get(service) }])
    );
    const callGraph = callGraphOf(estate);
    const shuffledCallGraph: ServiceCallGraph = Object.fromEntries(
      shuffled(Object.entries(callGraph), 1).map(([caller, callees], index) => [
        caller,
        shuffled(callees, index + 2),
      ])
    );

    expect(
      buildServiceGrouping({ callGraph: shuffledCallGraph, spans: [], services, attributes })
    ).toEqual(buildServiceGrouping({ callGraph, spans: [], services, attributes }));
  });

  it('gives every strategy every service', () => {
    const setApart = ['idle-0', 'idle-1', 'shared-0', 'shared-1'];
    const estate = syntheticEstate({
      teams: 30,
      servicesPerTeam: 20,
      sharedServices: 2,
      seed: 5,
      extraServices: ['idle-0', 'idle-1'],
    });
    const services = [...estate.services].sort(compareNames);
    const platform = {
      savedGroups: [{ id: 'platform', name: 'Platform' }],
      serviceNamespace: 'platform',
      kubernetesNamespace: 'platform',
    };
    const grouping = buildServiceGrouping({
      callGraph: callGraphOf(estate),
      spans: [],
      services,
      attributes: Object.fromEntries(
        services.map((service) => [
          service,
          setApart.includes(service) ? platform : { serviceNamespace: estate.teamOf.get(service) },
        ])
      ),
    });
    const groupIdsIn = (source: ServiceGroupingSource) =>
      setApart.map((service) => groupOf(grouping, services, source, service)?.id);

    expect(groupIdsIn('calls')).toEqual(['notConnected', 'notConnected', 'shared', 'shared']);
    expect(groupIdsIn('savedGroups')).toEqual(
      Array.from({ length: 4 }, () => 'savedGroups:platform')
    );
    expect(groupIdsIn('service.namespace')).toEqual(
      Array.from({ length: 4 }, () => 'service.namespace:platform')
    );
    expect(groupIdsIn('kubernetes.namespace')).toEqual(
      Array.from({ length: 4 }, () => 'kubernetes.namespace:platform')
    );
    expect(groupIdsIn('namePrefix')).toEqual([
      'namePrefix:idle-',
      'namePrefix:idle-',
      'namePrefix:shared-',
      'namePrefix:shared-',
    ]);
  });

  describe('by saved service groups', () => {
    const estate = syntheticEstate({ teams: 30, servicesPerTeam: 20, sharedServices: 2, seed: 5 });
    const services = [...estate.services].sort(compareNames);

    it('leaves the strategy out when no service matches a saved group', () => {
      const withoutMatches = buildServiceGrouping({
        callGraph: callGraphOf(estate),
        spans: [],
        services,
        attributes: Object.fromEntries(services.map((service) => [service, { savedGroups: [] }])),
      });

      expect(withoutMatches.strategies.map(({ source }) => source)).not.toContain('savedGroups');
    });
  });

  describe('by namespace attributes', () => {
    describe('by kubernetes.namespace', () => {
      const estate = syntheticEstate({
        teams: 30,
        servicesPerTeam: 20,
        sharedServices: 2,
        seed: 5,
      });
      const services = [...estate.services].sort(compareNames);

      it('leaves out only the strategy whose attribute no service sets', () => {
        const onlyKubernetes = buildServiceGrouping({
          callGraph: callGraphOf(estate),
          spans: [],
          services,
          attributes: Object.fromEntries(
            services.map((service) => [
              service,
              { kubernetesNamespace: estate.teamOf.get(service) },
            ])
          ),
        });

        const sources = onlyKubernetes.strategies.map(({ source }) => source);
        expect(sources).toContain('kubernetes.namespace');
        expect(sources).not.toContain('service.namespace');
      });
    });

    describe('by service.namespace', () => {
      const estate = syntheticEstate({ teams: 30, servicesPerTeam: 20, seed: 5 });
      const services = [...estate.services].sort(compareNames);

      it('leaves the strategy out when no service sets a namespace', () => {
        const withoutNamespaces = buildServiceGrouping({
          callGraph: callGraphOf(estate),
          spans: [],
          services,
          attributes: Object.fromEntries(
            services.map((service) => [service, { serviceNamespace: '' }])
          ),
        });

        expect(withoutNamespaces.strategies.map(({ source }) => source)).not.toContain(
          'service.namespace'
        );
      });
    });
  });

  it('groups each attribute strategy by its own attribute, with no fallback to another', () => {
    const services = ['both', 'kubernetes-only', 'service-only'];
    const grouping = buildServiceGrouping({
      callGraph: {},
      spans: [],
      services,
      attributes: {
        both: { serviceNamespace: 'from-service', kubernetesNamespace: 'from-kubernetes' },
        'kubernetes-only': { kubernetesNamespace: 'from-kubernetes' },
        'service-only': { serviceNamespace: 'from-service' },
      },
    });
    const valuesIn = (source: ServiceGroupingSource) =>
      services.map((service) => {
        const group = groupOf(grouping, services, source, service);
        return group?.kind === 'attribute' ? group.value : group?.kind;
      });

    expect(valuesIn('service.namespace')).toEqual(['from-service', 'noValue', 'from-service']);
    expect(valuesIn('kubernetes.namespace')).toEqual([
      'from-kubernetes',
      'from-kubernetes',
      'noValue',
    ]);
  });

  describe('by name prefix', () => {
    /** The sources of the strategies built for these services, with no calls or attributes. */
    const sourcesFor = (serviceNames: readonly string[]) =>
      buildServiceGrouping({
        callGraph: {},
        spans: [],
        services: [...serviceNames].sort(compareNames),
      }).strategies.map(({ source }) => source);
    const numbered = (prefix: string, count: number) =>
      Array.from({ length: count }, (_, index) => `${prefix}${index}`);

    it('lists the strategy when it finds two groups', () => {
      const half = SERVICE_GROUPING_MIN_SERVICES / 2;

      expect(sourcesFor([...numbered('alpha-', half), ...numbered('bravo-', half)])).toContain(
        'namePrefix'
      );
    });

    it('leaves the strategy out when a single group holds every service', () => {
      expect(sourcesFor(numbered('svc-', SERVICE_GROUPING_MIN_SERVICES))).not.toContain(
        'namePrefix'
      );
    });

    it('leaves the strategy out when it finds a single group and services with no prefix', () => {
      const half = SERVICE_GROUPING_MIN_SERVICES / 2;

      expect(sourcesFor([...numbered('svc-', half), ...numbered('unrelated', half)])).not.toContain(
        'namePrefix'
      );
    });

    it('leaves the strategy out when no service has a prefix', () => {
      expect(sourcesFor(numbered('unrelated', SERVICE_GROUPING_MIN_SERVICES))).not.toContain(
        'namePrefix'
      );
    });
  });
});
