/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Test-data primitives shared between APM Scout UI and API suites. UI-only
 * constants (role definitions, page-render timeouts, etc.) live in
 * `../ui/fixtures/constants.ts` which re-exports everything from this module.
 */
export { APM_METRICS_SERVICE_NAMES } from '@kbn/synthtrace';

export const START_DATE = '2021-10-10T00:00:00.000Z';
export const END_DATE = '2021-10-10T00:15:00.000Z';

export const ENVIRONMENT_ALL = 'ENVIRONMENT_ALL';
export const PRODUCTION_ENVIRONMENT = 'production';
export const METRICS_ENVIRONMENT = 'metrics';

export const SERVICE_AWS_LAMBDA = 'synth-python';

export const SERVICE_METRICS_MIGRATION_SEQUENTIAL = 'metrics-migration-sequential';
export const SERVICE_METRICS_MIGRATION_OVERLAP = 'metrics-migration-overlap';

export const METRICS_MIGRATION_CLASSIC_START_DATE = START_DATE;
export const METRICS_MIGRATION_SEQUENTIAL_CLASSIC_END_DATE = '2021-10-10T00:06:00.000Z';
export const METRICS_MIGRATION_SEQUENTIAL_OTEL_START_DATE = '2021-10-10T00:09:00.000Z';
export const METRICS_MIGRATION_OVERLAP_OTEL_START_DATE = '2021-10-10T00:03:00.000Z';
export const METRICS_MIGRATION_OVERLAP_CLASSIC_END_DATE = '2021-10-10T00:12:00.000Z';
export const METRICS_MIGRATION_OTEL_END_DATE = END_DATE;
export const METRICS_MIGRATION_NO_DATA_START_DATE = '2021-10-10T00:20:00.000Z';
export const METRICS_MIGRATION_NO_DATA_END_DATE = '2021-10-10T00:25:00.000Z';

// Service map grouping: on its own day, so neither this data nor the service map stats data falls
// in the other's map or in the day of calls grouping reads
export const SERVICE_MAP_GROUPING_START_DATE = '2021-10-13T00:00:00.000Z';
export const SERVICE_MAP_GROUPING_END_DATE = '2021-10-13T00:15:00.000Z';
export const SERVICE_MAP_GROUPING_ENVIRONMENT = 'service-map-grouping';
/** The fixture runs again in this environment, with its own namespaces. */
export const SERVICE_MAP_GROUPING_OTHER_ENVIRONMENT = 'service-map-grouping-other';
export const SERVICE_MAP_GROUPING_ENVIRONMENTS = [
  SERVICE_MAP_GROUPING_ENVIRONMENT,
  SERVICE_MAP_GROUPING_OTHER_ENVIRONMENT,
];
/**
 * The two environments the fixture runs in: `SERVICE_MAP_GROUPING_ENVIRONMENTS`, unless a suite
 * picks its own.
 */
export interface ServiceMapGroupingEnvironments {
  /** Where every service runs, but the one that runs elsewhere. */
  main: string;
  /** Where the fixture runs again, with its own namespaces. */
  other: string;
}
/**
 * A namespace as the fixture sets it in `environment`. The other environment adds a suffix, so each
 * environment has its own namespaces.
 */
export const getServiceMapGroupingNamespace = (
  namespace: string,
  environment: string,
  otherEnvironment: string = SERVICE_MAP_GROUPING_OTHER_ENVIRONMENT
): string => (environment === otherEnvironment ? `${namespace}-other` : namespace);

/** 8 teams of 16 services that call each other, the groups grouping by calls should find. */
export const SERVICE_MAP_GROUPING_TEAMS: string[][] = Array.from({ length: 8 }, (_, team) =>
  Array.from(
    { length: 16 },
    (__, member) => `grouping-t${team}-s${String(member).padStart(2, '0')}`
  )
);
/** Called by every team service. */
export const SERVICE_MAP_GROUPING_PLATFORM = ['grouping-platform-0', 'grouping-platform-1'];
/** Calls 5 services per team: 40 neighbours, well above 3 times the 10 of a team service. */
export const SERVICE_MAP_GROUPING_GATEWAY = 'grouping-gateway';
/** The services grouping should put in the shared group: the platform services and the gateway. */
export const SERVICE_MAP_GROUPING_SHARED = [
  ...SERVICE_MAP_GROUPING_PLATFORM,
  SERVICE_MAP_GROUPING_GATEWAY,
];
/** A pair cut off from the rest: one calls the other, which calls the service that runs elsewhere. */
export const SERVICE_MAP_GROUPING_ISOLATED = ['grouping-isolated-a', 'grouping-isolated-b'];
/**
 * Runs only in the other environment, where it has namespaces. The isolated pair calls it in both
 * environments, so the first environment's map draws it too, though it has no transactions there.
 */
export const SERVICE_MAP_GROUPING_ELSEWHERE = 'grouping-elsewhere';
/** Services with no calls. */
export const SERVICE_MAP_GROUPING_IDLE = ['grouping-idle-0', 'grouping-idle-1'];
/** Services with no calls, and the isolated pair with the service it calls. */
export const SERVICE_MAP_GROUPING_NOT_CONNECTED = [
  ...SERVICE_MAP_GROUPING_IDLE,
  ...SERVICE_MAP_GROUPING_ISOLATED,
  SERVICE_MAP_GROUPING_ELSEWHERE,
];
/** The not connected services but the one that runs elsewhere: these set no namespace anywhere. */
const SERVICE_MAP_GROUPING_NOT_CONNECTED_WITHOUT_NAMESPACES =
  SERVICE_MAP_GROUPING_NOT_CONNECTED.filter(
    (service) => service !== SERVICE_MAP_GROUPING_ELSEWHERE
  );

/** Each team's `service.namespace`, by team: grouping by namespace should find the teams. */
export const SERVICE_MAP_GROUPING_TEAM_NAMESPACES = SERVICE_MAP_GROUPING_TEAMS.map(
  (_, team) => `grouping-team-${team}`
);
/**
 * A team service that also runs more transactions with a blank `service.namespace` and
 * `kubernetes.namespace` than with its own. Blank values don't count, so it still sits with its team
 * in both groupings.
 */
export const SERVICE_MAP_GROUPING_MOSTLY_BLANK_NAMESPACE = SERVICE_MAP_GROUPING_TEAMS[0][15];
/** The platform services' `service.namespace`: shared by calls, they still have a namespace. */
export const SERVICE_MAP_GROUPING_PLATFORM_NAMESPACE = 'grouping-platform';
/** The `service.namespace` of the service that runs elsewhere, in the environment it runs in. */
export const SERVICE_MAP_GROUPING_ELSEWHERE_NAMESPACE = 'grouping-elsewhere';
/**
 * Services that set no `service.namespace`, with calls (the gateway) and without. The service that
 * runs elsewhere is left out: whether it has one depends on the environment.
 */
export const SERVICE_MAP_GROUPING_WITHOUT_NAMESPACE = [
  SERVICE_MAP_GROUPING_GATEWAY,
  ...SERVICE_MAP_GROUPING_NOT_CONNECTED_WITHOUT_NAMESPACES,
];
/**
 * Each team's `kubernetes.namespace`, by team. A namespace holds two teams, so grouping by it
 * differs from grouping by `service.namespace`.
 */
export const SERVICE_MAP_GROUPING_TEAM_KUBERNETES_NAMESPACES = SERVICE_MAP_GROUPING_TEAMS.map(
  (_, team) => `grouping-k8s-${Math.floor(team / 2)}`
);
/** The gateway's `kubernetes.namespace`: shared by calls, it still has a namespace. */
export const SERVICE_MAP_GROUPING_GATEWAY_KUBERNETES_NAMESPACE = 'grouping-k8s-edge';
/** The `kubernetes.namespace` of the service that runs elsewhere, in the environment it runs in. */
export const SERVICE_MAP_GROUPING_ELSEWHERE_KUBERNETES_NAMESPACE = 'grouping-k8s-elsewhere';
/**
 * Services that set no `kubernetes.namespace`: the platform services, which have a
 * `service.namespace`, and the services not connected. The service that runs elsewhere is left
 * out: whether it has one depends on the environment.
 */
export const SERVICE_MAP_GROUPING_WITHOUT_KUBERNETES_NAMESPACE = [
  ...SERVICE_MAP_GROUPING_PLATFORM,
  ...SERVICE_MAP_GROUPING_NOT_CONNECTED_WITHOUT_NAMESPACES,
];

export const SERVICE_MAP_GROUPING_SERVICES = [
  ...SERVICE_MAP_GROUPING_TEAMS.flat(),
  ...SERVICE_MAP_GROUPING_SHARED,
  ...SERVICE_MAP_GROUPING_NOT_CONNECTED,
];
