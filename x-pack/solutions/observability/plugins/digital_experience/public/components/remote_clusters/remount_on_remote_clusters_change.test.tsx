/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect } from 'react';
import { render } from '@testing-library/react';
import { LOCAL_INDICES, resolveIndices } from '../../../common/indices';
import { RemountOnRemoteClustersChange } from './remount_on_remote_clusters_change';

const mockUseIndices = jest.fn();
jest.mock('../../hooks/use_indices', () => ({ useIndices: () => mockUseIndices() }));

const onMount = jest.fn();
function Child() {
  useEffect(() => {
    onMount();
  }, []);
  return <div data-test-subj="child" />;
}

const renderBoundary = () =>
  render(
    <RemountOnRemoteClustersChange>
      <Child />
    </RemountOnRemoteClustersChange>
  );

beforeEach(() => {
  jest.clearAllMocks();
});

describe('RemountOnRemoteClustersChange', () => {
  it('does not mount again when the settings are first read, whatever they select', () => {
    mockUseIndices.mockReturnValue({ indices: LOCAL_INDICES, isLoading: true });
    const { rerender } = renderBoundary();

    mockUseIndices.mockReturnValue({ indices: resolveIndices(['eu-west']), isLoading: false });
    rerender(
      <RemountOnRemoteClustersChange>
        <Child />
      </RemountOnRemoteClustersChange>
    );

    expect(onMount).toHaveBeenCalledTimes(1);
  });

  it('mounts again when the clusters change after they were read', () => {
    mockUseIndices.mockReturnValue({ indices: LOCAL_INDICES, isLoading: false });
    const { rerender } = renderBoundary();

    mockUseIndices.mockReturnValue({ indices: resolveIndices(['eu-west']), isLoading: false });
    rerender(
      <RemountOnRemoteClustersChange>
        <Child />
      </RemountOnRemoteClustersChange>
    );

    expect(onMount).toHaveBeenCalledTimes(2);
  });

  it('keeps the children while the settings are read again to the same clusters', () => {
    mockUseIndices.mockReturnValue({ indices: resolveIndices(['eu-west']), isLoading: false });
    const { rerender } = renderBoundary();

    mockUseIndices.mockReturnValue({ indices: resolveIndices(['eu-west']), isLoading: true });
    rerender(
      <RemountOnRemoteClustersChange>
        <Child />
      </RemountOnRemoteClustersChange>
    );
    mockUseIndices.mockReturnValue({ indices: resolveIndices(['eu-west']), isLoading: false });
    rerender(
      <RemountOnRemoteClustersChange>
        <Child />
      </RemountOnRemoteClustersChange>
    );

    expect(onMount).toHaveBeenCalledTimes(1);
  });
});
