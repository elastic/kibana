/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { useEntityStoreEuidApi } from '@kbn/entity-store/public';
import { getEntitySourceFieldsFromRecord } from '@kbn/cloud-security-posture-common/constants';
import { getEntityFilterFromSourceFields } from '../components/graph_investigation/entity_timeline_filters';
import { useEntityGraphData } from './use_entity_graph_data';
import { useFetchGraphData } from './use_fetch_graph_data';

jest.mock('@kbn/entity-store/public');
jest.mock('@kbn/cloud-security-posture-common/constants', () => ({
  getEntitySourceFieldsFromRecord: jest.fn(),
}));
jest.mock('./use_fetch_graph_data');
jest.mock('../components/graph_investigation/entity_timeline_filters');

const mockUseEuidApi = useEntityStoreEuidApi as jest.Mock;
const mockUseFetchGraphData = useFetchGraphData as jest.Mock;
const mockGetSourceFields = getEntitySourceFieldsFromRecord as jest.Mock;
const mockGetEntityFilter = getEntityFilterFromSourceFields as jest.Mock;

const ENTITY_ID = 'user:alice@local';
const euidApi = { euid: {}, getBuiltInEntityDefinition: jest.fn() };
const entityRecord = { user: { name: 'alice' }, host: { id: 'h1' } };
const sourceFields = { 'user.name': 'alice', 'host.id': 'h1' };
const params = { entityId: ENTITY_ID, entityRecord, start: 'now-30d', end: 'now' };
const entityFilter = {
  meta: { alias: null, disabled: false, negate: false },
  query: { term: { 'user.name': 'alice' } },
};
const hookResult = { isLoading: false, isError: false, data: { nodes: [], edges: [] } };

const lastRequest = () => mockUseFetchGraphData.mock.calls.at(-1)?.[0];

describe('useEntityGraphData', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseEuidApi.mockReturnValue(euidApi);
    mockGetSourceFields.mockReturnValue(sourceFields);
    mockGetEntityFilter.mockReturnValue(entityFilter);
    mockUseFetchGraphData.mockReturnValue(hookResult);
  });

  it('requests the entity and its events in a single request', () => {
    renderHook(() => useEntityGraphData(params));

    expect(mockUseFetchGraphData).toHaveBeenCalledTimes(1);
    expect(lastRequest().req.query).toEqual({
      entityIds: [{ id: ENTITY_ID, isOrigin: true }],
      start: 'now-30d',
      end: 'now',
      esQuery: { bool: expect.objectContaining({ filter: [expect.anything()] }) },
    });
    expect(lastRequest().options).toEqual({ enabled: true, refetchOnWindowFocus: false });
  });

  it("builds the filter from the entity's identity fields", () => {
    renderHook(() => useEntityGraphData(params));

    expect(mockGetSourceFields).toHaveBeenCalledWith({
      entityId: ENTITY_ID,
      record: entityRecord,
      euidApi,
    });
    expect(mockGetEntityFilter).toHaveBeenCalledWith(ENTITY_ID, sourceFields, '', euidApi);
  });

  it('returns what the request returns', () => {
    const { result } = renderHook(() => useEntityGraphData(params));

    expect(result.current).toBe(hookResult);
  });

  it('does not send the request before the EUID API has loaded', () => {
    mockUseEuidApi.mockReturnValue(null);

    renderHook(() => useEntityGraphData(params));

    expect(lastRequest().options.enabled).toBe(false);
    expect(lastRequest().req.query.esQuery).toBeUndefined();
  });

  it('requests the entity alone when it has no record', () => {
    mockUseEuidApi.mockReturnValue(null);

    renderHook(() => useEntityGraphData({ ...params, entityRecord: undefined }));

    expect(lastRequest().options.enabled).toBe(true);
    expect(lastRequest().req.query.esQuery).toBeUndefined();
  });

  it('requests the entity alone when no filter can be built for it', () => {
    mockGetEntityFilter.mockReturnValue(undefined);

    renderHook(() => useEntityGraphData(params));

    expect(lastRequest().options.enabled).toBe(true);
    expect(lastRequest().req.query.esQuery).toBeUndefined();
  });

  it('is disabled when enabled is false', () => {
    renderHook(() => useEntityGraphData({ ...params, enabled: false }));

    expect(lastRequest().options.enabled).toBe(false);
  });
});
