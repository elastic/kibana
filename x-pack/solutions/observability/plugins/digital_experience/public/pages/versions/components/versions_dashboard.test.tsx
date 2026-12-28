/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, render, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import type { DashboardApi, DashboardRendererProps } from '@kbn/dashboard-plugin/public';
import { LOCAL_INDICES } from '../../../../common/indices';
import { useIndices } from '../../../hooks/use_indices';
import { buildVersionsPanels } from '../utils/versions_panels';
import { VersionsDashboard } from './versions_dashboard';

const mockRendererProps = jest.fn();
const mockRendererMounted = jest.fn();

jest.mock('../../../hooks/use_indices');
jest.mock('@kbn/dashboard-plugin/public', () => ({
  DashboardRenderer: (props: DashboardRendererProps) => {
    mockRendererProps(props);
    const { useEffect } = jest.requireActual('react');
    useEffect(() => mockRendererMounted(), []);
    return null;
  },
}));
jest.mock('../utils/versions_panels');

const panels = [{ id: 'versions-overview' }] as unknown as ReturnType<typeof buildVersionsPanels>;

const timeRange = { rangeFrom: 'now-24h', rangeTo: 'now' };

const createApi = () => ({
  setTimeRange: jest.fn(),
  forceRefresh: jest.fn(),
  setViewMode: jest.fn(),
});

const lastProps = (): DashboardRendererProps => mockRendererProps.mock.lastCall?.[0];

type Props = React.ComponentProps<typeof VersionsDashboard>;

const renderDashboard = (props: Partial<Props> = {}) => {
  const element = (override: Partial<Props> = {}) => (
    <EuiProvider>
      <VersionsDashboard
        serviceName="checkout-web"
        environment="production"
        timeRange={timeRange}
        refreshCount={0}
        {...props}
        {...override}
      />
    </EuiProvider>
  );
  const view = render(element());
  return { ...view, update: (override: Partial<Props>) => view.rerender(element(override)) };
};

const publishApi = (api = createApi()) => {
  act(() => lastProps().onApiAvailable?.(api as unknown as DashboardApi, {} as never));
  return api;
};

beforeEach(() => {
  jest.clearAllMocks();
  jest
    .mocked(useIndices)
    .mockReturnValue({ indices: LOCAL_INDICES, isLoading: false, isCrossProjectSearch: false });
  jest.mocked(buildVersionsPanels).mockReturnValue(panels);
});

describe('VersionsDashboard', () => {
  it('starts with the panels of the service and environment, in the time range', async () => {
    renderDashboard();

    expect(buildVersionsPanels).toHaveBeenCalledWith({
      serviceName: 'checkout-web',
      environment: 'production',
      indices: LOCAL_INDICES,
    });
    const { getInitialInput, useControlsIntegration } = await lastProps().getCreationOptions!();
    expect(useControlsIntegration).toBe(false);
    expect(getInitialInput?.()).toEqual({
      panels,
      time_range: { from: 'now-24h', to: 'now' },
      title: 'checkout-web (production) versions',
      description: expect.stringContaining('service.version'),
    });
  });

  it('titles the dashboard after the service alone, and builds the panels for every environment', async () => {
    renderDashboard({ environment: undefined });

    expect(buildVersionsPanels).toHaveBeenCalledWith(expect.objectContaining({ environment: '' }));
    const { getInitialInput } = await lastProps().getCreationOptions!();
    expect(getInitialInput?.()).toMatchObject({ title: 'checkout-web versions' });
  });

  it('hands the dashboard API to the page once available, in view mode, and takes it back on cleanup', () => {
    const onApiChange = jest.fn();
    renderDashboard({ onApiChange });

    const api = publishApi();
    expect(api.setViewMode).toHaveBeenCalledWith('view');
    expect(onApiChange).toHaveBeenLastCalledWith(api);

    act(() => lastProps().onApiCleanup?.());
    expect(onApiChange).toHaveBeenLastCalledWith(undefined);
  });

  it('moves the dashboard to a new time range without mounting it again', () => {
    const { update } = renderDashboard();
    const api = publishApi();

    update({ timeRange: { rangeFrom: 'now-7d', rangeTo: 'now' } });

    expect(api.setTimeRange).toHaveBeenLastCalledWith({ from: 'now-7d', to: 'now' });
    expect(mockRendererMounted).toHaveBeenCalledTimes(1);
  });

  it('mounts the dashboard anew for another environment, whose queries it embeds', () => {
    const { update } = renderDashboard();

    update({ environment: 'staging' });

    expect(mockRendererMounted).toHaveBeenCalledTimes(2);
  });

  it('refreshes the dashboard each time the count goes up', () => {
    const { update } = renderDashboard();
    const api = publishApi();
    expect(api.forceRefresh).not.toHaveBeenCalled();

    update({ refreshCount: 1 });
    expect(api.forceRefresh).toHaveBeenCalledTimes(1);

    update({ refreshCount: 1, timeRange });
    expect(api.forceRefresh).toHaveBeenCalledTimes(1);
  });

  it('builds the panels again for another environment', () => {
    const { update } = renderDashboard();

    update({ environment: 'staging' });

    expect(buildVersionsPanels).toHaveBeenLastCalledWith(
      expect.objectContaining({ environment: 'staging' })
    );
  });

  it('waits for the indices, whose remote clusters the panels read', () => {
    jest
      .mocked(useIndices)
      .mockReturnValue({ indices: LOCAL_INDICES, isLoading: true, isCrossProjectSearch: false });

    renderDashboard();

    expect(mockRendererProps).not.toHaveBeenCalled();
  });

  it('ignores the cleanup of a dashboard that was replaced', () => {
    const onApiChange = jest.fn();
    const { update } = renderDashboard({ onApiChange });
    const staleCleanup = lastProps().onApiCleanup;

    update({ environment: 'staging' });
    const api = publishApi();
    act(() => staleCleanup?.());
    update({ environment: 'staging', refreshCount: 1 });

    expect(onApiChange).toHaveBeenLastCalledWith(api);
    expect(api.forceRefresh).toHaveBeenCalledTimes(1);
  });

  it('says so when the panels cannot be built', () => {
    jest.mocked(buildVersionsPanels).mockImplementation(() => {
      throw new Error('bad query');
    });

    renderDashboard();

    expect(screen.getByTestId('digitalExperienceVersionsDashboardError')).toHaveTextContent(
      'bad query'
    );
    expect(mockRendererProps).not.toHaveBeenCalled();
  });
});
