/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** The language a service is written in, which decides what its log lines look like. */
export type ServiceRuntime = 'node' | 'go' | 'java' | 'python';

/** Infrastructure a service uses itself: its databases, caches and message queue. */
export type InfraDependency =
  | 'postgres'
  | 'mysql'
  | 'mongodb'
  | 'elasticsearch'
  | 'redis'
  | 'memcached'
  | 'kafka';

/** One service of the application. */
export interface ServiceNode {
  name: string;
  runtime: ServiceRuntime;
  version: string;
  /** The Kubernetes namespace its pods run in. */
  namespace: string;
  infraDeps: InfraDependency[];
  /** What the service logs when it has handled a request, and when it could not. */
  messages: { success: string[]; error: string[] };
}

/** A call from one service to another; over `kafka` the caller does not wait for the answer. */
export interface ServiceEdge {
  source: string;
  target: string;
  protocol: 'http' | 'grpc' | 'kafka';
}

/** The services of an application and who calls whom. */
export interface ServiceGraph {
  services: ServiceNode[];
  edges: ServiceEdge[];
}

/** Something users ask the application to do: the root of a trace. */
export interface EntryOperation {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  /** The route template, such as `/products/{id}`. */
  route: string;
  /**
   * The downstream service this operation needs. Unset means the entry service answers
   * from its own infrastructure.
   */
  calls?: string;
}

/**
 * The record the application keeps of a finished request: what a business system writes to
 * Elasticsearch with the bulk API, apart from its telemetry.
 */
export interface BusinessEvent {
  /** What the document is about, such as `order`. Prefixes its fields: `order.id`. */
  entity: string;
  /** The entry operation (by route) that produces one. */
  route: string;
  /** `<entity>.status` of a request that succeeded; one is picked at random. */
  successStatuses: string[];
  /** `<entity>.status` of a request that failed. */
  failureStatus: string;
  /** The index named in the bulk action. It must start with `logs-`, `metrics-` or `traces-`. */
  index: string;
}

/** A fictional application whose telemetry the traffic generator emits. */
export interface TrafficScenario {
  id: string;
  description: string;
  /** Services, the runtimes they are written in, what they depend on and who calls whom. */
  serviceGraph: ServiceGraph;
  /** The service user requests enter through. */
  entryService: string;
  /**
   * The service that breaks when an error rate is asked for. It sits downstream, so its
   * failures surface as errors in every service on the path back to the user.
   */
  faultyService: string;
  /** What users do, most frequent first. */
  entryOperations: EntryOperation[];
  businessEvent: BusinessEvent;
}
