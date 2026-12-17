/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render } from '@testing-library/react';
import type { EuiThemeComputed } from '@elastic/eui';
import { DashboardRenderer } from '@kbn/dashboard-plugin/public';
import { useKibana } from '../../../common/lib/kibana';
import { allCasesPermissions } from '../../../common/mock';
import { basicCase } from '../../../containers/mock';
import type { DashboardAttachmentData } from '../../../../common/types/domain/attachment/dashboard/v2';
import { DashboardEmbedAttachment, type DashboardViewProps } from './dashboard_embed_attachment';

jest.mock('../../../common/lib/kibana');
jest.mock('@kbn/dashboard-plugin/public', () => ({
  DashboardRenderer: jest.fn(() => null),
}));

const mockedDashboardRenderer = DashboardRenderer as unknown as jest.Mock;
const useKibanaMock = useKibana as jest.Mock;

const GLOBAL_TIME = { from: 'now-15m', to: 'now' };

const viewProps: DashboardViewProps = {
  attachmentId: 'dashboard-1',
  savedObjectId: 'attachment-1',
  metadata: { title: 'Dashboard', soType: 'dashboard' },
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

const getInitialInput = async () => {
  const { getCreationOptions } = mockedDashboardRenderer.mock.calls.at(-1)[0];
  const options = await getCreationOptions();
  return options.getInitialInput();
};

const renderEmbed = (data: DashboardAttachmentData) =>
  render(<DashboardEmbedAttachment {...viewProps} data={data} />);

describe('DashboardEmbedAttachment', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useKibanaMock.mockReturnValue({
      services: {
        data: {
          query: { timefilter: { timefilter: { getTime: jest.fn(() => GLOBAL_TIME) } } },
        },
      },
    });
  });

  it('renders the dashboard by its saved object id', () => {
    renderEmbed({ config: { title: 'Dashboard', panels: [] } });

    expect(mockedDashboardRenderer.mock.calls.at(-1)[0].savedObjectId).toBe('dashboard-1');
  });

  it('uses the time range override from the attachment', async () => {
    const override = { from: '2026-01-01T00:00:00.000Z', to: '2026-01-02T00:00:00.000Z' };
    renderEmbed({
      config: { title: 'Dashboard', panels: [], time_range: { from: 'now-7d', to: 'now' } },
      timeRange: override,
    });

    const input = await getInitialInput();
    expect(input.time_range).toEqual(override);
    expect(input).not.toHaveProperty('timeRange');
  });

  it('uses the time range saved with the dashboard when there is no override', async () => {
    renderEmbed({
      config: { title: 'Dashboard', panels: [], time_range: { from: 'now-7d', to: 'now' } },
    });

    expect((await getInitialInput()).time_range).toEqual({ from: 'now-7d', to: 'now' });
  });

  it('falls back to the global time range when the dashboard has none', async () => {
    renderEmbed({ config: { title: 'Dashboard', panels: [] } });

    const input = await getInitialInput();
    expect(input.time_range).toEqual(GLOBAL_TIME);
    expect(input.viewMode).toBe('view');
  });
});
