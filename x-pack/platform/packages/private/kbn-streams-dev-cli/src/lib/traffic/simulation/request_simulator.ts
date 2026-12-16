/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AttributeValue } from '../otlp/values';
import type { Random } from '../random';
import { randomHex } from '../random';
import type { EntryOperation, InfraDependency, ServiceEdge, TrafficScenario } from '../scenarios';

export type SpanKind = 'internal' | 'server' | 'client' | 'producer' | 'consumer';

/** One operation of a simulated request: a unit of work in one service. */
export interface SimulatedSpan {
  spanId: string;
  parentSpanId?: string;
  /** The service that did the work, and reports the span. */
  service: string;
  name: string;
  kind: SpanKind;
  startMs: number;
  durationMs: number;
  failed: boolean;
  /** Semantic-convention attributes describing the operation. */
  attributes: Record<string, AttributeValue>;
  /** Further attributes the service's metrics of this operation carry. */
  dimensions?: Record<string, string | number | boolean>;
}

/** One user request and everything the application did to answer it. */
export interface SimulatedRequest {
  traceId: string;
  operation: EntryOperation;
  startMs: number;
  durationMs: number;
  failed: boolean;
  /** Every span of the trace, the entry service's server span first. */
  spans: SimulatedSpan[];
}

export interface RequestSimulatorOptions {
  scenario: TrafficScenario;
  /** Share of requests (0 to 1) that fail. */
  errorRate: number;
  random: Random;
}

export type RequestSimulator = (startMs: number) => SimulatedRequest;

/** How a service talks to each kind of infrastructure, in OpenTelemetry's terms. */
const INFRA_OPERATIONS: Readonly<Record<string, { name: string; system: string }>> = {
  postgres: { name: 'SELECT', system: 'postgresql' },
  mysql: { name: 'SELECT', system: 'mysql' },
  mongodb: { name: 'find', system: 'mongodb' },
  elasticsearch: { name: 'search', system: 'elasticsearch' },
  redis: { name: 'GET', system: 'redis' },
  memcached: { name: 'get', system: 'memcached' },
};

/** Requests are frequent where the list starts: the first operation is half of all traffic. */
const pickOperation = (operations: EntryOperation[], random: Random): EntryOperation => {
  const index = Math.floor(-Math.log2(1 - random()));
  return operations[Math.min(index, operations.length - 1)];
};

/** A duration with a long tail, like real latencies: mostly near `typicalMs`, sometimes far over. */
const randomDurationMs = (typicalMs: number, random: Random): number =>
  Number((typicalMs * (0.5 + random() + (random() < 0.05 ? 4 * random() : 0))).toFixed(3));

/**
 * Creates the function that plays one user request through the scenario's service graph.
 * The entry service handles it, calling the downstream service the operation needs; every
 * service on the way uses its infrastructure and calls whatever the graph says it depends
 * on. A failing request fails in the scenario's faulty service when it gets that far, and
 * otherwise in the last service of its call chain; the failure fails every caller back to
 * the user, except across a message queue, where the publisher has long since moved on.
 */
export const createRequestSimulator = ({
  scenario,
  errorRate,
  random,
}: RequestSimulatorOptions): RequestSimulator => {
  const { serviceGraph, entryService, faultyService, entryOperations } = scenario;
  const servicesByName = new Map(serviceGraph.services.map((service) => [service.name, service]));
  const edgesBySource = new Map<string, ServiceEdge[]>();
  for (const edge of serviceGraph.edges) {
    edgesBySource.set(edge.source, [...(edgesBySource.get(edge.source) ?? []), edge]);
  }

  /** The services an operation calls and waits for, in the order they are first reached. */
  const listAwaitedServices = ({ calls }: EntryOperation): string[] => {
    const reached = [entryService];
    const visit = (service: string, onlyCall?: string): void => {
      for (const { target, protocol } of edgesBySource.get(service) ?? []) {
        const wanted = onlyCall === undefined || target === onlyCall;
        if (wanted && protocol !== 'kafka' && !reached.includes(target)) {
          reached.push(target);
          visit(target);
        }
      }
    };
    visit(entryService, calls ?? '');
    return reached;
  };

  /** Where a failing request of each operation goes wrong. */
  const failureOrigins = new Map(
    entryOperations.map((operation) => {
      const awaited = listAwaitedServices(operation);
      return [
        operation,
        awaited.includes(faultyService) ? faultyService : awaited[awaited.length - 1],
      ];
    })
  );

  return (requestStartMs) => {
    const spans: SimulatedSpan[] = [];
    const traceId = randomHex(16, random);
    const operation = pickOperation(entryOperations, random);
    const failingService = random() < errorRate ? failureOrigins.get(operation) : undefined;

    const addSpan = (span: Omit<SimulatedSpan, 'spanId'>): SimulatedSpan => {
      const created = { ...span, spanId: randomHex(8, random) };
      spans.push(created);
      return created;
    };

    const callInfrastructure = (
      service: string,
      dependency: InfraDependency,
      parent: SimulatedSpan,
      startMs: number
    ): number => {
      // Publishing to a queue is traced where the message is sent, in `callService`.
      if (dependency === 'kafka') {
        return 0;
      }
      const { name, system } = INFRA_OPERATIONS[dependency] ?? {
        name: 'query',
        system: dependency,
      };
      const durationMs = randomDurationMs(3, random);
      addSpan({
        parentSpanId: parent.spanId,
        service,
        name: `${name} ${service}`,
        kind: 'client',
        startMs,
        durationMs,
        failed: false,
        attributes: {
          'db.system.name': system,
          'db.operation.name': name,
          'db.namespace': service,
        },
      });
      return durationMs;
    };

    /** Runs a service's part of the request and returns the server (or consumer) span. */
    const handle = (
      service: string,
      incoming: Pick<SimulatedSpan, 'name' | 'kind' | 'attributes'>,
      parentSpanId: string | undefined,
      startMs: number,
      visited: ReadonlySet<string>,
      onlyCall?: string
    ): SimulatedSpan => {
      const span = addSpan({
        ...incoming,
        parentSpanId,
        service,
        startMs,
        durationMs: 0,
        failed: service === failingService && incoming.kind === 'server',
      });

      let elapsedMs = randomDurationMs(4, random);
      for (const dependency of servicesByName.get(service)?.infraDeps ?? []) {
        elapsedMs += callInfrastructure(service, dependency, span, startMs + elapsedMs);
      }

      const edges = (edgesBySource.get(service) ?? []).filter(
        ({ target }) => !visited.has(target) && (onlyCall === undefined || target === onlyCall)
      );
      for (const edge of edges) {
        // A service that has failed, itself or through a call, gives up on the rest.
        if (span.failed) {
          break;
        }
        const call = callService(edge, span, startMs + elapsedMs, new Set([...visited, service]));
        elapsedMs += call.blockedMs;
        span.failed ||= call.failed;
      }

      span.durationMs = Number(elapsedMs.toFixed(3));
      return span;
    };

    /** Follows one edge of the graph: the caller's side and the callee's. */
    const callService = (
      { source, target, protocol }: ServiceEdge,
      parent: SimulatedSpan,
      startMs: number,
      visited: ReadonlySet<string>
    ): { blockedMs: number; failed: boolean } => {
      if (protocol === 'kafka') {
        const destination = `${target}-events`;
        const messaging = {
          'messaging.system': 'kafka',
          'messaging.destination.name': destination,
        };
        const publish = addSpan({
          parentSpanId: parent.spanId,
          service: source,
          name: `send ${destination}`,
          kind: 'producer',
          startMs,
          durationMs: randomDurationMs(2, random),
          failed: false,
          attributes: { ...messaging, 'messaging.operation.type': 'send' },
        });
        // The consumer picks the message up later, and its failure never reaches the sender.
        handle(
          target,
          {
            name: `process ${destination}`,
            kind: 'consumer',
            attributes: { ...messaging, 'messaging.operation.type': 'process' },
          },
          publish.spanId,
          startMs + publish.durationMs + randomDurationMs(20, random),
          visited
        );
        return { blockedMs: publish.durationMs, failed: false };
      }

      const networkMs = randomDurationMs(1, random);
      const attributes: Record<string, string | number> =
        protocol === 'grpc'
          ? { 'rpc.system': 'grpc', 'rpc.service': `${target}.v1.Service`, 'rpc.method': 'Process' }
          : { 'http.request.method': 'POST', 'http.route': `/internal/${target}` };
      const name =
        protocol === 'grpc' ? `${target}.v1.Service/Process` : `POST /internal/${target}`;

      const client = addSpan({
        parentSpanId: parent.spanId,
        service: source,
        name,
        kind: 'client',
        startMs,
        durationMs: 0,
        failed: false,
        attributes: { ...attributes, 'server.address': `${target}.svc.cluster.local` },
      });
      const server = handle(
        target,
        { name, kind: 'server', attributes },
        client.spanId,
        startMs + networkMs,
        visited
      );
      client.durationMs = Number((server.durationMs + 2 * networkMs).toFixed(3));
      client.failed = server.failed;
      addStatus(server, protocol);
      addStatus(client, protocol);
      return { blockedMs: client.durationMs, failed: server.failed };
    };

    const root = handle(
      entryService,
      {
        name: `${operation.method} ${operation.route}`,
        kind: 'server',
        attributes: {
          'http.request.method': operation.method,
          'http.route': operation.route,
          'url.scheme': 'https',
        },
      },
      undefined,
      requestStartMs,
      new Set(),
      // The entry service only calls what this operation needs; `''` matches no service.
      operation.calls ?? ''
    );
    addStatus(root, 'http');

    return {
      traceId,
      operation,
      startMs: requestStartMs,
      durationMs: root.durationMs,
      failed: root.failed,
      spans,
    };
  };
};

/** Records the outcome the way each protocol reports it. */
const addStatus = (span: SimulatedSpan, protocol: ServiceEdge['protocol']): void => {
  if (protocol === 'grpc') {
    span.attributes['rpc.grpc.status_code'] = span.failed ? 13 : 0;
  } else {
    span.attributes['http.response.status_code'] = span.failed ? 500 : 200;
  }
  if (span.failed) {
    span.attributes['error.type'] = protocol === 'grpc' ? 'INTERNAL' : '500';
  }
};
