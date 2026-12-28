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

import { getSampleDashboardState } from '../../../../../mocks';
import { sanitizeDashboard } from '../sanitize_dashboard';
import { DashboardExportJsonFlyout } from './dashboard_export_json_flyout';

jest.mock('../sanitize_dashboard', () => ({
  sanitizeDashboard: jest.fn(async (state: object) => ({ data: state, warnings: [] })),
}));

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

const ON_SCREEN_STATE = getSampleDashboardState({ title: 'Draft' });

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
  title = 'Sales',
  dashboardIds = ['sales'],
  hasUnsavedChanges = false,
  exportDashboards = jest.fn().mockResolvedValue(EXPORT_RESPONSE),
  downloadExportJson = jest.fn(),
}: {
  title?: string;
  dashboardIds?: string[];
  hasUnsavedChanges?: boolean;
  exportDashboards?: jest.Mock;
  downloadExportJson?: jest.Mock;
} = {}) => {
  renderWithI18n(
    <DashboardExportJsonFlyout
      title={title}
      dashboardIds={dashboardIds}
      hasUnsavedChanges={hasUnsavedChanges}
      neverSaved={dashboardIds.length === 0 ? { getExportJson: () => ON_SCREEN_STATE } : undefined}
      exportDashboards={exportDashboards}
      downloadExportJson={downloadExportJson}
      closeFlyout={jest.fn()}
      canOpenInConsole={true}
      useConsoleUrl={useUrl}
    />
  );
  return { exportDashboards, downloadExportJson };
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
  });

  it('gives every referenced object a checked checkbox, but not the Export file or the root', async () => {
    renderFlyout();

    const list = await screen.findByRole('list', { name: 'Files' });
    const rowCheckboxes = within(list).getAllByRole('checkbox', { name: /^Include / });
    expect(rowCheckboxes.map((checkbox) => checkbox.getAttribute('aria-label'))).toEqual([
      'Include logs-* in export',
      'Include Metrics in export',
      'Include Prod in export',
      'Include Bytes in export',
      'Include Errors in export',
      'Include k1 in export',
      'Include Notes in export',
      'Include Map of logs in export',
      'Include Linked in export',
    ]);
    rowCheckboxes.forEach((checkbox) => expect(checkbox).toBeChecked());
    expect(within(list).getByRole('checkbox', { name: 'Data views (2)' })).toBeChecked();
    expect(screen.queryByRole('checkbox', { name: 'Include Sales in export' })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: 'Include Sales.json in export' })).toBeNull();
  });

  describe('choosing what to export', () => {
    // What the server returns for a selection: everything but the excluded objects, and no problems for them.
    const filterResponse = (exclude: ReadonlyArray<{ type: string; id: string }> = []) => {
      const isExcluded = ({ type, id }: { type: string; id: string }) =>
        exclude.some((excluded) => excluded.type === type && excluded.id === id);
      return {
        ...EXPORT_RESPONSE,
        objects: EXPORT_RESPONSE.objects.filter((object) => !isExcluded(object)),
        problems: EXPORT_RESPONSE.problems.filter((problem) => !isExcluded(problem)),
      };
    };
    const exportDashboardsFiltering = () =>
      jest.fn(async (_ids: string[], exclude?: Array<{ type: string; id: string }>) =>
        filterResponse(exclude)
      );
    const exportFileOf = (response: ExportReferencedObjectsResponse) =>
      JSON.stringify({ objects: response.objects, problems: response.problems }, null, 2);

    it('dims and badges an excluded object, keeps it previewable, and leaves what it points to checked', async () => {
      const user = userEvent.setup();
      renderFlyout({ exportDashboards: exportDashboardsFiltering() });

      await user.click(await screen.findByRole('checkbox', { name: 'Include Bytes in export' }));

      expect(screen.getByRole('checkbox', { name: 'Include Bytes in export' })).not.toBeChecked();
      expect(screen.getByRole('checkbox', { name: 'Include logs-* in export' })).toBeChecked();
      expect(screen.getByRole('checkbox', { name: 'Include Metrics in export' })).toBeChecked();
      expect(screen.getAllByText('Excluded')).toHaveLength(1);

      await user.click(screen.getByRole('button', { name: 'Preview Bytes' }));
      expect(previewValue()).toBe(JSON.stringify({ title: 'Bytes' }, null, 2));
      expect(screen.getByRole('checkbox', { name: 'Include Bytes in export' })).not.toBeChecked();
    });

    it('sends the exclusions once the selection settles, and the Export file, download and Console follow that response', async () => {
      const user = userEvent.setup();
      const exportDashboards = exportDashboardsFiltering();
      const { downloadExportJson } = renderFlyout({ exportDashboards });

      await user.click(await screen.findByRole('checkbox', { name: 'Include logs-* in export' }));
      await user.click(screen.getByRole('checkbox', { name: 'Include Bytes in export' }));

      const exclude = [
        { type: 'index-pattern', id: 'dv1' },
        { type: 'lens', id: 'l1' },
      ];
      await waitFor(() => expect(exportDashboards).toHaveBeenCalledTimes(2));
      expect(exportDashboards).toHaveBeenLastCalledWith(['sales'], exclude);

      const filtered = filterResponse(exclude);
      await waitFor(() => expect(previewValue()).toBe(exportFileOf(filtered)));
      expect(previewValue()).not.toContain('api_paths');
      expect(previewValue()).not.toContain('type_labels');
      await waitFor(() =>
        expect(lastConsoleRequest()).toBe(
          toConsoleData(
            `POST kbn:/api/dashboards/_import\n${JSON.stringify(
              { objects: filtered.objects },
              null,
              2
            )}`
          )
        )
      );

      await user.click(screen.getByRole('button', { name: 'Download JSON' }));
      expect(downloadExportJson).toHaveBeenCalledWith('Sales.json', exportFileOf(filtered));
    });

    it('shows the Export file and the download loading until the filtered response arrives', async () => {
      const user = userEvent.setup();
      let resolveFiltered: (response: ExportReferencedObjectsResponse) => void = () => {};
      const exportDashboards = jest.fn((_ids: string[], exclude?: unknown[]) =>
        exclude
          ? new Promise<ExportReferencedObjectsResponse>((resolve) => (resolveFiltered = resolve))
          : Promise.resolve(EXPORT_RESPONSE)
      );
      const { downloadExportJson } = renderFlyout({ exportDashboards });

      await user.click(await screen.findByRole('checkbox', { name: 'Include Prod in export' }));

      expect(screen.getByRole('button', { name: /Download JSON/ })).toBeDisabled();
      expect(screen.queryByTestId('mockedCodeEditor')).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /Download JSON/ }));
      expect(downloadExportJson).not.toHaveBeenCalled();

      await waitFor(() => expect(exportDashboards).toHaveBeenCalledTimes(2));
      const filtered = filterResponse([{ type: 'tag', id: 't1' }]);
      resolveFiltered(filtered);
      await waitFor(() => expect(previewValue()).toBe(exportFileOf(filtered)));
      expect(screen.getByRole('button', { name: 'Download JSON' })).toBeEnabled();
    });

    it('excludes and includes a whole type with select-all, which is mixed when the type is partly excluded', async () => {
      const user = userEvent.setup();
      const exportDashboards = exportDashboardsFiltering();
      renderFlyout({ exportDashboards });

      const selectAll = await screen.findByRole('checkbox', { name: 'Data views (2)' });
      await user.click(screen.getByRole('checkbox', { name: 'Include Metrics in export' }));
      expect(selectAll).toHaveProperty('indeterminate', true);

      await user.click(selectAll);
      expect(selectAll).toBeChecked();
      expect(screen.getByRole('checkbox', { name: 'Include Metrics in export' })).toBeChecked();

      await user.click(selectAll);
      expect(selectAll).not.toBeChecked();
      expect(screen.getByRole('checkbox', { name: 'Include logs-* in export' })).not.toBeChecked();
      expect(screen.getByRole('checkbox', { name: 'Include Metrics in export' })).not.toBeChecked();
      await waitFor(() =>
        expect(exportDashboards).toHaveBeenLastCalledWith(
          ['sales'],
          expect.arrayContaining([
            { type: 'index-pattern', id: 'dv1' },
            { type: 'index-pattern', id: 'dv2' },
          ])
        )
      );
    });

    it('exports the dashboard alone when every referenced object is excluded', async () => {
      const user = userEvent.setup();
      const exportDashboards = exportDashboardsFiltering();
      const { downloadExportJson } = renderFlyout({ exportDashboards });

      await screen.findByRole('list', { name: 'Files' });
      for (const selectAll of screen.getAllByRole('checkbox', { name: / \(\d+\)$/ })) {
        await user.click(selectAll);
      }

      await waitFor(() => expect(exportDashboards).toHaveBeenCalledTimes(2));
      const [, exclude] = exportDashboards.mock.calls[1];
      const dashboardAlone = filterResponse(exclude);
      expect(dashboardAlone.objects).toEqual([
        { type: 'dashboard', id: 'sales', data: { title: 'Sales', panels: [] } },
      ]);
      await waitFor(() => expect(previewValue()).toBe(exportFileOf(dashboardAlone)));
      await user.click(screen.getByRole('button', { name: 'Download JSON' }));
      expect(downloadExportJson).toHaveBeenCalledWith('Sales.json', exportFileOf(dashboardAlone));
    });

    it('retries a failed filtered export without changing the selection', async () => {
      const user = userEvent.setup();
      const exportDashboards = jest
        .fn()
        .mockResolvedValueOnce(EXPORT_RESPONSE)
        .mockRejectedValueOnce(httpError(500, 'Internal stack trace'))
        .mockImplementation(async (_ids: string[], exclude?: Array<{ type: string; id: string }>) =>
          filterResponse(exclude)
        );
      renderFlyout({ exportDashboards });

      await user.click(await screen.findByRole('checkbox', { name: 'Include Prod in export' }));
      const callout = await screen.findByTestId('dashboardExportJsonFilterError');
      await user.click(within(callout).getByRole('button', { name: 'Retry' }));

      const filtered = filterResponse([{ type: 'tag', id: 't1' }]);
      await waitFor(() => expect(previewValue()).toBe(exportFileOf(filtered)));
      expect(exportDashboards).toHaveBeenCalledTimes(3);
      expect(screen.queryByTestId('dashboardExportJsonFilterError')).not.toBeInTheDocument();
      expect(screen.getByRole('checkbox', { name: 'Include Prod in export' })).not.toBeChecked();
    });

    it('shows the problems of the filtered response in the banner', async () => {
      const user = userEvent.setup();
      renderFlyout({
        exportDashboards: jest.fn(async (_ids: string[], exclude?: unknown[]) =>
          exclude ? { ...EXPORT_RESPONSE, problems: [] } : EXPORT_RESPONSE
        ),
      });

      expect(await screen.findByTestId('dashboardExportJsonProblems')).toBeInTheDocument();
      await user.click(screen.getByRole('checkbox', { name: 'Include Prod in export' }));
      await waitFor(() =>
        expect(screen.queryByTestId('dashboardExportJsonProblems')).not.toBeInTheDocument()
      );
    });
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
    expect(screen.getByRole('button', { name: 'Preview Sales.json' })).toHaveAttribute(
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

    await user.click(await screen.findByRole('button', { name: 'Preview logs-*' }));
    const body = JSON.stringify({ index_pattern: 'logs-*' }, null, 2);
    expect(previewValue()).toBe(body);
    await waitFor(() =>
      expect(lastConsoleRequest()).toBe(toConsoleData(`PUT kbn:/api/data_views/dv1\n${body}`))
    );

    await user.click(screen.getByRole('button', { name: 'Download index-pattern-dv1.json' }));
    expect(downloadExportJson).toHaveBeenCalledWith('index-pattern-dv1.json', body);
  });

  it('names the Export file after the title, as GA Export → JSON sanitizes it', async () => {
    const user = userEvent.setup();
    const { downloadExportJson } = renderFlyout({ title: ' Q1: sales/costs ' });

    const list = await screen.findByRole('list', { name: 'Files' });
    expect(
      within(list).getByRole('button', { name: 'Preview Q1_ sales_costs.json' })
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Download JSON' }));
    expect(downloadExportJson).toHaveBeenCalledWith('Q1_ sales_costs.json', expect.any(String));
  });

  it('keeps the Export file and an object apart when they share a download name', async () => {
    const user = userEvent.setup();
    renderFlyout({ title: 'lens-l1' });

    const list = await screen.findByRole('list', { name: 'Files' });
    const { objects, problems } = EXPORT_RESPONSE;
    expect(previewValue()).toBe(JSON.stringify({ objects, problems }, null, 2));

    await user.click(within(list).getByRole('button', { name: 'Preview Bytes' }));
    expect(previewValue()).toBe(JSON.stringify({ title: 'Bytes' }, null, 2));
    expect(within(list).getByRole('button', { name: 'Preview Bytes' })).toHaveAttribute(
      'aria-current',
      'true'
    );
    expect(within(list).getByRole('button', { name: 'Preview lens-l1.json' })).toHaveAttribute(
      'aria-current',
      'false'
    );
  });

  it('lists several roots without checkboxes, under the Export file the title names', async () => {
    const user = userEvent.setup();
    const { downloadExportJson } = renderFlyout({
      title: 'export',
      dashboardIds: ['sales', 'linked'],
    });

    const list = await screen.findByRole('list', { name: 'Files' });
    expect(within(list).getByRole('button', { name: 'Preview export.json' })).toBeInTheDocument();
    // Every selected dashboard is a root, so none of them can be left out.
    expect(within(list).queryByRole('checkbox', { name: 'Include Sales in export' })).toBeNull();
    expect(within(list).queryByRole('checkbox', { name: 'Include Linked in export' })).toBeNull();
    expect(within(list).queryByRole('heading', { name: 'Dashboards (1)' })).toBeNull();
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
    const { exportDashboards } = renderFlyout({ dashboardIds: [] });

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
