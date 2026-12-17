/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { DashboardRenderer } from '@kbn/dashboard-plugin/public';
import { useApplicationCapabilities, useKibana } from '../../../common/lib/kibana';
import { DashboardEmbedAttachment } from './dashboard_embed_attachment';

jest.mock('../../../common/lib/kibana');
jest.mock('@kbn/dashboard-plugin/public', () => ({
  DashboardRenderer: jest.fn(() => null),
}));
jest.mock('@kbn/agent-builder-dashboards-common', () => ({
  attachmentDataToDashboardState: jest.fn((config) => config),
}));

const mockedDashboardRenderer = DashboardRenderer as unknown as jest.Mock;
const useKibanaMock = useKibana as jest.Mock;
const useApplicationCapabilitiesMock = useApplicationCapabilities as jest.Mock;

const GLOBAL_TIME = { from: 'now-15m', to: 'now' };

const getInitialInput = async () => {
  const { getCreationOptions } = mockedDashboardRenderer.mock.calls.at(-1)[0];
  const options = await getCreationOptions();
  return options.getInitialInput();
};

const renderEmbed = (data: Record<string, unknown>) =>
  render(
    <DashboardEmbedAttachment
      {...({
        attachmentId: 'dashboard-1',
        savedObjectId: 'attachment-1',
        caseData: { id: 'case-1', title: 'Case 1' },
        data,
      } as unknown as React.ComponentProps<typeof DashboardEmbedAttachment>)}
    />
  );

describe('DashboardEmbedAttachment', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useApplicationCapabilitiesMock.mockReturnValue({ dashboard: { crud: true, read: true } });
    useKibanaMock.mockReturnValue({
      services: {
        data: {
          query: { timefilter: { timefilter: { getTime: jest.fn(() => GLOBAL_TIME) } } },
        },
      },
    });
  });

  it('uses the time range override from the attachment', async () => {
    const override = { from: '2026-01-01T00:00:00.000Z', to: '2026-01-02T00:00:00.000Z' };
    renderEmbed({
      config: { title: 'Dashboard', time_range: { from: 'now-7d', to: 'now' } },
      timeRange: override,
    });

    const input = await getInitialInput();
    expect(input.time_range).toEqual(override);
    expect(input).not.toHaveProperty('timeRange');
  });

  it('uses the time range saved with the dashboard when there is no override', async () => {
    renderEmbed({ config: { title: 'Dashboard', time_range: { from: 'now-7d', to: 'now' } } });

    expect((await getInitialInput()).time_range).toEqual({ from: 'now-7d', to: 'now' });
  });

  it('shows a permission callout instead of the dashboard without Dashboards privileges', () => {
    useApplicationCapabilitiesMock.mockReturnValue({ dashboard: { crud: false, read: false } });

    renderEmbed({ config: { title: 'Dashboard' } });

    expect(screen.getByTestId('cases-dashboard-embed-no-privileges')).toBeInTheDocument();
    expect(mockedDashboardRenderer).not.toHaveBeenCalled();
  });

  it('falls back to the global time range when the dashboard has none', async () => {
    renderEmbed({ config: { title: 'Dashboard' } });

    const input = await getInitialInput();
    expect(input.time_range).toEqual(GLOBAL_TIME);
    expect(input.viewMode).toBe('view');
  });
});
