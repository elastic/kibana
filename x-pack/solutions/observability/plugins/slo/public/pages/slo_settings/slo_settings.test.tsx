/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fireEvent, screen } from '@testing-library/react';
import type { GetSLOGlobalSettingsResponse } from '@kbn/slo-schema';
import React from 'react';
import { useKibana } from '../../hooks/use_kibana';
import { render } from '../../utils/test_helper';
import { useGetGlobalSettings } from './hooks/use_get_global_settings';
import { SloSettingsPage } from './slo_settings';

const mockHistoryPush = jest.fn();

jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useHistory: () => ({ push: mockHistoryPush }),
  Redirect: ({ to }: { to: string }) => <div data-test-subj="redirect">{to}</div>,
}));

jest.mock('@kbn/observability-shared-plugin/public', () => ({
  ...jest.requireActual('@kbn/observability-shared-plugin/public'),
  useBreadcrumbs: jest.fn(),
}));
jest.mock('../../hooks/use_kibana');
jest.mock('./hooks/use_get_global_settings');
jest.mock('./settings_form', () => ({
  SettingsForm: () => <div data-test-subj="spaceSettingsForm" />,
}));
jest.mock('./components/global_settings_form', () => ({
  GlobalSettingsForm: ({ onRefresh }: { onRefresh: () => void }) => (
    <button data-test-subj="globalSettingsForm" onClick={onRefresh} />
  ),
}));

const useKibanaMock = useKibana as jest.Mock;
const useGetGlobalSettingsMock = useGetGlobalSettings as jest.Mock;
const mockRefetch = jest.fn();

const globalSettings: GetSLOGlobalSettingsResponse = {
  sliRetention: {
    enabled: false,
    periodDays: 365,
    updatedAt: null,
    effective: { enabled: false, periodDays: 365, source: 'default' },
  },
  sliIndexRounding: { rounding: 'monthly', source: 'default', updatedAt: null, schedule: null },
};

const mockGlobalSettings = ({
  data,
  isLoading = false,
}: {
  data?: GetSLOGlobalSettingsResponse;
  isLoading?: boolean;
}) =>
  useGetGlobalSettingsMock.mockReturnValue({
    data,
    isLoading,
    isError: !data && !isLoading,
    isFetching: false,
    refetch: mockRefetch,
  });

describe('SloSettingsPage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useKibanaMock.mockReturnValue({
      services: {
        http: { basePath: { prepend: (path: string) => path } },
        serverless: undefined,
        inspector: { open: jest.fn() },
        uiSettings: { get: () => false },
        docLinks: { links: { observability: { slo: 'dummy_link' } } },
      },
    });
  });

  describe('when the user can read the global settings', () => {
    beforeEach(() => {
      mockGlobalSettings({ data: globalSettings });
    });

    it('renders the Space and Global tabs with the Space form selected', () => {
      render(<SloSettingsPage tab="space" />);

      expect(screen.getByTestId('sloSettingsTabSpace')).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByTestId('sloSettingsTabGlobal')).toHaveAttribute('aria-selected', 'false');
      expect(screen.getByTestId('spaceSettingsForm')).toBeInTheDocument();
      expect(screen.queryByTestId('globalSettingsForm')).not.toBeInTheDocument();
    });

    it('navigates to the global settings when the Global tab is clicked', () => {
      render(<SloSettingsPage tab="space" />);

      fireEvent.click(screen.getByTestId('sloSettingsTabGlobal'));

      expect(mockHistoryPush).toHaveBeenCalledWith('/settings/global');
    });

    it('navigates to the space settings when the Space tab is clicked', () => {
      render(<SloSettingsPage tab="global" />);

      fireEvent.click(screen.getByTestId('sloSettingsTabSpace'));

      expect(mockHistoryPush).toHaveBeenCalledWith('/settings');
    });

    it('renders the global settings form on the Global tab', () => {
      render(<SloSettingsPage tab="global" />);

      expect(screen.getByTestId('sloSettingsTabGlobal')).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByTestId('globalSettingsForm')).toBeInTheDocument();
      expect(screen.queryByTestId('spaceSettingsForm')).not.toBeInTheDocument();
    });

    it('refetches the global settings when the form asks for a refresh', () => {
      render(<SloSettingsPage tab="global" />);

      fireEvent.click(screen.getByTestId('globalSettingsForm'));

      expect(mockRefetch).toHaveBeenCalledTimes(1);
    });
  });

  it('keeps the global settings form when a refetch fails with cached data', () => {
    useGetGlobalSettingsMock.mockReturnValue({
      data: globalSettings,
      isLoading: false,
      isError: true,
      isFetching: false,
      refetch: mockRefetch,
    });

    render(<SloSettingsPage tab="global" />);

    expect(screen.getByTestId('globalSettingsForm')).toBeInTheDocument();
    expect(screen.queryByTestId('redirect')).not.toBeInTheDocument();
  });

  describe('when the global settings request fails', () => {
    beforeEach(() => {
      mockGlobalSettings({});
    });

    it('hides the tabs and renders the Space form', () => {
      render(<SloSettingsPage tab="space" />);

      expect(screen.queryByTestId('sloSettingsTabSpace')).not.toBeInTheDocument();
      expect(screen.queryByTestId('sloSettingsTabGlobal')).not.toBeInTheDocument();
      expect(screen.getByTestId('spaceSettingsForm')).toBeInTheDocument();
    });

    it('redirects the Global tab to the space settings', () => {
      render(<SloSettingsPage tab="global" />);

      expect(screen.getByTestId('redirect')).toHaveTextContent('/settings');
      expect(screen.queryByTestId('globalSettingsForm')).not.toBeInTheDocument();
    });
  });

  it('renders a loading state on the Global tab while the request is pending', () => {
    mockGlobalSettings({ isLoading: true });

    render(<SloSettingsPage tab="global" />);

    expect(screen.getByTestId('sloGlobalSettingsLoading')).toBeInTheDocument();
    expect(screen.queryByTestId('globalSettingsForm')).not.toBeInTheDocument();
  });
});
