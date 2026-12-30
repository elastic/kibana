/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApmFields, SynthtraceGenerator } from '@kbn/synthtrace-client';
import { apm, httpExitSpan, timerange } from '@kbn/synthtrace-client';
import {
  getServiceMapGroupingNamespace,
  SERVICE_MAP_GROUPING_ELSEWHERE,
  SERVICE_MAP_GROUPING_ELSEWHERE_KUBERNETES_NAMESPACE,
  SERVICE_MAP_GROUPING_ELSEWHERE_NAMESPACE,
  SERVICE_MAP_GROUPING_ENVIRONMENT,
  SERVICE_MAP_GROUPING_GATEWAY,
  SERVICE_MAP_GROUPING_GATEWAY_KUBERNETES_NAMESPACE,
  SERVICE_MAP_GROUPING_ISOLATED,
  SERVICE_MAP_GROUPING_MOSTLY_BLANK_NAMESPACE,
  SERVICE_MAP_GROUPING_OTHER_ENVIRONMENT,
  SERVICE_MAP_GROUPING_PLATFORM,
  SERVICE_MAP_GROUPING_PLATFORM_NAMESPACE,
  SERVICE_MAP_GROUPING_SERVICES,
  SERVICE_MAP_GROUPING_TEAM_KUBERNETES_NAMESPACES,
  SERVICE_MAP_GROUPING_TEAM_NAMESPACES,
  SERVICE_MAP_GROUPING_TEAMS,
} from '../constants';
import type { ServiceMapGroupingEnvironments } from '../constants';

/** Each team service calls this many of the next services in its team. */
const CALLS_IN_TEAM = 4;

/** The blank values the mostly blank service sets on its other transactions. */
const BLANK_NAMESPACES = ['', ' '];
/**
 * The mostly blank service's transactions per minute with each blank value: more than the 5 with
 * its namespaces, its own and one from each of the 4 team services that call it.
 */
const BLANK_NAMESPACE_TRANSACTIONS = 10;

/** Who each service calls. */
const CALLS: ReadonlyMap<string, string[]> = (() => {
  const calls = new Map<string, string[]>();
  const teams = SERVICE_MAP_GROUPING_TEAMS;
  teams.forEach((members, team) => {
    members.forEach((caller, member) => {
      const inTeam = Array.from(
        { length: CALLS_IN_TEAM },
        (_, offset) => members[(member + offset + 1) % members.length]
      );
      // the first service of each team also calls into the next team, so teams are connected
      const nextTeam = teams[(team + 1) % teams.length];
      const bridge = member === 0 ? [nextTeam[nextTeam.length / 2]] : [];
      calls.set(caller, [...inTeam, ...bridge, ...SERVICE_MAP_GROUPING_PLATFORM]);
    });
  });
  calls.set(
    SERVICE_MAP_GROUPING_GATEWAY,
    SERVICE_MAP_GROUPING_TEAMS.flatMap((members) =>
      [0, 3, 6, 9, 12].map((member) => members[member])
    )
  );
  const [isolatedCaller, isolatedCallee] = SERVICE_MAP_GROUPING_ISOLATED;
  calls.set(isolatedCaller, [isolatedCallee]);
  calls.set(isolatedCallee, [SERVICE_MAP_GROUPING_ELSEWHERE]);
  return calls;
})();

/**
 * Each service's `service.namespace`, before `getServiceMapGroupingNamespace` makes it the
 * environment's own. Services not listed set none.
 */
const NAMESPACES: ReadonlyMap<string, string> = new Map([
  ...SERVICE_MAP_GROUPING_TEAMS.flatMap((members, team) =>
    members.map((service): [string, string] => [
      service,
      SERVICE_MAP_GROUPING_TEAM_NAMESPACES[team],
    ])
  ),
  ...SERVICE_MAP_GROUPING_PLATFORM.map((service): [string, string] => [
    service,
    SERVICE_MAP_GROUPING_PLATFORM_NAMESPACE,
  ]),
  [SERVICE_MAP_GROUPING_ELSEWHERE, SERVICE_MAP_GROUPING_ELSEWHERE_NAMESPACE],
]);

/** Each service's `kubernetes.namespace`, like `NAMESPACES`. Services not listed set none. */
const KUBERNETES_NAMESPACES: ReadonlyMap<string, string> = new Map([
  ...SERVICE_MAP_GROUPING_TEAMS.flatMap((members, team) =>
    members.map((service): [string, string] => [
      service,
      SERVICE_MAP_GROUPING_TEAM_KUBERNETES_NAMESPACES[team],
    ])
  ),
  [SERVICE_MAP_GROUPING_GATEWAY, SERVICE_MAP_GROUPING_GATEWAY_KUBERNETES_NAMESPACE],
  [SERVICE_MAP_GROUPING_ELSEWHERE, SERVICE_MAP_GROUPING_ELSEWHERE_KUBERNETES_NAMESPACE],
]);

/**
 * Every minute, in each environment it runs in, each service runs one transaction with an HTTP exit
 * span to each service it calls, and each callee runs a transaction under that span: the exit spans
 * give the service destination metrics grouping reads, and the callee transactions connect the
 * trace sample. A callee that does not run in the caller's environment answers from its own.
 */
export function serviceMapGrouping({
  from,
  to,
  serviceNamePrefix = '',
  environments = {
    main: SERVICE_MAP_GROUPING_ENVIRONMENT,
    other: SERVICE_MAP_GROUPING_OTHER_ENVIRONMENT,
  },
}: {
  from: number;
  to: number;
  /**
   * Prefixed onto every `service.name`, and onto destination hosts so calls still resolve to
   * these services. Empty for the shared API fixture.
   */
  serviceNamePrefix?: string;
  /**
   * The API global setup ingests the fixture in the default environments. A suite that deletes the
   * data it ingests gives it environments of its own, and deletes by them.
   */
  environments?: ServiceMapGroupingEnvironments;
}): SynthtraceGenerator<ApmFields> {
  const serviceName = (name: string) => `${serviceNamePrefix}${name}`;
  /** The environments a service runs in: both, but the service that runs elsewhere. */
  const environmentsOf = (service: string): readonly string[] =>
    service === SERVICE_MAP_GROUPING_ELSEWHERE
      ? [environments.other]
      : [environments.main, environments.other];
  const runs = SERVICE_MAP_GROUPING_SERVICES.flatMap((name) =>
    environmentsOf(name).map((environment) => ({ name, environment }))
  );
  const instances = new Map(
    runs.map(({ name, environment }) => {
      const created = apm
        .service({ name: serviceName(name), environment, agentName: 'java' })
        .instance(`${name}-1`);
      const namespace = NAMESPACES.get(name);
      const kubernetesNamespace = KUBERNETES_NAMESPACES.get(name);
      const inEnvironment = (value: string) =>
        getServiceMapGroupingNamespace(value, environment, environments.other);
      return [
        runKey(name, environment),
        created.defaults({
          ...(namespace ? { 'service.namespace': inEnvironment(namespace) } : {}),
          ...(kubernetesNamespace
            ? { 'kubernetes.namespace': inEnvironment(kubernetesNamespace) }
            : {}),
        }),
      ] as const;
    })
  );
  const blankInstances = BLANK_NAMESPACES.map((blank, index) =>
    apm
      .service({
        name: serviceName(SERVICE_MAP_GROUPING_MOSTLY_BLANK_NAMESPACE),
        environment: environments.main,
        agentName: 'java',
      })
      .instance(`${SERVICE_MAP_GROUPING_MOSTLY_BLANK_NAMESPACE}-blank-${index}`)
      .defaults({ 'service.namespace': blank, 'kubernetes.namespace': blank })
  );
  const instance = (name: string, environment: string) => {
    const runsIn = environmentsOf(name);
    const found = instances.get(
      runKey(name, runsIn.includes(environment) ? environment : runsIn[0])
    );
    if (!found) {
      throw new Error(`${name} is not a service of the grouping fixture`);
    }
    return found;
  };

  return timerange(from, to)
    .interval('1m')
    .rate(1)
    .generator((timestamp) => [
      ...runs.map(({ name: caller, environment }) =>
        instance(caller, environment)
          .transaction({ transactionName: `GET /${caller}` })
          .timestamp(timestamp)
          .duration(500)
          .success()
          .children(
            ...(CALLS.get(caller) ?? []).map((callee) =>
              instance(caller, environment)
                .span(
                  httpExitSpan({
                    spanName: `GET ${callee}`,
                    destinationUrl: `http://${serviceName(callee)}:8080`,
                  })
                )
                .timestamp(timestamp + 10)
                .duration(100)
                .success()
                .children(
                  instance(callee, environment)
                    .transaction({ transactionName: `GET /from-${caller}` })
                    .timestamp(timestamp + 20)
                    .duration(50)
                    .success()
                )
            )
          )
      ),
      // in the first environment only
      ...blankInstances.flatMap((blankInstance) =>
        Array.from({ length: BLANK_NAMESPACE_TRANSACTIONS }, (_, offset) =>
          blankInstance
            .transaction({ transactionName: 'GET /blank-namespace' })
            .timestamp(timestamp + offset)
            .duration(50)
            .success()
        )
      ),
    ]);
}

const runKey = (name: string, environment: string) => `${environment}/${name}`;
