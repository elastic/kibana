/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';

import '@kbn/code-editor-mock/jest_helper';
import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { compressToEncodedURIComponent } from 'lz-string';
import type { ExportReferencedObjectsResponse } from '@kbn/saved-objects-management-plugin/common';
import { renderWithI18n } from '@kbn/test-jest-helpers';

import { DashboardExportJsonFlyout } from './dashboard_export_json_flyout';

const EXPORT_RESPONSE: ExportReferencedObjectsResponse = {
  objects: [
    { type: 'vega', id: 'v1', data: { title: 'Map of logs' } },
    { type: 'index-pattern', id: 'dv2', data: { name: 'Metrics', title: '' } },
    { type: 'lens', id: 'l1', data: { title: 'Bytes' } },
    { type: 'dashboard', id: 'linked', data: { title: 'Linked' } },
    { type: 'index-pattern', id: 'dv1', data: { index_pattern: 'logs-*' } },
    { type: 'tag', id: 't1', data: { name: 'Prod' } },
    { type: 'search', id: 's1', data: { title: 'Errors' } },
    { type: 'links', id: 'k1', data: { title: '' } },
    { type: 'markdown', id: 'm1', data: { title: 'Notes' } },
    { type: 'dashboard', id: 'sales', data: { title: 'Sales', panels: [] } },
  ],
  problems: [
    {
      type: 'index-pattern',
      id: 'dv3',
      reason: 'not_found',
      message: 'Not found',
      roots: ['sales'],
    },
  ],
  api_paths: {
    dashboard: '/api/dashboards',
    'index-pattern': '/api/data_views',
    lens: '/api/visualizations',
    links: '/api/links',
    markdown: '/api/markdown',
    search: '/api/discover_sessions',
    tag: '/api/tags',
    vega: '/api/vega',
  },
  type_labels: {
    dashboard: { singular: 'Dashboard', plural: 'Dashboards' },
    'index-pattern': { singular: 'Data view', plural: 'Data views' },
    lens: { singular: 'Visualization', plural: 'Visualizations' },
    links: { singular: 'Links', plural: 'Links' },
    markdown: { singular: 'Markdown', plural: 'Markdown' },
    search: { singular: 'Discover session', plural: 'Discover sessions' },
    tag: { singular: 'Tag', plural: 'Tags' },
    vega: { singular: 'Vega', plural: 'Vega' },
  },
};

const ON_SCREEN_STATE = { title: 'Draft', panels: [] };

// Shaped like core's HttpFetchError, which `isHttpFetchError` recognizes.
const httpError = (status: number, message: string) =>
  Object.assign(new Error(message), {
    name: 'HttpFetchError',
    request: new Request('http://localhost/api/dashboards/_export'),
    response: new Response(null, { status }),
    body: { message },
  });

const useUrl = jest.fn((_getLocator: () => { params: { loadFrom: string } }) => '/app/dev_tools');

const renderFlyout = ({
  dashboardIds = ['sales'],
  hasUnsavedChanges = false,
  exportDashboards = jest.fn().mockResolvedValue(EXPORT_RESPONSE),
  sanitizeDashboard = jest.fn(async (state: object) => ({ data: state, warnings: [] })),
  downloadExportJson = jest.fn(),
}: {
  dashboardIds?: string[];
  hasUnsavedChanges?: boolean;
  exportDashboards?: jest.Mock;
  sanitizeDashboard?: jest.Mock;
  downloadExportJson?: jest.Mock;
} = {}) => {
  renderWithI18n(
    <DashboardExportJsonFlyout
      title="Sales"
      dashboardIds={dashboardIds}
      hasUnsavedChanges={hasUnsavedChanges}
      getExportJson={() => ON_SCREEN_STATE}
      sanitizeDashboard={sanitizeDashboard}
      exportDashboards={exportDashboards}
      downloadExportJson={downloadExportJson}
      closeFlyout={jest.fn()}
      canOpenInConsole={true}
      useConsoleUrl={useUrl}
    />
  );
  return { exportDashboards, sanitizeDashboard, downloadExportJson };
};

const previewValue = () => screen.getByTestId('mockedCodeEditor').getAttribute('data-currentvalue');

const lastConsoleRequest = () => {
  const [getLocator] = useUrl.mock.calls[useUrl.mock.calls.length - 1];
  return getLocator().params.loadFrom;
};

const toConsoleData = (request: string) =>
  `data:text/plain,${compressToEncodedURIComponent(request)}`;

describe('DashboardExportJsonFlyout', () => {
  beforeEach(() => useUrl.mockClear());

  it('lists the Export file, the dashboard, then referenced objects grouped by type', async () => {
    const { exportDashboards } = renderFlyout();

    const list = await screen.findByRole('list', { name: 'Files' });
    expect(exportDashboards).toHaveBeenCalledWith(['sales']);
    const rows = within(list)
      .getAllByRole('button')
      .filter((button) => button.getAttribute('aria-current') !== null)
      .map((button) => button.textContent);
    expect(rows).toEqual([
      'Sales.json',
      'Sales',
      'logs-*',
      'Metrics',
      'Prod',
      'Bytes',
      'Errors',
      'k1',
      'Notes',
      'Map of logs',
      'Linked',
    ]);
    expect(
      within(list)
        .getAllByRole('heading')
        .map((heading) => heading.textContent)
    ).toEqual([
      'Data views (2)',
      'Tags (1)',
      'Visualizations (1)',
      'Discover sessions (1)',
      'Links (1)',
      'Markdown (1)',
      'Vega (1)',
      'Dashboards (1)',
    ]);
    expect(within(list).queryAllByRole('checkbox')).toHaveLength(0);
  });

  it('shows type labels, not saved object types, on the badges', async () => {
    renderFlyout();

    const list = await screen.findByRole('list', { name: 'Files' });
    expect(within(list).getAllByText('Data view')).toHaveLength(2);
    expect(within(list).queryByText('index-pattern')).not.toBeInTheDocument();
  });

  it('previews the Export file first, without the API paths or labels', async () => {
    renderFlyout();

    await screen.findByRole('list', { name: 'Files' });
    const { objects, problems } = EXPORT_RESPONSE;
    expect(previewValue()).toBe(JSON.stringify({ objects, problems }, null, 2));
    expect(screen.getByRole('button', { name: 'Sales.json' })).toHaveAttribute(
      'aria-current',
      'true'
    );
  });

  it('downloads the Export file from the footer under the dashboard title', async () => {
    const user = userEvent.setup();
    const { downloadExportJson } = renderFlyout();

    await screen.findByRole('list', { name: 'Files' });
    await user.click(screen.getByRole('button', { name: 'Download JSON' }));

    const { objects, problems } = EXPORT_RESPONSE;
    expect(downloadExportJson).toHaveBeenCalledWith(
      'Sales.json',
      JSON.stringify({ objects, problems }, null, 2)
    );
  });

  it('opens the Export file in Console as an import without a mode', async () => {
    renderFlyout();

    await screen.findByRole('list', { name: 'Files' });
    await waitFor(() =>
      expect(lastConsoleRequest()).toBe(
        toConsoleData(
          `POST kbn:/api/dashboards/_import\n${JSON.stringify(
            { objects: EXPORT_RESPONSE.objects },
            null,
            2
          )}`
        )
      )
    );
  });

  it('downloads an object body as <type>-<id>.json and opens it in Console as a PUT', async () => {
    const user = userEvent.setup();
    const { downloadExportJson } = renderFlyout();

    await user.click(await screen.findByRole('button', { name: 'logs-*' }));
    const body = JSON.stringify({ index_pattern: 'logs-*' }, null, 2);
    expect(previewValue()).toBe(body);
    await waitFor(() =>
      expect(lastConsoleRequest()).toBe(toConsoleData(`PUT kbn:/api/data_views/dv1\n${body}`))
    );

    await user.click(screen.getByRole('button', { name: 'Download index-pattern-dv1.json' }));
    expect(downloadExportJson).toHaveBeenCalledWith('index-pattern-dv1.json', body);
  });

  it('names a several-root Export file export.json', async () => {
    const user = userEvent.setup();
    const { downloadExportJson } = renderFlyout({ dashboardIds: ['sales', 'linked'] });

    const list = await screen.findByRole('list', { name: 'Files' });
    expect(within(list).getByRole('button', { name: 'export.json' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Download JSON' }));
    expect(downloadExportJson).toHaveBeenCalledWith('export.json', expect.any(String));
  });

  it('shows problems by root dashboard and type label in a dismissible banner', async () => {
    const user = userEvent.setup();
    renderFlyout();

    const banner = await screen.findByTestId('dashboardExportJsonProblems');
    await user.click(within(banner).getByRole('button', { name: 'Show details' }));
    expect(within(banner).getByRole('heading', { name: 'Sales' })).toBeInTheDocument();
    expect(within(banner).getByText('Data view dv3: Not found')).toBeInTheDocument();

    await user.click(within(banner).getByRole('button', { name: 'Dismiss this callout' }));
    expect(screen.queryByTestId('dashboardExportJsonProblems')).not.toBeInTheDocument();
  });

  it("says unsaved changes aren't included when the dashboard has unsaved edits", async () => {
    const user = userEvent.setup();
    renderFlyout({ hasUnsavedChanges: true });

    const banner = await screen.findByTestId('dashboardExportJsonProblems');
    await user.click(within(banner).getByRole('button', { name: 'Show details' }));
    expect(
      within(banner).getByText(
        "This export uses the saved dashboard. Your unsaved changes aren't included."
      )
    ).toBeInTheDocument();
  });

  it('shows no banner without problems or unsaved edits', async () => {
    renderFlyout({
      exportDashboards: jest.fn().mockResolvedValue({ ...EXPORT_RESPONSE, problems: [] }),
    });

    await screen.findByRole('list', { name: 'Files' });
    expect(screen.queryByTestId('dashboardExportJsonProblems')).not.toBeInTheDocument();
  });

  it('shows the single on-screen file with a notice when the dashboard was never saved', async () => {
    const { exportDashboards, sanitizeDashboard } = renderFlyout({ dashboardIds: [] });

    await waitFor(() => expect(previewValue()).toBe(JSON.stringify(ON_SCREEN_STATE, null, 2)));
    expect(sanitizeDashboard).toHaveBeenCalledWith(ON_SCREEN_STATE);
    expect(exportDashboards).not.toHaveBeenCalled();
    expect(screen.queryByRole('list', { name: 'Files' })).not.toBeInTheDocument();
    expect(screen.getByText('Save the dashboard first')).toBeInTheDocument();
    await waitFor(() =>
      expect(lastConsoleRequest()).toBe(
        toConsoleData(`POST kbn:/api/dashboards\n${JSON.stringify(ON_SCREEN_STATE, null, 2)}`)
      )
    );
  });

  it('shows the technical preview badge', async () => {
    renderFlyout();

    expect(await screen.findByText('TECHNICAL PREVIEW')).toBeInTheDocument();
  });

  it("shows the server's message for a 4xx", async () => {
    renderFlyout({
      exportDashboards: jest.fn().mockRejectedValue(httpError(404, 'Saved object not found')),
    });

    expect(await screen.findByText('Error: Saved object not found')).toBeInTheDocument();
  });

  it("hides the server's message for a 5xx", async () => {
    renderFlyout({
      exportDashboards: jest.fn().mockRejectedValue(httpError(500, 'Internal stack trace')),
    });

    expect(
      await screen.findByText(
        'Error: Something went wrong. Try again, or check the Kibana server logs.'
      )
    ).toBeInTheDocument();
    expect(screen.queryByText(/Internal stack trace/)).not.toBeInTheDocument();
  });
});
