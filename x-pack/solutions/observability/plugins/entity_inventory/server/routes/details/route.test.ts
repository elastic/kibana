/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { AuthzDisabled } from '@kbn/core-security-server';
import { coreMock, httpServerMock } from '@kbn/core/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';
import type { DetailsResponse } from '../../../common';
import { detailsRoute } from './route';

const ENDPOINT = 'POST /internal/entity_inventory/entities/{type}/_details';
const WINDOW = { from: '2026-11-01T09:00:00.000Z', to: '2026-11-01T11:00:00.000Z' };
const CART_API = { 'kubernetes.namespace': 'checkout', 'kubernetes.deployment.name': 'cart-api' };
const VALID = { ...WINDOW, entities: [CART_API] };

const route = detailsRoute[ENDPOINT];

const parseRequest = (body: Record<string, unknown>) =>
  route.params?.safeParse({ path: { type: 'k8s.deployment' }, body });

describe(ENDPOINT, () => {
  it('is an internal route at the _details path', () => {
    expect(route).toMatchObject({ endpoint: ENDPOINT, options: { access: 'internal' } });
  });

  it('delegates authorization to the scoped Elasticsearch client', () => {
    expect(route.security).toStrictEqual({ authz: AuthzDisabled.delegateToESClient });
  });

  it('passes the type, window, entities and an abort signal to the service and returns its response', async () => {
    const detailsResponse: DetailsResponse = {
      timeseries: {},
      truncated: false,
      queries: [],
      probes: [],
      timings: {
        definitionMs: 0,
        planningMs: 0,
        probesMs: 0,
        queriesMs: 0,
        processingMs: 0,
        totalMs: 0,
      },
      unsupportedMetrics: [],
    };
    const details = jest.fn().mockResolvedValue(detailsResponse);
    const getInventoryService = jest.fn().mockResolvedValue({ details });
    const request = httpServerMock.createKibanaRequest();

    const response = await route.handler({
      request,
      response: httpServerMock.createResponseFactory(),
      context: coreMock.createCustomRequestHandlerContext({}),
      logger: loggerMock.create(),
      getInventoryService,
      params: { path: { type: 'k8s.deployment' }, body: VALID },
    });

    expect(getInventoryService).toHaveBeenCalledWith(request);
    expect(details).toHaveBeenCalledWith({
      type: 'k8s.deployment',
      window: WINDOW,
      entities: [CART_API],
      signal: expect.any(AbortSignal),
    });
    expect(response).toBe(detailsResponse);
  });

  it('accepts a valid body', () => {
    const body = {
      ...WINDOW,
      entities: [CART_API, { 'host.id': null, 'host.name': 'web-1', port: 8080, primary: true }],
    };

    expect(parseRequest(body)).toMatchObject({ success: true, data: { body } });
  });

  it('rejects an empty entities array', () => {
    expect(parseRequest({ ...WINDOW, entities: [] })?.success).toBe(false);
  });

  it('accepts 100 entities and rejects 101', () => {
    const entities = (count: number) =>
      Array.from({ length: count }, (_unused, position) => ({
        'kubernetes.namespace': 'checkout',
        'kubernetes.deployment.name': `deployment-${position}`,
      }));

    expect(parseRequest({ ...WINDOW, entities: entities(100) })?.success).toBe(true);
    expect(parseRequest({ ...WINDOW, entities: entities(101) })?.success).toBe(false);
  });

  it('accepts an entity with 8 fields and rejects one with 9', () => {
    const entityWithFields = (count: number) =>
      Object.fromEntries(
        Array.from({ length: count }, (_unused, position) => [`f${position}`, 'a'])
      );

    expect(parseRequest({ ...WINDOW, entities: [entityWithFields(8)] })?.success).toBe(true);
    expect(parseRequest({ ...WINDOW, entities: [entityWithFields(9)] })?.success).toBe(false);
  });

  it('accepts a value of 1024 characters and rejects one of 1025', () => {
    const withName = (name: string) => ({
      ...WINDOW,
      entities: [{ 'kubernetes.deployment.name': name }],
    });

    expect(parseRequest(withName('a'.repeat(1024)))?.success).toBe(true);
    expect(parseRequest(withName('a'.repeat(1025)))?.success).toBe(false);
  });

  it('rejects an empty field name, an over-long field name and an empty value', () => {
    expect(parseRequest({ ...WINDOW, entities: [{ '': 'a' }] })?.success).toBe(false);
    expect(parseRequest({ ...WINDOW, entities: [{ ['a'.repeat(513)]: 'a' }] })?.success).toBe(
      false
    );
    expect(parseRequest({ ...WINDOW, entities: [{ 'kubernetes.namespace': '' }] })?.success).toBe(
      false
    );
  });

  it.each([
    ['an array', ['checkout']],
    ['an object', { name: 'checkout' }],
  ])('rejects a value that is %s', (_label, value) => {
    expect(
      parseRequest({ ...WINDOW, entities: [{ 'kubernetes.namespace': value }] })?.success
    ).toBe(false);
  });

  it('rejects from equal to or after to', () => {
    expect(parseRequest({ ...VALID, from: WINDOW.from, to: WINDOW.from })?.success).toBe(false);
    expect(parseRequest({ ...VALID, from: WINDOW.to, to: WINDOW.from })?.success).toBe(false);
  });

  it('rejects an unknown body key such as limit', () => {
    expect(parseRequest({ ...VALID, limit: 10 })?.success).toBe(false);
  });
});
