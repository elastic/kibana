/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fromKeyValues } from '../otlp/values';
import { createSeededRandom } from '../random';
import { ECOMMERCE_SCENARIO } from '../scenarios/ecommerce';
import { ServiceResources, readResourceAttribute } from './service_resources';

const { serviceGraph } = ECOMMERCE_SCENARIO;

const createResources = (seed = 1, environment = 'production'): ServiceResources =>
  new ServiceResources({ serviceGraph, environment, random: createSeededRandom(seed) });

describe('ServiceResources', () => {
  it('describes the pod of a service as an SDK and Kubernetes would', () => {
    const attributes = fromKeyValues(createResources().get('payment').attributes);

    expect(attributes).toMatchObject({
      'service.name': 'payment',
      'service.version': '1.9.4',
      'deployment.environment.name': 'production',
      'telemetry.sdk.language': 'python',
      'k8s.namespace.name': 'shop-payments',
      'k8s.deployment.name': 'payment',
      'os.type': 'linux',
    });
    expect(attributes['k8s.pod.name']).toMatch(/^payment-[a-z0-9]{9}-[a-z0-9]{5}$/);
    expect(attributes['k8s.pod.uid']).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/
    );
    expect(attributes['host.name']).toBe(attributes['k8s.node.name']);
  });

  it('gives the same fleet for the same seed and another for another', () => {
    const pod = (resources: ServiceResources) =>
      readResourceAttribute(resources.get('cart'), 'k8s.pod.name');

    expect(pod(createResources(7))).toBe(pod(createResources(7)));
    expect(pod(createResources(7))).not.toBe(pod(createResources(8)));
  });

  it('keeps one resource per service, keyed by environment and pod', () => {
    const resources = createResources(1, 'staging');
    const cart = resources.get('cart');

    expect(resources.get('cart')).toBe(cart);
    expect(cart.key).toBe(`staging/cart/${readResourceAttribute(cart, 'k8s.pod.name')}`);
  });

  it('lets the caller complete every resource', () => {
    const resources = new ServiceResources({
      serviceGraph,
      environment: 'production',
      random: createSeededRandom(1),
      decorate: ({ key, attributes }) => ({
        key,
        attributes: [...attributes, { key: 'cloud.region', value: { stringValue: 'eu-west-1' } }],
      }),
    });

    expect(readResourceAttribute(resources.get('cart'), 'cloud.region')).toBe('eu-west-1');
    expect(readResourceAttribute(resources.get('unknown'), 'cloud.region')).toBe('eu-west-1');
  });
});
