/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook, act } from '@testing-library/react';
import { toMountPoint } from '@kbn/react-kibana-mount';
import { useSaveToLibrary } from './use_save_to_library';
import { useKibana } from '../../lib/kibana';
import { useIsNativeDashboardsEnabled } from '../../../dashboards/native';
import { kpiHostMetricLensAttributes } from './lens_attributes/hosts/kpi_host_metric';

jest.mock('../../lib/kibana', () => ({
  useKibana: jest.fn(),
}));

jest.mock('./use_redirect_to_dashboard_from_lens', () => ({
  useRedirectToDashboardFromLens: jest.fn().mockReturnValue({
    redirectTo: jest.fn(),
    getEditOrCreateDashboardPath: jest.fn().mockReturnValue('mockDashboardPath'),
  }),
}));

jest.mock('../link_to', () => ({
  useGetSecuritySolutionUrl: jest.fn(),
}));

jest.mock('../../../dashboards/native', () => ({
  useIsNativeDashboardsEnabled: jest.fn().mockReturnValue(false),
}));

jest.mock('@kbn/react-kibana-mount', () => ({
  toMountPoint: jest.fn().mockReturnValue(jest.fn()),
}));

const mockUseKibana = useKibana as jest.Mock;

describe('useSaveToLibrary hook', () => {
  const mockStartServices = {
    application: { capabilities: { visualize_v2: { save: true } } },
    lens: { SaveModalComponent: jest.fn() },
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockUseKibana.mockReturnValue({ services: mockStartServices });
  });

  it('should open the save visualization flyout when openSaveVisualizationFlyout is called', () => {
    const { result } = renderHook(() =>
      useSaveToLibrary({ attributes: kpiHostMetricLensAttributes })
    );

    act(() => {
      result.current.openSaveVisualizationFlyout();
    });

    expect(toMountPoint).toHaveBeenCalled();
  });

  it('returns to Security after adding to a dashboard', () => {
    const { result } = renderHook(() =>
      useSaveToLibrary({ attributes: kpiHostMetricLensAttributes })
    );

    act(() => {
      result.current.openSaveVisualizationFlyout();
    });

    const [[modal]] = (toMountPoint as jest.Mock).mock.calls;
    expect(modal.props).toEqual(
      expect.objectContaining({
        originatingApp: 'securitySolutionUI',
        getOriginatingPath: expect.any(Function),
      })
    );
  });

  it('stays in the native Dashboards app after adding to a dashboard with native dashboards', () => {
    (useIsNativeDashboardsEnabled as jest.Mock).mockReturnValueOnce(true);
    const { result } = renderHook(() =>
      useSaveToLibrary({ attributes: kpiHostMetricLensAttributes })
    );

    act(() => {
      result.current.openSaveVisualizationFlyout();
    });

    const [[modal]] = (toMountPoint as jest.Mock).mock.calls;
    expect(modal.props.originatingApp).toBeUndefined();
    expect(modal.props.getOriginatingPath).toBeUndefined();
  });

  it('should disable visualizations if user cannot save', () => {
    const noSaveCapabilities = {
      ...mockStartServices,
      application: { capabilities: { visualize_v2: { save: false } } },
    };
    mockUseKibana.mockReturnValue({ services: noSaveCapabilities });

    const { result } = renderHook(() =>
      useSaveToLibrary({ attributes: kpiHostMetricLensAttributes })
    );
    expect(result.current.disableVisualizations).toBe(true);
  });

  it('should disable visualizations if attributes are missing', () => {
    mockUseKibana.mockReturnValue({ services: mockStartServices });
    const { result } = renderHook(() => useSaveToLibrary({ attributes: null }));
    expect(result.current.disableVisualizations).toBe(true);
  });

  it('should enable visualizations if user can save and attributes are present', () => {
    const { result } = renderHook(() =>
      useSaveToLibrary({ attributes: kpiHostMetricLensAttributes })
    );
    expect(result.current.disableVisualizations).toBe(false);
  });
});
