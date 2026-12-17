/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { Suspense } from 'react';
import { render, screen } from '@testing-library/react';
import type { EuiThemeComputed } from '@elastic/eui';
import { useApplicationCapabilities } from '../../../common/lib/kibana';
import { allCasesPermissions } from '../../../common/mock';
import { basicCase } from '../../../containers/mock';
import { DashboardEmbedAttachment, type DashboardViewProps } from './dashboard_embed_attachment';
import { DashboardChildren } from './dashboard_children';

jest.mock('../../../common/lib/kibana');
jest.mock('./dashboard_embed_attachment', () => ({
  DashboardEmbedAttachment: jest.fn(() => <div data-test-subj="dashboardEmbed" />),
}));

const useApplicationCapabilitiesMock = useApplicationCapabilities as jest.Mock;

const viewProps: DashboardViewProps = {
  attachmentId: 'dashboard-1',
  savedObjectId: 'attachment-1',
  metadata: { title: 'Dashboard', soType: 'dashboard' },
  data: { config: { title: 'Dashboard', panels: [] } },
  createdBy: { username: 'elastic', fullName: null, email: null, profileUid: undefined },
  version: '1',
  caseData: { title: basicCase.title, id: basicCase.id },
  permissions: allCasesPermissions(),
  rowContext: {
    appId: 'cases',
    manageMarkdownEditIds: [],
    selectedOutlineCommentId: '',
    loadingCommentIds: [],
    euiTheme: {} as EuiThemeComputed<{}>,
  },
};

const renderChildren = () =>
  render(
    <Suspense fallback={null}>
      <DashboardChildren {...viewProps} />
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
