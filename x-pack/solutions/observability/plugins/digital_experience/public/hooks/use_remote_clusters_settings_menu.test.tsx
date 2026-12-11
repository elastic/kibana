/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { LOCAL_INDICES } from '../../common/indices';
import { useIndices, useInvalidateIndices } from './use_indices';
import { useKibanaServices } from './use_kibana_services';
import { useRemoteClustersSettingsMenu } from './use_remote_clusters_settings_menu';

jest.mock('./use_indices');
jest.mock('./use_kibana_services');

const setup = ({
  capabilities,
  isCrossProjectSearch = false,
}: {
  capabilities: Record<string, boolean>;
  isCrossProjectSearch?: boolean;
}) => {
  jest.mocked(useKibanaServices).mockReturnValue({
    application: { capabilities: { digital_experience: capabilities } },
    notifications: { toasts: { addSuccess: jest.fn() } },
  } as unknown as ReturnType<typeof useKibanaServices>);
  jest.mocked(useIndices).mockReturnValue({
    indices: LOCAL_INDICES,
    isLoading: false,
    isCrossProjectSearch,
  });
  jest.mocked(useInvalidateIndices).mockReturnValue(jest.fn());
  return renderHook(() => useRemoteClustersSettingsMenu()).result.current;
};

describe('useRemoteClustersSettingsMenu', () => {
  it('has a menu item for who has the remote clusters sub-feature privilege', () => {
    expect(setup({ capabilities: { show: true, manageRemoteClusters: true } }).menuItem).toEqual(
      expect.objectContaining({ id: 'remoteClustersSettings' })
    );
  });

  it('has none for who can save views but has the privilege taken off', () => {
    expect(setup({ capabilities: { show: true, save: true } }).menuItem).toBeUndefined();
  });

  it('has none for who can only read', () => {
    expect(setup({ capabilities: { show: true } }).menuItem).toBeUndefined();
  });

  it('has none under cross-project search, where the settings choose nothing', () => {
    expect(
      setup({
        capabilities: { show: true, manageRemoteClusters: true },
        isCrossProjectSearch: true,
      }).menuItem
    ).toBeUndefined();
  });
});
