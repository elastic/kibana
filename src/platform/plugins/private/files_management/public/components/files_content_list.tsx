/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { memo, useCallback } from 'react';
import numeral from '@elastic/numeral';
import {
  ContentList,
  ContentListFooter,
  ContentListTable,
  ContentListToolbar,
} from '@kbn/content-list';
import type { FileJSON } from '@kbn/files-plugin/common';
import type { FileListItem } from '../find_items';
import { i18nTexts } from '../i18n_texts';
import { EmptyPrompt } from './empty_prompt';

const { Column } = ContentListTable;

const SIZE_FORMAT = '0[.]0 b';

const SIZE_COLUMN_WIDTH = '7em';

export interface FilesContentListProps {
  /** Opens the detail flyout for the clicked file. */
  onFileClick: (file: FileJSON) => void;
}

const FilesContentListComponent = ({ onFileClick }: FilesContentListProps) => {
  const handleTitleClick = useCallback(
    ({ file }: FileListItem) => {
      if (file) {
        onFileClick(file);
      }
    },
    [onFileClick]
  );

  const renderSize = useCallback(
    ({ size }: FileListItem) =>
      typeof size === 'number' ? (
        <span css={{ whiteSpace: 'nowrap' }}>{numeral(size).format(SIZE_FORMAT)}</span>
      ) : null,
    []
  );

  return (
    <ContentList emptyState={<EmptyPrompt />}>
      <ContentListToolbar />
      <ContentListTable title={i18nTexts.tableListTitle}>
        <Column.Name onClick={handleTitleClick} />
        <Column
          id="size"
          name={i18nTexts.size}
          field="size"
          width={SIZE_COLUMN_WIDTH}
          render={renderSize}
        />
        <Column.UpdatedAt />
      </ContentListTable>
      <ContentListFooter />
    </ContentList>
  );
};

// Memoized because `App` re-renders whenever a flyout opens or closes
export const FilesContentList = memo(FilesContentListComponent);
