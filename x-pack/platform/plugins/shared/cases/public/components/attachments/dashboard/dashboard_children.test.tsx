/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { Suspense } from 'react';
import { render, screen } from '@testing-library/react';
import { useApplicationCapabilities } from '../../../common/lib/kibana';
import { DashboardEmbedAttachment } from './dashboard_embed_attachment';
import { DashboardChildren } from './dashboard_children';
import { dashboardViewProps } from './mocks';

jest.mock('../../../common/lib/kibana');
jest.mock('./dashboard_embed_attachment', () => ({
  DashboardEmbedAttachment: jest.fn(() => <div data-test-subj="dashboardEmbed" />),
}));

const useApplicationCapabilitiesMock = useApplicationCapabilities as jest.Mock;

const renderChildren = () =>
  render(
    <Suspense fallback={null}>
      <DashboardChildren
        {...dashboardViewProps}
        data={{ config: { title: 'Dashboard', panels: [] } }}
      />
    </Suspense>
  );

describe('DashboardChildren', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders the dashboard embed with Dashboards privileges', async () => {
    useApplicationCapabilitiesMock.mockReturnValue({ dashboard: { crud: false, read: true } });

    renderChildren();

    expect(await screen.findByTestId('dashboardEmbed')).toBeInTheDocument();
  });

  it('shows a permission callout without loading the embed when Dashboards privileges are missing', () => {
    useApplicationCapabilitiesMock.mockReturnValue({ dashboard: { crud: false, read: false } });

    renderChildren();

    expect(screen.getByTestId('cases-dashboard-embed-no-privileges')).toBeInTheDocument();
    expect(DashboardEmbedAttachment).not.toHaveBeenCalled();
  });
});
