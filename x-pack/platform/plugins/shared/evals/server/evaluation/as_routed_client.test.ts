/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IClusterClient, KibanaRequest } from '@kbn/core/server';
import { asRoutedClient } from './as_routed_client';

describe('asRoutedClient', () => {
  const request = { spaceId: 'request-space' } as unknown as KibanaRequest;
  const asCurrentUser = { search: jest.fn() };
  const setup = () => {
    const asScoped = jest.fn().mockReturnValue({ asCurrentUser });
    return { asScoped, client: { asScoped } as unknown as IClusterClient };
  };

  it("routes to the request's space when no space id is given", () => {
    const { asScoped, client } = setup();

    expect(asRoutedClient(client, request)).toBe(asCurrentUser);
    expect(asScoped).toHaveBeenCalledWith(request, { projectRouting: 'space' });
  });

  it('routes to an explicit space id, not the request space', () => {
    const { asScoped, client } = setup();

    expect(asRoutedClient(client, request, 'payments')).toBe(asCurrentUser);
    expect(asScoped).toHaveBeenCalledWith(request, {
      projectRouting: 'expression',
      value: '@kibana_space_payments_default',
    });
  });

  it('rejects an explicit space id that is not a valid space id', () => {
    const { client } = setup();

    expect(() => asRoutedClient(client, request, '*,other')).toThrow(/Invalid space id/);
  });
});
