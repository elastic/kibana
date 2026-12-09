/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { FunctionComponent } from 'react';
import React, { useCallback, useMemo, useState } from 'react';
import { chunk } from 'lodash';
import { EuiSpacer } from '@elastic/eui';
import { AppHeader, type AppHeaderMenu } from '@kbn/app-header';
import { ContentListClientProvider } from '@kbn/content-list-provider-client';
import type { ContentListClientFeatures } from '@kbn/content-list-provider-client';
import type { ContentListItem, ContentListItemConfig } from '@kbn/content-list-provider';
import type { FileJSON } from '@kbn/files-plugin/common';
import { FILES_BULK_DELETE_MAX_IDS } from '@kbn/files-plugin/common';

import { useFilesManagementContext } from './context';
import { createFindItems, type FileListItem } from './find_items';
import { i18nTexts } from './i18n_texts';
import { DiagnosticsFlyout, FileFlyout, FilesContentList } from './components';

const labels = {
  entity: i18nTexts.entityName,
  entityPlural: i18nTexts.entityNamePlural,
};

const features: ContentListClientFeatures = {
  pagination: true,
  selection: true,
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
};

export const App: FunctionComponent = () => {
  const { core, filesClient, getFileKindDefinition, getAllFindKindDefinitions } =
    useFilesManagementContext();
  const [showDiagnosticsFlyout, setShowDiagnosticsFlyout] = useState<boolean>(false);
  const [selectedFile, setSelectedFile] = useState<undefined | FileJSON>(undefined);

  const findItems = useMemo(
    () => createFindItems({ filesClient, getAllFindKindDefinitions }),
    [filesClient, getAllFindKindDefinitions]
  );

  const menu = useMemo<AppHeaderMenu>(
    () => ({
      primaryActionItem: {
        id: 'diagnostics',
        label: i18nTexts.diagnosticsFlyoutTitle,
        iconType: 'chartLine',
        testId: 'filesManagementOpenDiagnosticsFlyoutButton',
        run: () => setShowDiagnosticsFlyout(true),
      },
    }),
    []
  );

  const deleteFiles = useCallback(
    async (items: ContentListItem[]) => {
      const batches = chunk(
        items.map(({ id }) => id),
        FILES_BULK_DELETE_MAX_IDS
      );
      for (const ids of batches) {
        await filesClient.bulkDelete({ ids });
      }
    },
    [filesClient]
  );

  const deleteRestriction = useCallback(
    ({ file }: FileListItem) => {
      const action = file && getFileKindDefinition(file.fileKind)?.managementUiActions?.delete;
      return action?.enabled === false
        ? (action.reason ?? i18nTexts.rowCheckboxDisabled)
        : undefined;
    },
    [getFileKindDefinition]
  );

  const item = useMemo<ContentListItemConfig>(
    () => ({
      actions: { delete: { onBulkAction: deleteFiles, restriction: deleteRestriction } },
    }),
    [deleteFiles, deleteRestriction]
  );

  return (
    <div data-test-subj="filesManagementApp">
      <AppHeader
        title={i18nTexts.tableListTitle}
        description={i18nTexts.tableListDescription}
        menu={menu}
        spacing="bleed"
      />
      <EuiSpacer size="l" />
      <ContentListClientProvider
        id="filesManagement"
        {...{ core, labels, findItems, features, item }}
      >
        <FilesContentList onFileClick={setSelectedFile} />
      </ContentListClientProvider>
      {showDiagnosticsFlyout && (
        <DiagnosticsFlyout onClose={() => setShowDiagnosticsFlyout(false)} />
      )}
      {selectedFile && (
        <FileFlyout file={selectedFile} onClose={() => setSelectedFile(undefined)} />
      )}
    </div>
  );
};
