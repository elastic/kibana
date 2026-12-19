/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useCallback, useState } from 'react';

import '@kbn/code-editor-mock/jest_helper';
import { screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { renderWithI18n } from '@kbn/test-jest-helpers';

import { ExportJsonFlyoutContent } from './export_json_flyout_content';
import type { ExportJsonFile, ExportJsonFileList } from './types';

interface Exported {
  files: ExportJsonFile[];
}

const file = (title: string, overrides: Partial<ExportJsonFile> = {}): ExportJsonFile => ({
  downloadName: `${title}.json`,
  title,
  typeLabel: 'Type',
  content: `{ "title": "${title}" }`,
  ...overrides,
});

const exportFile = file('Export file', { typeLabel: 'Export' });
const dashboard = file('Sales', { typeLabel: 'Dashboard' });

const renderFlyout = (
  fileList: Omit<ExportJsonFileList, 'document'>,
  document: ExportJsonFileList['document'] = {
    downloadName: 'Sales.json',
    content: exportFile.content,
  }
) =>
  renderWithI18n(
    <ExportJsonFlyoutContent<Exported>
      title="Sales"
      objectType="dashboard"
      closeFlyout={jest.fn()}
      dataTestSubjPrefix="test"
      downloadExportJson={jest.fn()}
      getExportJson={() => ({ files: [...fileList.files] })}
      prepareExportJson={async (state) => ({ data: state, warnings: [] })}
      getFileList={() => ({ ...fileList, document })}
    />
  );

const previewValue = () => screen.getByTestId('mockedCodeEditor').getAttribute('data-currentvalue');

describe('ExportJsonFlyoutContent with grouped files', () => {
  it('lists the ungrouped files first, then each group under a header with its count', async () => {
    renderFlyout({
      files: [
        file('logs-*', { groupId: 'dataViews' }),
        exportFile,
        file('prod', { groupId: 'tags' }),
        dashboard,
        file('metrics-*', { groupId: 'dataViews' }),
      ],
      groups: [
        { id: 'dataViews', label: 'Data views' },
        { id: 'empty', label: 'Links' },
        { id: 'tags', label: 'Tags' },
      ],
    });

    const list = await screen.findByRole('list', { name: 'Files' });
    const topLevelItems = within(list)
      .getAllByRole('listitem')
      .filter((item) => item.parentElement === list);
    expect(topLevelItems.map((item) => item.textContent)).toEqual([
      'Export fileExport',
      'SalesDashboard',
      'Data views (2)logs-*Typemetrics-*Type',
      'Tags (1)prodType',
    ]);
    expect(
      within(screen.getByRole('list', { name: 'Data views (2)' }))
        .getAllByRole('listitem')
        .map((item) => item.textContent)
    ).toEqual(['logs-*Type', 'metrics-*Type']);
    expect(previewValue()).toBe(exportFile.content);
  });

  it('shows the loading state on a pending preview and the footer download', async () => {
    const user = userEvent.setup();
    renderFlyout(
      { files: [{ ...exportFile, isLoading: true }, dashboard] },
      { downloadName: 'Sales.json', content: exportFile.content, isLoading: true }
    );

    await screen.findByRole('list', { name: 'Files' });
    expect(screen.getByTestId('testExportSourceLoading')).toBeInTheDocument();
    expect(screen.queryByTestId('mockedCodeEditor')).not.toBeInTheDocument();
    expect(screen.getByTestId('generateReportButton')).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Sales' }));
    expect(previewValue()).toBe(dashboard.content);
    expect(screen.getByTestId('generateReportButton')).toBeDisabled();
  });

  describe('with include checkboxes', () => {
    const referenced = [
      file('logs-*', { groupId: 'dataViews' }),
      file('metrics-*', { groupId: 'dataViews' }),
      file('prod', { groupId: 'tags' }),
    ];
    const groups = [
      { id: 'dataViews', label: 'Data views' },
      { id: 'tags', label: 'Tags' },
    ];

    /** A caller that owns the included state, as a real caller does. */
    const ControlledFlyout = ({
      onIncludedChange,
    }: {
      onIncludedChange: jest.Mock<void, [readonly string[], boolean]>;
    }) => {
      const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set());
      const getFileList = useCallback(
        (): ExportJsonFileList => ({
          files: [
            exportFile,
            dashboard,
            ...referenced.map((referencedFile) => ({
              ...referencedFile,
              isIncluded: !excluded.has(referencedFile.downloadName),
            })),
          ],
          groups,
          document: { downloadName: 'Sales.json', content: exportFile.content },
          onIncludedChange: (downloadNames, isIncluded) => {
            onIncludedChange(downloadNames, isIncluded);
            setExcluded((current) => {
              const next = new Set(current);
              downloadNames.forEach((name) => (isIncluded ? next.delete(name) : next.add(name)));
              return next;
            });
          },
        }),
        [excluded, onIncludedChange]
      );
      return (
        <ExportJsonFlyoutContent<Exported>
          title="Sales"
          objectType="dashboard"
          closeFlyout={jest.fn()}
          dataTestSubjPrefix="test"
          downloadExportJson={jest.fn()}
          getExportJson={getExportJson}
          prepareExportJson={async (state) => ({ data: state, warnings: [] })}
          getFileList={getFileList}
        />
      );
    };
    const getExportJson = () => ({ files: referenced });

    const renderControlled = () => {
      const onIncludedChange = jest.fn<void, [readonly string[], boolean]>();
      renderWithI18n(<ControlledFlyout onIncludedChange={onIncludedChange} />);
      return { onIncludedChange, user: userEvent.setup() };
    };

    it('gives each row a preview control and a separately labelled include checkbox', async () => {
      const { onIncludedChange, user } = renderControlled();

      const include = await screen.findByRole('checkbox', { name: 'Include logs-* in export' });
      expect(include).toBeChecked();
      expect(screen.getByRole('button', { name: 'Preview logs-*' })).toBeInTheDocument();
      expect(screen.queryByRole('checkbox', { name: /Include Sales/ })).not.toBeInTheDocument();
      expect(
        screen.queryByRole('checkbox', { name: /Include Export file/ })
      ).not.toBeInTheDocument();

      await user.click(include);

      expect(onIncludedChange).toHaveBeenCalledWith(['logs-*.json'], false);
      expect(include).not.toBeChecked();
      expect(previewValue()).toBe(exportFile.content);
    });

    it('toggles a whole group from its header, which is mixed when the group is partly included', async () => {
      const { onIncludedChange, user } = renderControlled();

      const selectAll = await screen.findByRole('checkbox', { name: 'Data views (2)' });
      expect(selectAll).toBeChecked();

      await user.click(selectAll);
      expect(onIncludedChange).toHaveBeenLastCalledWith(['logs-*.json', 'metrics-*.json'], false);
      expect(selectAll).not.toBeChecked();
      expect(screen.getByRole('checkbox', { name: 'Include logs-* in export' })).not.toBeChecked();
      expect(screen.getByRole('checkbox', { name: 'Include prod in export' })).toBeChecked();

      await user.click(screen.getByRole('checkbox', { name: 'Include metrics-* in export' }));
      expect(selectAll).toBePartiallyChecked();

      await user.click(selectAll);
      expect(onIncludedChange).toHaveBeenLastCalledWith(['logs-*.json', 'metrics-*.json'], true);
      expect(selectAll).toBeChecked();
      expect(previewValue()).toBe(exportFile.content);
    });

    it('marks an excluded file, which can still be previewed without changing its checkbox', async () => {
      const { onIncludedChange, user } = renderControlled();
      const row = async () =>
        (await screen.findByRole('button', { name: 'Preview logs-*' })).closest(
          'li'
        ) as HTMLElement;

      expect(within(await row()).queryByText('Excluded')).not.toBeInTheDocument();
      await user.click(screen.getByRole('checkbox', { name: 'Include logs-* in export' }));
      expect(within(await row()).getByText('Excluded')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Preview logs-*' }));

      expect(previewValue()).toBe('{ "title": "logs-*" }');
      expect(screen.getByRole('button', { name: 'Preview logs-*' })).toHaveAttribute(
        'aria-current',
        'true'
      );
      expect(screen.getByRole('checkbox', { name: 'Include logs-* in export' })).not.toBeChecked();
      expect(onIncludedChange).toHaveBeenCalledTimes(1);
    });

    it('is keyboard operable: Space toggles the focused checkbox, Enter previews the focused row', async () => {
      const { onIncludedChange, user } = renderControlled();

      (await screen.findByRole('checkbox', { name: 'Include prod in export' })).focus();
      await user.keyboard(' ');
      expect(onIncludedChange).toHaveBeenCalledWith(['prod.json'], false);

      await user.tab();
      expect(screen.getByRole('button', { name: 'Preview prod' })).toHaveFocus();
      await user.keyboard('{Enter}');
      expect(previewValue()).toBe('{ "title": "prod" }');
      expect(onIncludedChange).toHaveBeenCalledTimes(1);
    });
  });
});
