/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { useSpaceId } from '../../../common/hooks/use_space_id';
import { useResolvedLatestEntitiesIndexName } from '../../../common/hooks/use_resolved_latest_entities_index_name';
import { useIsEntityStoreV2Available } from './use_is_entity_store_v2_available';

jest.mock('../../../common/hooks/use_space_id');
jest.mock('../../../common/hooks/use_resolved_latest_entities_index_name');

const mockUseSpaceId = jest.mocked(useSpaceId);
const mockUseResolvedIndexName = useResolvedLatestEntitiesIndexName as jest.Mock;

describe('useIsEntityStoreV2Available', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseSpaceId.mockReturnValue('my-space');
  });

  it('resolves the index name for the current space', () => {
    mockUseResolvedIndexName.mockReturnValue({ data: undefined });

    renderHook(() => useIsEntityStoreV2Available());

    expect(mockUseResolvedIndexName).toHaveBeenCalledWith('my-space');
  });

  it('returns undefined data while the index name is not resolved yet', () => {
    mockUseResolvedIndexName.mockReturnValue({ data: undefined });

    const { result } = renderHook(() => useIsEntityStoreV2Available());

    expect(result.current).toEqual({ data: undefined });
  });

  it('reports the index as existing when an index name was resolved', () => {
    mockUseResolvedIndexName.mockReturnValue({
      data: { indexName: '.entities.v2.latest.my-space-00001' },
    });

    const { result } = renderHook(() => useIsEntityStoreV2Available());

    expect(result.current).toEqual({ data: { indexExists: true } });
  });

  it('reports the index as missing when no index name could be resolved', () => {
    mockUseResolvedIndexName.mockReturnValue({ data: { indexName: null } });

    const { result } = renderHook(() => useIsEntityStoreV2Available());

    expect(result.current).toEqual({ data: { indexExists: false } });
  });

  it('keeps a stable result reference while the resolved data is unchanged', () => {
    const data = { indexName: 'idx' };
    mockUseResolvedIndexName.mockReturnValue({ data });

    const { result, rerender } = renderHook(() => useIsEntityStoreV2Available());
    const first = result.current;
    rerender();

    expect(result.current).toBe(first);
  });
});
