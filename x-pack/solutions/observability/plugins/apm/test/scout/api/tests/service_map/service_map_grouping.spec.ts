/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import { tags } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import type { ServiceGroupingSource, ServiceMapGrouping, ServiceMapResponse } from '@kbn/apm-types';
import { ApmDocumentType, RollupInterval } from '@kbn/apm-types';
import { enableServiceMapGrouping, removeServiceMapGroupingOverride } from '../../../shared';
import {
  apiTest,
  COMMON_HEADERS,
  createServiceGroup,
  getServiceMap,
  getServiceMapGroupingNamespace,
  SERVICE_GROUPING_MIN_SERVICES,
  toSourceQuery,
  SERVICE_MAP_GROUPING_ELSEWHERE,
  SERVICE_MAP_GROUPING_ELSEWHERE_KUBERNETES_NAMESPACE,
  SERVICE_MAP_GROUPING_ELSEWHERE_NAMESPACE,
  SERVICE_MAP_GROUPING_END_DATE,
  SERVICE_MAP_GROUPING_ENVIRONMENT,
  SERVICE_MAP_GROUPING_ENVIRONMENTS,
  SERVICE_MAP_GROUPING_GATEWAY,
  SERVICE_MAP_GROUPING_GATEWAY_KUBERNETES_NAMESPACE,
  SERVICE_MAP_GROUPING_IDLE,
  SERVICE_MAP_GROUPING_ISOLATED,
  SERVICE_MAP_GROUPING_NOT_CONNECTED,
  SERVICE_MAP_GROUPING_OTHER_ENVIRONMENT,
  SERVICE_MAP_GROUPING_PLATFORM,
  SERVICE_MAP_GROUPING_PLATFORM_NAMESPACE,
  SERVICE_MAP_GROUPING_SERVICES,
  SERVICE_MAP_GROUPING_SHARED,
  SERVICE_MAP_GROUPING_START_DATE,
  SERVICE_MAP_GROUPING_TEAM_KUBERNETES_NAMESPACES,
  SERVICE_MAP_GROUPING_TEAM_NAMESPACES,
  SERVICE_MAP_GROUPING_TEAMS,
  SERVICE_MAP_GROUPING_WITHOUT_KUBERNETES_NAMESPACE,
  SERVICE_MAP_GROUPING_WITHOUT_NAMESPACE,
} from '../../fixtures';

const GROUPING_QUERY = {
  start: SERVICE_MAP_GROUPING_START_DATE,
  end: SERVICE_MAP_GROUPING_END_DATE,
  environment: SERVICE_MAP_GROUPING_ENVIRONMENT,
  ...toSourceQuery({
    documentType: ApmDocumentType.ServiceTransactionMetric,
    rollupInterval: RollupInterval.OneMinute,
    useDurationSummary: true,
  }),
};

const getStrategy = ({ strategies }: ServiceMapGrouping, source: ServiceGroupingSource) => {
  const strategy = strategies.find((candidate) => candidate.source === source);
  if (!strategy) {
    throw new Error(`The service grouping has no ${source} strategy`);
  }
  return strategy;
};

/** Each group's id in the strategy grouping by `source`, with its services sorted. */
const getMembersByGroupId = (
  serviceGrouping: ServiceMapGrouping,
  source: ServiceGroupingSource = 'calls'
) => {
  const { groups, assignment } = getStrategy(serviceGrouping, source);
  const members: Record<string, string[]> = {};
  serviceGrouping.services.forEach((service, index) => {
    const { id } = groups[assignment[index]];
    members[id] = [...(members[id] ?? []), service].sort();
  });
  return members;
};

const sorted = (services: readonly string[]) => [...services].sort();

/** The measures every strategy's score is worked out from, sorted. */
const SCORING_METRICS = [
  'balance',
  'coverage',
  'groupCount',
  'largestGroupShare',
  'locality',
  'modularity',
  'singletonShare',
];

const getServiceGrouping = ({ serviceGrouping }: ServiceMapResponse): ServiceMapGrouping => {
  if (!serviceGrouping) {
    throw new Error('The service map response has no serviceGrouping');
  }
  return serviceGrouping;
};

const SPACE_ID = `apm-service-map-grouping-${randomUUID()}`;

const [TEAM_ZERO, TEAM_ONE] = SERVICE_MAP_GROUPING_TEAMS;
const TEAM_ZERO_CORE = TEAM_ZERO.slice(0, 3);
const anyServiceOf = (services: readonly string[]) =>
  services.map((service) => `service.name : ${service}`).join(' or ');
const SAVED_GROUPS = {
  teamsZeroAndOne: {
    groupName: 'Service map grouping: all of teams 0 and 1',
    kuery: 'service.name : grouping-t0-* or service.name : grouping-t1-*',
  },
  // inside the group of teams 0 and 1, so its services go to it, the smallest. Its name sorts
  // after that group's, so only the size picks it
  teamZeroCore: {
    groupName: 'Service map grouping: team 0 core',
    kuery: anyServiceOf(TEAM_ZERO_CORE),
  },
  platform: {
    groupName: 'Service map grouping: platform',
    kuery: anyServiceOf(SERVICE_MAP_GROUPING_PLATFORM),
  },
  gateway: {
    groupName: 'Service map grouping: gateway',
    kuery: anyServiceOf([SERVICE_MAP_GROUPING_GATEWAY]),
  },
  elsewhere: {
    groupName: 'Service map grouping: elsewhere',
    kuery: anyServiceOf([SERVICE_MAP_GROUPING_ELSEWHERE]),
  },
};

apiTest.describe(
  'Service map grouping',
  // Local servers only: the flag can only be overridden there (see `enableServiceMapGrouping`)
  { tag: [...tags.local.stateful.classic, ...tags.local.serverless.observability.complete] },
  () => {
    let headers: Record<string, string>;
    let savedGroupIds: Record<string, string>;

    apiTest.beforeAll(async ({ apiServices, kbnClient, samlAuth }) => {
      await enableServiceMapGrouping(apiServices);
      await apiServices.spaces.create({ id: SPACE_ID });
      const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');
      headers = { ...COMMON_HEADERS, ...cookieHeader };
      savedGroupIds = Object.fromEntries(
        await Promise.all(
          Object.entries(SAVED_GROUPS).map(async ([key, group]) => [
            key,
            await createServiceGroup(kbnClient, { spaceId: SPACE_ID, ...group }),
          ])
        )
      );
    });

    apiTest.afterAll(async ({ apiServices }) => {
      try {
        // deleting the space deletes the saved groups in it too
        await apiServices.spaces.delete(SPACE_ID);
      } finally {
        // even if the space wasn't created, so the flag doesn't stay on for later suites
        await removeServiceMapGroupingOverride(apiServices);
      }
    });

    apiTest('scores every strategy and shows one of them automatically', async ({ apiClient }) => {
      const response = await getServiceMap(apiClient, {
        spaceId: SPACE_ID,
        headers,
        query: GROUPING_QUERY,
      });

      expect(response).toHaveStatusCode(200);
      const serviceGrouping = getServiceGrouping(response.body);
      expect(serviceGrouping.services).toStrictEqual(sorted(SERVICE_MAP_GROUPING_SERVICES));
      expect(serviceGrouping.strategies.map(({ source }) => source)).toContain(
        serviceGrouping.automatic
      );
      for (const { assignment, passes, score, metrics } of serviceGrouping.strategies) {
        expect(assignment).toHaveLength(SERVICE_MAP_GROUPING_SERVICES.length);
        expect(typeof passes).toBe('boolean');
        expect(Number.isFinite(score)).toBe(true);
        expect(Object.keys(metrics).sort()).toStrictEqual(SCORING_METRICS);
        expect(Object.values(metrics).every(Number.isFinite)).toBe(true);
      }
    });

    apiTest('finds each team, named after one of its services', async ({ apiClient }) => {
      const response = await getServiceMap(apiClient, {
        spaceId: SPACE_ID,
        headers,
        query: GROUPING_QUERY,
      });

      expect(response).toHaveStatusCode(200);
      const serviceGrouping = getServiceGrouping(response.body);
      const membersByGroupId = getMembersByGroupId(serviceGrouping);
      const callsGroups = getStrategy(serviceGrouping, 'calls').groups.flatMap((group) =>
        group.kind === 'calls' ? [group] : []
      );

      expect(
        callsGroups.map(({ id }) => membersByGroupId[id]).sort((a, b) => a[0].localeCompare(b[0]))
      ).toStrictEqual(SERVICE_MAP_GROUPING_TEAMS.map(sorted));
      for (const { id, busiestService } of callsGroups) {
        // members are sorted, so the first is the one the id is built from
        expect(id).toBe(`calls:${membersByGroupId[id][0]}`);
        expect(membersByGroupId[id]).toContain(busiestService);
      }
    });

    apiTest(
      'puts the services every team calls in the shared group, and those cut off from the rest in the not connected group',
      async ({ apiClient }) => {
        const response = await getServiceMap(apiClient, {
          spaceId: SPACE_ID,
          headers,
          query: GROUPING_QUERY,
        });

        expect(response).toHaveStatusCode(200);
        const membersByGroupId = getMembersByGroupId(getServiceGrouping(response.body));

        expect(membersByGroupId.shared).toStrictEqual(sorted(SERVICE_MAP_GROUPING_SHARED));
        expect(membersByGroupId.notConnected).toStrictEqual(
          sorted(SERVICE_MAP_GROUPING_NOT_CONNECTED)
        );
      }
    );

    // Each environment has its own namespaces, so a missing environment filter shows up in either
    for (const environment of SERVICE_MAP_GROUPING_ENVIRONMENTS) {
      const namespaceIn = (namespace: string) =>
        getServiceMapGroupingNamespace(namespace, environment);
      // the first environment's map draws the service that runs elsewhere because a service there
      // calls it, but it has no transactions there, so no namespace either
      const elsewhereHasNoNamespace = environment === SERVICE_MAP_GROUPING_ENVIRONMENT;

      apiTest(
        `groups every service by its service.namespace in ${environment}, and those with none in a single group`,
        async ({ apiClient }) => {
          const response = await getServiceMap(apiClient, {
            spaceId: SPACE_ID,
            headers,
            query: { ...GROUPING_QUERY, environment },
          });

          expect(response).toHaveStatusCode(200);
          const membersByGroupId = getMembersByGroupId(
            getServiceGrouping(response.body),
            'service.namespace'
          );

          // the team service with mostly blank namespaces still sits with its team
          expect(membersByGroupId).toStrictEqual({
            ...Object.fromEntries(
              SERVICE_MAP_GROUPING_TEAMS.map((members, team) => [
                `service.namespace:${namespaceIn(SERVICE_MAP_GROUPING_TEAM_NAMESPACES[team])}`,
                sorted(members),
              ])
            ),
            // shared by calls, the platform services still sit with their namespace
            [`service.namespace:${namespaceIn(SERVICE_MAP_GROUPING_PLATFORM_NAMESPACE)}`]: sorted(
              SERVICE_MAP_GROUPING_PLATFORM
            ),
            ...(elsewhereHasNoNamespace
              ? {}
              : {
                  [`service.namespace:${namespaceIn(SERVICE_MAP_GROUPING_ELSEWHERE_NAMESPACE)}`]: [
                    SERVICE_MAP_GROUPING_ELSEWHERE,
                  ],
                }),
            noValue: sorted([
              ...SERVICE_MAP_GROUPING_WITHOUT_NAMESPACE,
              ...(elsewhereHasNoNamespace ? [SERVICE_MAP_GROUPING_ELSEWHERE] : []),
            ]),
          });
        }
      );

      apiTest(
        `groups every service by its kubernetes.namespace in ${environment}, and those with none in a single group`,
        async ({ apiClient }) => {
          const response = await getServiceMap(apiClient, {
            spaceId: SPACE_ID,
            headers,
            query: { ...GROUPING_QUERY, environment },
          });

          expect(response).toHaveStatusCode(200);
          const membersByGroupId = getMembersByGroupId(
            getServiceGrouping(response.body),
            'kubernetes.namespace'
          );

          // each Kubernetes namespace holds two teams
          const teamsByNamespace: Record<string, string[]> = {};
          SERVICE_MAP_GROUPING_TEAMS.forEach((members, team) => {
            const id = `kubernetes.namespace:${namespaceIn(
              SERVICE_MAP_GROUPING_TEAM_KUBERNETES_NAMESPACES[team]
            )}`;
            teamsByNamespace[id] = sorted([...(teamsByNamespace[id] ?? []), ...members]);
          });
          // the team service with mostly blank namespaces still sits with its team
          expect(membersByGroupId).toStrictEqual({
            ...teamsByNamespace,
            [`kubernetes.namespace:${namespaceIn(
              SERVICE_MAP_GROUPING_GATEWAY_KUBERNETES_NAMESPACE
            )}`]: [SERVICE_MAP_GROUPING_GATEWAY],
            ...(elsewhereHasNoNamespace
              ? {}
              : {
                  [`kubernetes.namespace:${namespaceIn(
                    SERVICE_MAP_GROUPING_ELSEWHERE_KUBERNETES_NAMESPACE
                  )}`]: [SERVICE_MAP_GROUPING_ELSEWHERE],
                }),
            noValue: sorted([
              ...SERVICE_MAP_GROUPING_WITHOUT_KUBERNETES_NAMESPACE,
              ...(elsewhereHasNoNamespace ? [SERVICE_MAP_GROUPING_ELSEWHERE] : []),
            ]),
          });
        }
      );
    }

    apiTest(
      'groups every service by the prefix of its name, splitting a prefix every service shares',
      async ({ apiClient }) => {
        const response = await getServiceMap(apiClient, {
          spaceId: SPACE_ID,
          headers,
          query: GROUPING_QUERY,
        });

        expect(response).toHaveStatusCode(200);
        const membersByGroupId = getMembersByGroupId(
          getServiceGrouping(response.body),
          'namePrefix'
        );

        // every service starts with grouping-, too many for one group, so it splits into its
        // branches of at least 2 services, and the services left over keep grouping- itself
        expect(membersByGroupId).toStrictEqual({
          ...Object.fromEntries(
            SERVICE_MAP_GROUPING_TEAMS.map((members, team) => [
              `namePrefix:grouping-t${team}-`,
              sorted(members),
            ])
          ),
          'namePrefix:grouping-platform-': sorted(SERVICE_MAP_GROUPING_PLATFORM),
          'namePrefix:grouping-isolated-': sorted(SERVICE_MAP_GROUPING_ISOLATED),
          'namePrefix:grouping-idle-': sorted(SERVICE_MAP_GROUPING_IDLE),
          'namePrefix:grouping-': sorted([
            SERVICE_MAP_GROUPING_GATEWAY,
            SERVICE_MAP_GROUPING_ELSEWHERE,
          ]),
        });
      }
    );

    apiTest(
      'puts each service in the smallest saved group it matches, and the rest in one group',
      async ({ apiClient }) => {
        const response = await getServiceMap(apiClient, {
          spaceId: SPACE_ID,
          headers,
          query: GROUPING_QUERY,
        });

        expect(response).toHaveStatusCode(200);
        const serviceGrouping = getServiceGrouping(response.body);
        const matched = [
          ...TEAM_ZERO,
          ...TEAM_ONE,
          ...SERVICE_MAP_GROUPING_PLATFORM,
          SERVICE_MAP_GROUPING_GATEWAY,
        ];

        // the service that runs elsewhere has no transactions in this environment, so its saved
        // group matches nothing here and isn't listed
        expect(getMembersByGroupId(serviceGrouping, 'savedGroups')).toStrictEqual({
          [`savedGroups:${savedGroupIds.teamZeroCore}`]: sorted(TEAM_ZERO_CORE),
          [`savedGroups:${savedGroupIds.teamsZeroAndOne}`]: sorted([
            ...TEAM_ZERO.slice(3),
            ...TEAM_ONE,
          ]),
          [`savedGroups:${savedGroupIds.platform}`]: sorted(SERVICE_MAP_GROUPING_PLATFORM),
          // a saved group matching a single service is still a group
          [`savedGroups:${savedGroupIds.gateway}`]: [SERVICE_MAP_GROUPING_GATEWAY],
          noSavedGroup: sorted(
            SERVICE_MAP_GROUPING_SERVICES.filter((service) => !matched.includes(service))
          ),
        });
        expect(
          getStrategy(serviceGrouping, 'savedGroups').groups.find(
            ({ id }) => id === `savedGroups:${savedGroupIds.platform}`
          )
        ).toStrictEqual({
          id: `savedGroups:${savedGroupIds.platform}`,
          kind: 'savedGroup',
          name: SAVED_GROUPS.platform.groupName,
        });
      }
    );

    apiTest('matches saved groups in the selected environment', async ({ apiClient }) => {
      const response = await getServiceMap(apiClient, {
        spaceId: SPACE_ID,
        headers,
        query: { ...GROUPING_QUERY, environment: SERVICE_MAP_GROUPING_OTHER_ENVIRONMENT },
      });

      expect(response).toHaveStatusCode(200);
      const membersByGroupId = getMembersByGroupId(
        getServiceGrouping(response.body),
        'savedGroups'
      );

      // the service that runs elsewhere only has transactions in this environment
      expect(membersByGroupId[`savedGroups:${savedGroupIds.elsewhere}`]).toStrictEqual([
        SERVICE_MAP_GROUPING_ELSEWHERE,
      ]);
    });

    apiTest(
      `does not group a map with fewer than ${SERVICE_GROUPING_MIN_SERVICES} services`,
      async ({ apiClient }) => {
        // only one team's services, and the few their calls reach
        const response = await getServiceMap(apiClient, {
          spaceId: SPACE_ID,
          headers,
          query: { ...GROUPING_QUERY, kuery: 'service.name : grouping-t0-*' },
        });

        expect(response).toHaveStatusCode(200);
        const body = response.body as ServiceMapResponse;
        expect(body.servicesData.length).toBeGreaterThan(0);
        expect(body.serviceGrouping).toBeUndefined();
      }
    );

    apiTest('does not group the map of a single service', async ({ apiClient }) => {
      const response = await getServiceMap(apiClient, {
        spaceId: SPACE_ID,
        headers,
        query: { ...GROUPING_QUERY, serviceName: SERVICE_MAP_GROUPING_TEAMS[0][0] },
      });

      expect(response).toHaveStatusCode(200);
      const body = response.body as ServiceMapResponse;
      expect(body.servicesData.length).toBeGreaterThan(0);
      expect(body.serviceGrouping).toBeUndefined();
    });
  }
);
