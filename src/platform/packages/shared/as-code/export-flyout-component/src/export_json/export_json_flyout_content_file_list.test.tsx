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
import { renderWithI18n } from '@kbn/test-jest-helpers';

import { ExportJsonFlyoutContent } from './export_json_flyout_content';
import type { ExportJsonFileList, UseConsoleUrl } from './types';

interface Exported {
  objects: Array<{ type: string; id: string; data: object }>;
}

const exported: Exported = {
  objects: [
    { type: 'dashboard', id: 'd1', data: { title: 'Sales' } },
    { type: 'index-pattern', id: 'dv1', data: { name: 'Logs' } },
  ],
};

const toFileList = ({ objects }: Exported): ExportJsonFileList => ({
  files: [
    {
      downloadName: 'Sales.json',
      title: 'Export file',
      typeLabel: 'Export',
      content: '{ "objects": [] }',
      consoleRequest: { method: 'POST', path: 'kbn:/api/dashboards/_import', body: { objects } },
    },
    ...objects.map(({ type, id, data }) => ({
      downloadName: `${type}-${id}.json`,
      title: id,
      typeLabel: type,
      content: JSON.stringify(data),
    })),
  ],
  document: { downloadName: 'Sales.json', content: '{ "objects": [] }' },
});

const renderFlyout = (
  props: Partial<React.ComponentProps<typeof ExportJsonFlyoutContent<Exported>>> = {}
) =>
  renderWithI18n(
    <ExportJsonFlyoutContent<Exported>
      title="Sales"
      objectType="dashboard"
      closeFlyout={jest.fn()}
      dataTestSubjPrefix="test"
      downloadExportJson={jest.fn()}
      getExportJson={() => exported}
      prepareExportJson={async (state) => ({ data: state, warnings: [] })}
      getFileList={toFileList}
      {...props}
    />
  );

const previewValue = () => screen.getByTestId('mockedCodeEditor').getAttribute('data-currentvalue');

describe('ExportJsonFlyoutContent with a file list', () => {
  it('lists the files in the given order and previews the first one', async () => {
    renderFlyout();

    const list = await screen.findByRole('list', { name: 'Files' });
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((item) => item.textContent)
    ).toEqual(['Export fileExport', 'd1dashboard', 'dv1index-pattern']);
    expect(previewValue()).toBe('{ "objects": [] }');
  });

  it('previews the entry the user selects', async () => {
    const user = userEvent.setup();
    renderFlyout();

    await user.click(await screen.findByRole('button', { name: 'dv1' }));

    expect(previewValue()).toBe('{"name":"Logs"}');
    expect(screen.getByRole('button', { name: 'dv1' })).toHaveAttribute('aria-current', 'true');
    expect(
      screen.getByLabelText('dv1', { selector: '[data-test-subj="mockedCodeEditor"]' })
    ).toBeInTheDocument();
  });

  it('downloads an entry under its download name and keeps the flyout open', async () => {
    const user = userEvent.setup();
    const downloadExportJson = jest.fn();
    const closeFlyout = jest.fn();
    renderFlyout({ downloadExportJson, closeFlyout });

    await user.click(
      await screen.findByRole('button', { name: 'Download index-pattern-dv1.json' })
    );

    expect(downloadExportJson).toHaveBeenCalledWith('index-pattern-dv1.json', '{"name":"Logs"}');
    expect(closeFlyout).not.toHaveBeenCalled();
  });

  it('downloads the whole document from the footer and closes the flyout', async () => {
    const user = userEvent.setup();
    const downloadExportJson = jest.fn();
    const closeFlyout = jest.fn();
    renderFlyout({ downloadExportJson, closeFlyout });

    const downloadButton = screen.getByRole('button', { name: 'Download JSON' });
    await waitFor(() => expect(downloadButton).toBeEnabled());
    await user.click(downloadButton);

    expect(downloadExportJson).toHaveBeenCalledWith('Sales.json', '{ "objects": [] }');
    await waitFor(() => expect(closeFlyout).toHaveBeenCalledTimes(1));
  });

  describe('Open in Console', () => {
    const useUrl = jest.fn<ReturnType<UseConsoleUrl>, Parameters<UseConsoleUrl>>(
      () => '/app/dev_tools'
    );
    const openInConsole = { canShow: true, getRequest: jest.fn(), useUrl };
    const consoleLink = () => screen.queryByRole('link', { name: 'Open in Console' });

    beforeEach(() => useUrl.mockClear());

    it("sends the selected file's request", async () => {
      renderFlyout({ openInConsole });

      await waitFor(() => expect(consoleLink()).toHaveAttribute('href', '/app/dev_tools'));
      const request = `POST kbn:/api/dashboards/_import\n${JSON.stringify(
        { objects: exported.objects },
        null,
        2
      )}`;
      const [getLocator] = useUrl.mock.calls[useUrl.mock.calls.length - 1];
      expect(getLocator().params.loadFrom).toBe(
        `data:text/plain,${compressToEncodedURIComponent(request)}`
      );
      expect(openInConsole.getRequest).not.toHaveBeenCalled();
    });

    it('is hidden for a file without a request', async () => {
      const user = userEvent.setup();
      renderFlyout({ openInConsole });

      await user.click(await screen.findByRole('button', { name: 'd1' }));

      expect(consoleLink()).not.toBeInTheDocument();
    });

    it("is hidden when the caller can't show Console", async () => {
      renderFlyout({ openInConsole: { ...openInConsole, canShow: false } });

      await screen.findByRole('list', { name: 'Files' });
      expect(consoleLink()).not.toBeInTheDocument();
    });
  });

  it("shows the caller's banner at the top of the body until it is dismissed", async () => {
    const user = userEvent.setup();
    renderFlyout({
      getFileList: (prepared) => ({
        ...toFileList(prepared),
        renderBanner: ({ onDismiss }) => (
          <button data-test-subj="problems" onClick={onDismiss}>
            Dismiss problems
          </button>
        ),
      }),
    });

    const banner = await screen.findByRole('button', { name: 'Dismiss problems' });
    expect(banner.compareDocumentPosition(screen.getByRole('list', { name: 'Files' }))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );
    await user.click(banner);

    expect(screen.queryByTestId('problems')).not.toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Files' })).toBeInTheDocument();
  });

  it('ignores a list of one file and renders as without a file list', async () => {
    const user = userEvent.setup();
    const downloadExportJson = jest.fn();
    renderFlyout({
      downloadExportJson,
      getFileList: (prepared) => {
        const { files, document } = toFileList(prepared);
        return { files: files.slice(1, 2), document };
      },
    });

    const downloadButton = screen.getByRole('button', { name: 'Download JSON' });
    await waitFor(() => expect(downloadButton).toBeEnabled());
    expect(screen.queryByRole('list', { name: 'Files' })).not.toBeInTheDocument();
    expect(previewValue()).toBe(JSON.stringify(exported, null, 2));

    await user.click(downloadButton);
    expect(downloadExportJson).toHaveBeenCalledWith(
      'Sales.json',
      JSON.stringify(exported, null, 2)
    );
  });
});
