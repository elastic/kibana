/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook, waitFor } from '@testing-library/react';
import { useEcsFieldNames } from './use_ecs_field_names';

const mockLoadEcs = jest.fn();

jest.mock('@elastic/ecs', () => {
  mockLoadEcs();
  return {
    EcsFlat: {
      'client.ip': { type: 'ip' },
      'user.id': { type: 'keyword' },
      // Extraction keeps only string values, so fields of these types are not suggested.
      'destination.port': { type: 'long' },
      'process.pid': { type: 'long' },
      'event.sequence': { type: 'long' },
      'tls.established': { type: 'boolean' },
      'host.geo.location': { type: 'geo_point' },
      labels: { type: 'object' },
      'process.io': { type: 'flattened' },
      'threat.indicator.nested': { type: 'nested' },
      'host.cpu.usage': { type: 'scaled_float' },
    },
  };
});

// The tests run in order, because the hook keeps the loaded names for the life of the module.
describe('useEcsFieldNames', () => {
  it('does not load the ECS fields before load is called', () => {
    const { result } = renderHook(() => useEcsFieldNames());

    expect(mockLoadEcs).not.toHaveBeenCalled();
    expect(result.current.ecsFieldNames).toEqual([]);
    expect(result.current.isLoading).toBe(false);
  });

  it('returns only the ECS field names that can hold a string after load is called', async () => {
    const { result } = renderHook(() => useEcsFieldNames());

    act(() => result.current.load());

    expect(result.current.isLoading).toBe(true);
    await waitFor(() => expect(result.current.ecsFieldNames).toEqual(['client.ip', 'user.id']));
    expect(result.current.isLoading).toBe(false);
    expect(mockLoadEcs).toHaveBeenCalledTimes(1);
  });

  it('loads the ECS fields once for all components', async () => {
    const second = renderHook(() => useEcsFieldNames());
    act(() => second.result.current.load());
    await waitFor(() => expect(second.result.current.ecsFieldNames).toHaveLength(2));

    expect(mockLoadEcs).toHaveBeenCalledTimes(1);
  });
});
