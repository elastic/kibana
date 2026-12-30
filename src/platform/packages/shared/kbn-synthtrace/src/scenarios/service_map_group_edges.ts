/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Service map group edges, including two edges that hit the caller-list and pair-page limits. */

import type { ApmFields, Instance } from '@kbn/synthtrace-client';
import { apm } from '@kbn/synthtrace-client';
import type { RunOptions, Scenario } from '../..';
import { getSynthtraceEnvironment, withClient } from '../..';

const ENVIRONMENT = getSynthtraceEnvironment(__filename);

/** Below this many services the map is not grouped. Mirrors `SERVICE_GROUPING_MIN_SERVICES`. */
const MIN_SERVICES_FOR_GROUPING = 100;
const GROUP_COUNT = 7;
const GROUP_SIZE = 16;
/** How many of the next services in the group each member calls. Keeps the calls inside it. */
const RING_CALLS = 4;
const RING_RPM = 4;

const AGENTS = ['nodejs', 'java', 'python', 'go', 'dotnet', 'php', 'nodejs'] as const;

interface GroupSpec {
  namespace: string;
  /** Members with a role in an edge. The rest of the group only keeps the ring. */
  named: readonly string[];
}

const GROUPS: readonly GroupSpec[] = [
  { namespace: 'shop', named: ['checkout', 'cart', 'frontend'] },
  { namespace: 'finance', named: ['billing', 'ledger'] },
  { namespace: 'catalog', named: ['search', 'items'] },
  { namespace: 'notify', named: ['worker0', 'worker1', 'worker2', 'worker3', 'worker4'] },
  { namespace: 'filler-a', named: ['alerter'] },
  { namespace: 'filler-b', named: ['publisher'] },
  { namespace: 'filler-c', named: [] },
];

/** Alone in their namespace, so the map draws them as services rather than groups. */
const SINGLETONS = [
  { name: 'gateway', namespace: 'gateway' },
  { name: 'auth', namespace: 'auth' },
] as const;

interface ServiceCall {
  from: string;
  to: string;
  transactionName: string;
  spanName: string;
  latencyMs: number;
  rpm: number;
  /** `server`: both sides fail. `split`: server, caller and client, 10/5/5 of the calls. */
  failure: 'none' | 'server' | 'split';
  failurePercent: number;
}

const httpCall = (
  from: string,
  to: string,
  transactionName: string,
  spanName: string,
  latencyMs: number,
  rpm: number,
  failure: ServiceCall['failure'] = 'none',
  failurePercent = 0
): ServiceCall => ({
  from,
  to,
  transactionName,
  spanName,
  latencyMs,
  rpm,
  failure,
  failurePercent,
});

const SERVICE_CALLS: readonly ServiceCall[] = [
  httpCall('gateway', 'checkout', 'GET /gateway/checkout', 'GET /checkout', 40, 60),
  httpCall('gateway', 'cart', 'GET /gateway/cart', 'GET /cart', 90, 30),
  httpCall('frontend', 'auth', 'GET /shop/home', 'GET /auth/session', 25, 90),
  httpCall('checkout', 'billing', 'POST /shop/pay', 'POST /billing/charge', 50, 40, 'server', 2),
  httpCall('cart', 'ledger', 'POST /shop/record', 'POST /ledger/entry', 120, 24),
  httpCall(
    'billing',
    'checkout',
    'POST /finance/refund',
    'POST /checkout/refund',
    300,
    30,
    'split'
  ),
  httpCall('ledger', 'cart', 'GET /finance/balance', 'GET /cart/balance', 70, 12),
];

const DB_CALLS = [
  { from: 'search', name: 'SELECT products', latencyMs: 15, rpm: 80, failurePercent: 0 },
  { from: 'items', name: 'SELECT items', latencyMs: 45, rpm: 40, failurePercent: 8 },
] as const;

/** Same two callers for every one, so the map groups them. search calls at `rpm`; items at half. */
const PARTNER_RESOURCES = [
  { resource: 'partner1.example', latencyMs: 20, failurePercent: 0, rpm: 80 },
  { resource: 'partner2.example', latencyMs: 50, failurePercent: 2, rpm: 40 },
  { resource: 'partner3.example', latencyMs: 90, failurePercent: 0, rpm: 20 },
  { resource: 'partner4.example', latencyMs: 200, failurePercent: 15, rpm: 10 },
] as const;

const PARTNER_CALLERS = [
  { name: 'search', rateScale: 1 },
  { name: 'items', rateScale: 0.5 },
] as const;

const NOTIFY_TOPICS = [
  { topic: 'notify-events-1', consumer: 'worker0', rpm: 50 },
  { topic: 'notify-events-2', consumer: 'worker1', rpm: 40 },
  { topic: 'notify-events-3', consumer: 'worker2', rpm: 25 },
  { topic: 'notify-events-4', consumer: 'worker3', rpm: 15 },
  { topic: 'notify-events-5', consumer: 'worker4', rpm: 8 },
] as const;

const SHOP_ORDERS = 'shop-orders';
const SHOP_ORDER_PUBLISHERS = [
  { name: 'checkout', failurePercent: 5, rpm: 40 },
  { name: 'cart', failurePercent: 0, rpm: 20 },
] as const;

const FINANCE_ALERTS = 'finance-alerts';
const FINANCE_ALERTS_RPM = 30;

/** Written once. 101 names of 100 characters, all calling the same four APIs. */
const LONG_CALLERS = 101;
const LONG_NAME_LENGTH = 100;
const LONG_RESOURCES = ['long-api-1', 'long-api-2', 'long-api-3', 'long-api-4'] as const;
/** Written once. 25 callers, each calling the same 101 APIs. */
const WIDE_CALLERS = 25;
const WIDE_RESOURCES = 101;

const longCallerName = (index: number): string =>
  `longcaller${String(index).padStart(3, '0')}`.padEnd(LONG_NAME_LENGTH, 'x');

const wideCallerName = (index: number): string => `wide-${String(index).padStart(2, '0')}`;

const wideResourceName = (index: number): string => `wide-api-${String(index).padStart(3, '0')}`;

const chance = (percent: number) => Math.random() * 100 < percent;
const jitter = (base: number) => Math.max(1, Math.round(base * (0.85 + Math.random() * 0.3)));

/** `count` timestamps spread across the minute starting at `minute`, so charts are not one spike. */
const throughMinute = (minute: number, count: number): number[] => {
  const total = Math.max(1, Math.round(count));
  return Array.from({ length: total }, (_, index) => minute + Math.floor((index * 60_000) / total));
};

/** No separator, so two of these never share a name-prefix segment. */
const fillerName = (namespace: string, index: number) =>
  `${namespace.replaceAll('-', '')}${String(index).padStart(2, '0')}`;

const membersOf = (group: GroupSpec): string[] => [
  ...group.named,
  ...Array.from({ length: GROUP_SIZE - group.named.length }, (_, index) =>
    fillerName(group.namespace, group.named.length + index)
  ),
];

const failureKind = (call: ServiceCall): 'ok' | 'server' | 'caller' | 'client' => {
  if (call.failure === 'none') {
    return 'ok';
  }
  if (call.failure === 'server') {
    return chance(call.failurePercent) ? 'server' : 'ok';
  }
  const roll = Math.random() * 100;
  if (roll < 10) {
    return 'server';
  }
  if (roll < 15) {
    return 'caller';
  }
  if (roll < 20) {
    return 'client';
  }
  return 'ok';
};

const scenario: Scenario<ApmFields> = async (runOptions: RunOptions) => {
  const unknown = Object.keys((runOptions.scenarioOpts ?? {}) as Record<string, unknown>);
  if (unknown.length > 0) {
    throw new Error(
      `This scenario has no scenarioOpts; the pairs are fixed. Got: ${unknown.join(', ')}`
    );
  }

  const serviceCount = GROUPS.length * GROUP_SIZE + SINGLETONS.length;
  if (GROUPS.length !== GROUP_COUNT || serviceCount < MIN_SERVICES_FOR_GROUPING) {
    throw new Error(
      `Need at least ${GROUP_COUNT} groups and ${MIN_SERVICES_FOR_GROUPING} services to group, got ${GROUPS.length} and ${serviceCount}`
    );
  }

  return {
    generate: ({ range, clients: { apmEsClient } }) => {
      const instances = new Map<string, Instance>();
      const addService = (name: string, namespace: string, agentName: string) => {
        instances.set(
          name,
          apm
            .service({ name, environment: ENVIRONMENT, agentName })
            .instance(`${name}-1`)
            .defaults({ 'service.namespace': namespace })
        );
      };
      GROUPS.forEach((group, index) => {
        for (const name of membersOf(group)) {
          addService(name, group.namespace, AGENTS[index] ?? 'nodejs');
        }
      });
      for (const { name, namespace } of SINGLETONS) {
        addService(name, namespace, 'nodejs');
      }
      const longCallers = Array.from({ length: LONG_CALLERS }, (_, index) => longCallerName(index));
      const wideCallers = Array.from({ length: WIDE_CALLERS }, (_, index) => wideCallerName(index));
      for (const name of longCallers) {
        addService(name, 'longcallers', 'nodejs');
      }
      for (const name of wideCallers) {
        addService(name, 'wide', 'nodejs');
      }

      const instanceOf = (name: string): Instance => {
        const found = instances.get(name);
        if (!found) {
          throw new Error(`${name} was not created`);
        }
        return found;
      };

      const traced = ({
        caller,
        txName,
        timestamp,
        latencyMs,
        padding,
        failed,
        spanName,
        spanType,
        spanSubtype,
        resource,
        targetType,
        callerError,
        child,
      }: {
        caller: Instance;
        txName: string;
        timestamp: number;
        latencyMs: number;
        padding: number;
        failed: boolean;
        spanName: string;
        spanType: 'external' | 'db' | 'messaging';
        spanSubtype: 'http' | 'postgresql' | 'kafka';
        resource: string;
        targetType: 'http' | 'postgresql' | 'kafka';
        callerError?: { message: string; type: string; at: number };
        child?: (latency: number) => ReturnType<ReturnType<Instance['transaction']>['success']>;
      }) => {
        const latency = jitter(latencyMs);
        const span = caller
          .span({ spanName, spanType, spanSubtype })
          .timestamp(timestamp + 1)
          .duration(latency)
          .destination(resource)
          .defaults({ 'service.target.type': targetType, 'service.target.name': resource });
        const exit = failed ? span.failure() : span.success();
        const transaction = caller
          .transaction({ transactionName: txName })
          .timestamp(timestamp)
          .duration(latency + padding);
        const tx = failed ? transaction.failure() : transaction.success();
        if (callerError) {
          const error = caller
            .error({ message: callerError.message, type: callerError.type })
            .timestamp(callerError.at);
          error.fields['span.id'] = exit.fields['span.id'];
          tx.errors(error);
        }
        const nested = child?.(latency);
        return nested ? tx.children(exit.children(nested)) : tx.children(exit);
      };

      const serviceCall = (call: ServiceCall, timestamp: number) => {
        const kind = failureKind(call);
        return traced({
          caller: instanceOf(call.from),
          txName: call.transactionName,
          timestamp,
          latencyMs: call.latencyMs,
          padding: 10,
          failed: kind !== 'ok',
          spanName: call.spanName,
          spanType: 'external',
          spanSubtype: 'http',
          resource: `${call.to}:8080`,
          targetType: 'http',
          callerError:
            kind === 'caller'
              ? {
                  message: `Connection refused: ${call.to}:8080`,
                  type: 'ConnectException',
                  at: timestamp + 2,
                }
              : kind === 'client'
                ? {
                    message: `${call.spanName} rejected the response`,
                    type: 'ClientError',
                    at: timestamp + 3,
                  }
                : undefined,
          child:
            kind === 'caller'
              ? undefined
              : (latency) => {
                  const callee = instanceOf(call.to);
                  const calleeTx = callee
                    .transaction({ transactionName: call.spanName })
                    .timestamp(timestamp + 2)
                    .duration(Math.max(1, latency - 4));
                  const outcome = kind === 'server' ? calleeTx.failure() : calleeTx.success();
                  if (kind === 'server') {
                    outcome.errors(
                      callee
                        .error({ message: `${call.spanName} failed`, type: 'RequestError' })
                        .timestamp(timestamp + 3)
                    );
                  }
                  return outcome;
                },
        });
      };

      const dbCall = (call: (typeof DB_CALLS)[number], timestamp: number) => {
        const failed = chance(call.failurePercent);
        return traced({
          caller: instanceOf(call.from),
          txName: call.name,
          timestamp,
          latencyMs: call.latencyMs,
          padding: 10,
          failed,
          spanName: call.name,
          spanType: 'db',
          spanSubtype: 'postgresql',
          resource: 'catalog-db',
          targetType: 'postgresql',
          callerError: failed
            ? { message: `${call.name} failed`, type: 'DbError', at: timestamp + 2 }
            : undefined,
        });
      };

      const partnerCall = (
        callerName: string,
        partner: (typeof PARTNER_RESOURCES)[number],
        timestamp: number
      ) => {
        const failed = chance(partner.failurePercent);
        return traced({
          caller: instanceOf(callerName),
          txName: `GET /catalog/${callerName}`,
          timestamp,
          latencyMs: partner.latencyMs,
          padding: 10,
          failed,
          spanName: `GET ${partner.resource}`,
          spanType: 'external',
          spanSubtype: 'http',
          resource: partner.resource,
          targetType: 'http',
          callerError: failed
            ? {
                message: `${partner.resource} returned 503`,
                type: 'PartnerError',
                at: timestamp + 2,
              }
            : undefined,
        });
      };

      const publish = ({
        producerName,
        topic,
        consumerName,
        latencyMs,
        failurePercent,
        timestamp,
      }: {
        producerName: string;
        topic: string;
        consumerName?: string;
        latencyMs: number;
        failurePercent: number;
        timestamp: number;
      }) => {
        const failed = chance(failurePercent);
        return traced({
          caller: instanceOf(producerName),
          txName: `POST /${topic}`,
          timestamp,
          latencyMs,
          padding: 20,
          failed,
          spanName: `${topic} publish`,
          spanType: 'messaging',
          spanSubtype: 'kafka',
          resource: topic,
          targetType: 'kafka',
          child:
            failed || !consumerName
              ? undefined
              : (latency) =>
                  instanceOf(consumerName)
                    .transaction({
                      transactionName: `${topic} process`,
                      transactionType: 'messaging',
                    })
                    .timestamp(timestamp + 40)
                    .duration(latency + 30)
                    .success(),
        });
      };

      const rings = GROUPS.flatMap((group) => {
        const members = membersOf(group);
        return members.flatMap((caller, index) =>
          Array.from({ length: RING_CALLS }, (_, offset) =>
            httpCall(
              caller,
              members[(index + offset + 1) % members.length],
              `GET /${caller}/peer`,
              `GET /${members[(index + offset + 1) % members.length]}`,
              30,
              RING_RPM
            )
          )
        );
      });

      const at = <T>(minute: number, rpm: number, emit: (timestamp: number) => T): T[] =>
        throughMinute(minute, rpm).map(emit);

      const limitCall = (
        callerName: string,
        resource: string,
        timestamp: number,
        failed: boolean
      ) => {
        const caller = instanceOf(callerName);
        const latency = 20;
        const span = caller
          .span({ spanName: `GET ${resource}`, spanType: 'external', spanSubtype: 'http' })
          .timestamp(timestamp + 1)
          .duration(latency)
          .destination(resource)
          .defaults({ 'service.target.type': 'http', 'service.target.name': resource });
        const transaction = caller
          .transaction({ transactionName: `GET /from/${callerName.slice(0, 24)}` })
          .timestamp(timestamp)
          .duration(latency + 5);
        const tx = failed ? transaction.failure() : transaction.success();
        return tx.children(failed ? span.failure() : span.success());
      };

      let sentLimits = false;
      return withClient(
        apmEsClient,
        range.ratePerMinute(1).generator((minute) => {
          const limits = sentLimits
            ? []
            : [
                ...longCallers.flatMap((caller, index) =>
                  LONG_RESOURCES.map((resource) =>
                    limitCall(caller, resource, minute + 1_000, index === 0)
                  )
                ),
                ...wideCallers.flatMap((caller, callerIndex) =>
                  Array.from({ length: WIDE_RESOURCES }, (_, resourceIndex) =>
                    limitCall(
                      caller,
                      wideResourceName(resourceIndex),
                      minute + 1_000,
                      callerIndex === 0 || callerIndex === WIDE_CALLERS - 1
                    )
                  )
                ),
              ];
          sentLimits = true;
          return [
            ...limits,
            ...rings.flatMap((call) =>
              at(minute, call.rpm, (timestamp) => serviceCall(call, timestamp))
            ),
            ...SERVICE_CALLS.flatMap((call) =>
              at(minute, call.rpm, (timestamp) => serviceCall(call, timestamp))
            ),
            ...DB_CALLS.flatMap((call) =>
              at(minute, call.rpm, (timestamp) => dbCall(call, timestamp))
            ),
            ...PARTNER_CALLERS.flatMap((caller) =>
              PARTNER_RESOURCES.flatMap((partner) =>
                at(minute, partner.rpm * caller.rateScale, (timestamp) =>
                  partnerCall(caller.name, partner, timestamp)
                )
              )
            ),
            ...SHOP_ORDER_PUBLISHERS.flatMap((publisher) =>
              at(minute, publisher.rpm, (timestamp) =>
                publish({
                  producerName: publisher.name,
                  topic: SHOP_ORDERS,
                  consumerName: publisher.name,
                  latencyMs: 30,
                  failurePercent: publisher.failurePercent,
                  timestamp,
                })
              )
            ),
            ...at(minute, FINANCE_ALERTS_RPM, (timestamp) =>
              publish({
                producerName: 'alerter',
                topic: FINANCE_ALERTS,
                consumerName: 'billing',
                latencyMs: 15,
                failurePercent: 0,
                timestamp,
              })
            ),
            ...NOTIFY_TOPICS.flatMap((topic) =>
              at(minute, topic.rpm, (timestamp) =>
                publish({
                  producerName: 'publisher',
                  topic: topic.topic,
                  consumerName: topic.consumer,
                  latencyMs: 10,
                  failurePercent: 0,
                  timestamp,
                })
              )
            ),
          ];
        })
      );
    },
  };
};

export default scenario;
