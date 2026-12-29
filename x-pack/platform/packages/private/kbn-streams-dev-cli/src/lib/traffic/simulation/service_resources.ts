/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { OtlpKeyValue } from '../otlp/values';
import { fromAnyValue, toKeyValues } from '../otlp/values';
import type { Random } from '../random';
import { pickOne, randomHex } from '../random';
import type { ServiceGraph, ServiceNode, ServiceRuntime } from '../scenarios';

/** The emitter of one service's telemetry: its OpenTelemetry resource. */
export interface ServiceResource {
  /** Stable identity, used to group items of one emitter into one request. */
  key: string;
  attributes: OtlpKeyValue[];
}

/** Reads an attribute of a resource, such as `k8s.pod.name`, as text. */
export const readResourceAttribute = (
  { attributes }: ServiceResource,
  key: string
): string | undefined => {
  const attribute = attributes.find((candidate) => candidate.key === key);
  const value = attribute ? fromAnyValue(attribute.value) : null;
  // Only scalars: a list or a map has no place in a label.
  return value === null || typeof value === 'object' ? undefined : String(value);
};

/** `telemetry.sdk.language` values of the OpenTelemetry SDKs. */
const SDK_LANGUAGES: Readonly<Record<ServiceRuntime, string>> = {
  go: 'go',
  java: 'java',
  node: 'nodejs',
  python: 'python',
};

const NODES_PER_CLUSTER = 3;
const POD_SUFFIX_ALPHABET = 'bcdfghjklmnpqrstvwxz2456789';

/** A suffix as Kubernetes generates them for ReplicaSets and pods. */
const randomPodSuffix = (length: number, random: Random): string =>
  Array.from({ length }, () => pickOne([...POD_SUFFIX_ALPHABET], random)).join('');

const randomUuid = (random: Random): string => {
  const hex = randomHex(16, random);
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `4${hex.slice(13, 16)}`,
    `a${hex.slice(17, 20)}`,
    hex.slice(20),
  ].join('-');
};

export interface ServiceResourcesOptions {
  serviceGraph: ServiceGraph;
  /** `deployment.environment.name` of every emitter, such as `production`. */
  environment: string;
  /** Decides the names of the pods and nodes; the same sequence gives the same fleet. */
  random: Random;
  /** Completes each resource, for instance with custom resource fields. */
  decorate?: (resource: ServiceResource) => ServiceResource;
}

/**
 * The pod each service of one deployment runs in, described the way an OpenTelemetry SDK
 * and the Kubernetes attributes processor describe it. An SDK attaches one resource to every
 * signal it exports, so a service's logs, metrics and traces all name the same pod and node.
 */
export class ServiceResources {
  private readonly byService: Map<string, ServiceResource>;

  constructor(private readonly options: ServiceResourcesOptions) {
    const { serviceGraph, environment, random } = options;
    const nodes = Array.from(
      { length: NODES_PER_CLUSTER },
      () => `${environment}-pool-${randomPodSuffix(4, random)}`
    );
    this.byService = new Map(
      serviceGraph.services.map((service) => [
        service.name,
        this.describe(service, pickOne(nodes, random)),
      ])
    );
  }

  /** The resource of a service; a minimal one for a service the graph does not have. */
  public get(service: string): ServiceResource {
    const { environment, decorate = (resource) => resource } = this.options;
    return (
      this.byService.get(service) ??
      decorate({
        key: `${environment}/${service}`,
        attributes: toKeyValues({
          'service.name': service,
          'deployment.environment.name': environment,
        }),
      })
    );
  }

  private describe(
    { name, version, namespace, runtime }: ServiceNode,
    node: string
  ): ServiceResource {
    const { environment, random, decorate = (resource) => resource } = this.options;
    const pod = `${name}-${randomPodSuffix(9, random)}-${randomPodSuffix(5, random)}`;
    const podUid = randomUuid(random);
    return decorate({
      // One resource per pod per environment, like one SDK instance each.
      key: `${environment}/${name}/${pod}`,
      attributes: toKeyValues({
        'service.name': name,
        'service.version': version,
        'service.instance.id': podUid,
        'deployment.environment.name': environment,
        'telemetry.sdk.name': 'opentelemetry',
        'telemetry.sdk.language': SDK_LANGUAGES[runtime],
        'k8s.namespace.name': namespace,
        'k8s.deployment.name': name,
        'k8s.pod.name': pod,
        'k8s.pod.uid': podUid,
        'k8s.container.name': name,
        'k8s.node.name': node,
        'container.id': randomHex(32, random),
        'host.name': node,
        'os.type': 'linux',
      }),
    });
  }
}
