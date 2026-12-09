/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { EuiProvider } from '@elastic/eui';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@kbn/i18n-react';
import { APP_HEADER_TEST_SUBJECTS } from '@kbn/app-header';
import { MockAppHeaderProvider } from '@kbn/app-header/mocks';
import type { ContentListClientProviderProps } from '@kbn/content-list-provider-client';
import { coreMock } from '@kbn/core/public/mocks';
import { createMockFilesClient } from '@kbn/files-plugin/public/mocks';
import type { FileKindBrowser } from '@kbn/files-plugin/common';
import { FILES_BULK_DELETE_MAX_IDS } from '@kbn/files-plugin/common';
import { App } from './app';
import { FilesManagementAppContextProvider } from './context';
import { i18nTexts } from './i18n_texts';
import type { AppContext } from './types';

const mockContentListClientProvider = jest.fn(
  ({ children }: ContentListClientProviderProps) => children
);

jest.mock('@kbn/content-list-provider-client', () => ({
  ContentListClientProvider: (props: ContentListClientProviderProps) =>
    mockContentListClientProvider(props),
}));

jest.mock('./components/files_content_list', () => ({
  FilesContentList: () => <div data-test-subj="filesManagementTable" />,
}));

jest.mock('./components/diagnostics_flyout', () => ({
  DiagnosticsFlyout: () => <div data-test-subj="diagnosticsFlyout" />,
}));

const createFilesClient = () => {
  const filesClient = createMockFilesClient();
  filesClient.find.mockResolvedValue({ files: [], total: 0 });
  return filesClient;
};

const createItems = (count: number) =>
  Array.from({ length: count }, (_, i) => ({ id: `file-${i}`, title: `File ${i}` }));

const renderApp = ({
  filesClient = createFilesClient(),
  getFileKindDefinition = jest.fn(),
}: Partial<Pick<AppContext, 'filesClient' | 'getFileKindDefinition'>> = {}) =>
  render(
    <EuiProvider>
      <I18nProvider>
        <MockAppHeaderProvider>
          <FilesManagementAppContextProvider
            core={coreMock.createStart()}
            filesClient={filesClient}
            getFileKindDefinition={getFileKindDefinition}
            getAllFindKindDefinitions={jest.fn().mockReturnValue([])}
          >
            <App />
          </FilesManagementAppContextProvider>
        </MockAppHeaderProvider>
      </I18nProvider>
    </EuiProvider>
  );

describe('Files management app', () => {
  beforeEach(() => {
    mockContentListClientProvider.mockClear();
  });

  it('registers Size for client-side sorting', () => {
    renderApp();

    expect(mockContentListClientProvider).toHaveBeenCalledWith(
      expect.objectContaining({
        features: expect.objectContaining({
          sorting: {
            fields: {
              size: {
                id: 'size',
                title: i18nTexts.size,
                ascLabel: i18nTexts.sizeSortSmallestFirst,
                descLabel: i18nTexts.sizeSortLargestFirst,
              },
            },
          },
        }),
      })
    );
  });

  it('uses the file kind to determine whether a file can be deleted', () => {
    const reason = 'Delete this file from its case';
    const fileKinds: Record<string, FileKindBrowser> = {
      caseAttachment: {
        id: 'caseAttachment',
        managementUiActions: { delete: { enabled: false, reason } },
      },
      protectedFile: {
        id: 'protectedFile',
        managementUiActions: { delete: { enabled: false } },
      },
      deletableFile: {
        id: 'deletableFile',
        managementUiActions: { delete: { enabled: true } },
      },
    };
    renderApp({ getFileKindDefinition: (id) => fileKinds[id] ?? { id } });

    const { item } = mockContentListClientProvider.mock.calls[0][0];
    const restriction = item?.actions?.delete?.restriction;
    const getRestriction = (fileKind: string) =>
      restriction?.({ id: 'file-1', title: 'report.png', file: { fileKind } });

    expect(getRestriction('caseAttachment')).toBe(reason);
    expect(getRestriction('protectedFile')).toBe(i18nTexts.rowCheckboxDisabled);
    expect(getRestriction('deletableFile')).toBeUndefined();
    expect(getRestriction('defaultImage')).toBeUndefined();
  });

  it('passes the selected file IDs to the bulk delete API', async () => {
    const filesClient = createFilesClient();
    renderApp({ filesClient });

    const { item } = mockContentListClientProvider.mock.calls[0][0];
    await item?.actions?.delete?.onBulkAction?.([
      { id: 'file-1', title: 'First file' },
      { id: 'file-2', title: 'Second file' },
    ]);

    expect(filesClient.bulkDelete).toHaveBeenCalledTimes(1);
    expect(filesClient.bulkDelete).toHaveBeenCalledWith({ ids: ['file-1', 'file-2'] });
  });

  it('splits large bulk deletes into batches the API accepts', async () => {
    const filesClient = createFilesClient();
    renderApp({ filesClient });
    const items = createItems(FILES_BULK_DELETE_MAX_IDS + 1);
    const ids = items.map(({ id }) => id);

    const { item } = mockContentListClientProvider.mock.calls[0][0];
    await item?.actions?.delete?.onBulkAction?.(items);

    expect(filesClient.bulkDelete).toHaveBeenCalledTimes(2);
    expect(filesClient.bulkDelete).toHaveBeenNthCalledWith(1, {
      ids: ids.slice(0, FILES_BULK_DELETE_MAX_IDS),
    });
    expect(filesClient.bulkDelete).toHaveBeenNthCalledWith(2, {
      ids: ids.slice(FILES_BULK_DELETE_MAX_IDS),
    });
  });

  it('stops sending batches after one fails', async () => {
    const filesClient = createFilesClient();
    const error = new Error('Bulk delete failed');
    filesClient.bulkDelete.mockRejectedValueOnce(error);
    renderApp({ filesClient });

    const { item } = mockContentListClientProvider.mock.calls[0][0];

    await expect(
      item?.actions?.delete?.onBulkAction?.(createItems(FILES_BULK_DELETE_MAX_IDS + 1))
    ).rejects.toThrow(error);
    expect(filesClient.bulkDelete).toHaveBeenCalledTimes(1);
  });

  it('renders the Files header, description, and Statistics action', async () => {
    renderApp();

    expect(screen.getByTestId(APP_HEADER_TEST_SUBJECTS.title)).toHaveTextContent(
      i18nTexts.tableListTitle
    );
    expect(screen.getByTestId(APP_HEADER_TEST_SUBJECTS.description)).toHaveTextContent(
      i18nTexts.tableListDescription
    );
    expect(screen.getByTestId('filesManagementApp')).toBeInTheDocument();
    expect(screen.getByTestId('filesManagementTable')).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByTestId('filesManagementOpenDiagnosticsFlyoutButton')).toBeInTheDocument();
    });
  });

  it('opens the Statistics flyout from the AppHeader primary action', async () => {
    const user = userEvent.setup();
    renderApp();

    await waitFor(() => {
      expect(screen.getByTestId('filesManagementOpenDiagnosticsFlyoutButton')).toBeInTheDocument();
    });

    expect(screen.queryByTestId('diagnosticsFlyout')).not.toBeInTheDocument();

    await user.click(screen.getByTestId('filesManagementOpenDiagnosticsFlyoutButton'));

    expect(screen.getByTestId('diagnosticsFlyout')).toBeInTheDocument();
  });
});
