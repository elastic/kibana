/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { euid, getBuiltInEntityDefinition } from '@kbn/entity-store/common/euid_helpers';
import { useEntityStoreEuidApi } from '@kbn/entity-store/public';
import { useEntityGraphData } from './use_entity_graph_data';
import { useFetchGraphData } from './use_fetch_graph_data';

// Only the EUID API and the request are mocked: the record, identity fields, spec, filter and
// `buildEsQuery` all run for real.
jest.mock('@kbn/entity-store/public', () => ({ useEntityStoreEuidApi: jest.fn() }));
jest.mock('./use_fetch_graph_data');

const mockUseEuidApi = useEntityStoreEuidApi as jest.Mock;
const mockUseFetchGraphData = useFetchGraphData as jest.Mock;

const ENTITY_ID = 'user:alice@local';
const euidApi = { euid, getBuiltInEntityDefinition };
const entityRecord = { user: { name: 'alice' }, host: { id: 'h1' } };
const params = { entityId: ENTITY_ID, entityRecord, start: 'now-30d', end: 'now' };

const requests = () => mockUseFetchGraphData.mock.calls.map(([request]) => request);
const lastRequest = () => requests().at(-1);
const enabledRequests = () => requests().filter(({ options }) => options.enabled);

describe('useEntityGraphData filter chain', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseEuidApi.mockReturnValue(euidApi);
    mockUseFetchGraphData.mockReturnValue({ isLoading: false, isError: false, data: undefined });
  });

  it('builds the actor-or-target identity filter from the record', () => {
    renderHook(() => useEntityGraphData(params));

    const esQuery = JSON.stringify(lastRequest().req.query.esQuery);
    expect(esQuery).toContain('user.name');
    expect(esQuery).toContain('user.target.name');
    expect(esQuery).toContain('alice');
    expect(lastRequest().options.enabled).toBe(true);
  });

  it('requests the entity alone when it has no record, even with the EUID API loaded', () => {
    renderHook(() => useEntityGraphData({ ...params, entityRecord: undefined }));

    expect(lastRequest().options.enabled).toBe(true);
    expect(lastRequest().req.query.esQuery).toBeUndefined();
  });

  it('requests the entity alone when the record has no identity fields', () => {
    renderHook(() => useEntityGraphData({ ...params, entityRecord: { foo: 'bar' } }));

    expect(lastRequest().options.enabled).toBe(true);
    expect(lastRequest().req.query.esQuery).toBeUndefined();
  });

  it('sends exactly one filtered request once the EUID API loads', () => {
    mockUseEuidApi.mockReturnValue(null);
    const { rerender } = renderHook(() => useEntityGraphData(params));

    expect(lastRequest().options.enabled).toBe(false);
    expect(enabledRequests()).toHaveLength(0);

    mockUseEuidApi.mockReturnValue(euidApi);
    rerender();

    expect(enabledRequests()).toHaveLength(1);
    const [request] = enabledRequests();
    expect(JSON.stringify(request.req.query.esQuery)).toContain('user.target.name');
  });
});
