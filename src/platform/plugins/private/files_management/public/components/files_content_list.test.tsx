/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { ContentListProvider } from '@kbn/content-list-provider';
import { i18nTexts } from '../i18n_texts';
import { FilesContentList } from './files_content_list';

describe('Files Management empty state', () => {
  it('renders the no-files title and description when the list is empty', async () => {
    render(
      <ContentListProvider
        id="files-management-empty-test"
        labels={{ entity: i18nTexts.entityName, entityPlural: i18nTexts.entityNamePlural }}
        dataSource={{ findItems: async () => ({ items: [], total: 0 }) }}
      >
        <FilesContentList onFileClick={jest.fn()} />
      </ContentListProvider>
    );

    expect(await screen.findByRole('heading', { name: i18nTexts.emptyPromptTitle })).toBeVisible();
    expect(screen.getByText(i18nTexts.emptyPromptDescription)).toBeVisible();
  });
});
