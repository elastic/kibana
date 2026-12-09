/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useMemo } from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import {
  EuiBadge,
  EuiButtonEmpty,
  EuiEmptyPrompt,
  EuiLink,
  EuiPanel,
  EuiSpacer,
  EuiText,
} from '@elastic/eui';
import type { ContentListItem, SortField } from '@kbn/content-list-provider';
import {
  ContentList,
  ContentListProvider,
  ContentListTable,
  ContentListFooter,
  ContentListToolbar,
} from '@kbn/content-list';
import { KibanaContentListPage } from '@kbn/content-list-page';
import { MOCK_FILES } from '@kbn/content-list-mock-data';
import {
  ListingPageHeaderMock,
  StateDiagnosticPanel,
  createMockStoryFindItems,
  useContentEditorFlyout,
} from './stories_helpers';

const meta: Meta = {
  title: 'Content List/Files Management',
};

export default meta;

const { Column, Action } = ContentListTable;
const { Filters } = ContentListToolbar;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const formatBytes = (bytes?: number) => {
  if (bytes == null) {
    return '—';
  }

  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  if (bytes >= 1024) {
    return `${Math.round(bytes / 1024)} KB`;
  }

  return `${bytes} B`;
};

const labels = {
  entity: 'file',
  entityPlural: 'files',
} as const;

const emptyState = (
  <EuiEmptyPrompt
    title={<h3>No files found</h3>}
    body={<p>Any files created in Kibana will be listed here.</p>}
  />
);

const PROPOSAL_SORT_FIELDS: SortField[] = [
  { field: 'fileKind', name: 'Type' },
  { field: 'updatedAt', name: 'Last updated' },
];

const useFilesProviderProps = (
  openContentEditor?: (item: ContentListItem) => void,
  additionalSortFields?: SortField[]
) => {
  const dataSource = useMemo(
    () => ({
      debounceMs: 0,
      findItems: createMockStoryFindItems({
        items: MOCK_FILES,
        extraFields: (item) => ({
          size: item.attributes.size,
          fileKind: item.attributes.fileKind,
          extension: item.attributes.extension,
          mimeType: item.attributes.mimeType,
        }),
      }),
    }),
    []
  );

  const features = useMemo(
    () => ({
      sorting: {
        initialSort: { field: 'title', direction: 'asc' as const },
        fields: [
          { field: 'title', name: 'Name' },
          {
            field: 'size',
            name: 'Size',
            ascLabel: 'Smallest first',
            descLabel: 'Largest first',
          },
          ...(additionalSortFields ?? []),
        ],
      },
      pagination: { initialPageSize: 50 },
      // `<Action.ContentEditor />` self-skips when this is undefined.
      ...(openContentEditor ? { contentEditor: { open: openContentEditor } } : {}),
    }),
    [openContentEditor, additionalSortFields]
  );

  const item = useMemo(
    () => ({
      actions: {
        delete: {
          onBulkAction: async () => {
            await wait(250);
          },
        },
      },
    }),
    []
  );

  return { dataSource, features, item };
};

const OriginalStory = () => {
  const { open: openContentEditor, flyout } = useContentEditorFlyout();
  const providerProps = useFilesProviderProps(openContentEditor);

  const pageElement = useMemo(
    () => (
      <>
        <ListingPageHeaderMock
          title="Files"
          description="Manage files stored in Kibana."
          actions={
            <EuiButtonEmpty iconType="table" size="s">
              Statistics
            </EuiButtonEmpty>
          }
        />
        <ContentList emptyState={emptyState}>
          <ContentListToolbar />
          <ContentListTable title="Files">
            <Column
              id="title"
              name="Name"
              field="title"
              width="62%"
              render={(item) => (
                <>
                  <EuiLink onClick={() => openContentEditor(item)}>{item.title}</EuiLink>
                  {item.description ? (
                    <EuiText size="s" color="subdued">
                      <p>{item.description}</p>
                    </EuiText>
                  ) : null}
                </>
              )}
            />
            <Column
              id="size"
              name="Size"
              field="size"
              width="120px"
              render={(item) => {
                const size = item.size == null ? undefined : Number(item.size);
                return formatBytes(size !== undefined && Number.isFinite(size) ? size : undefined);
              }}
            />
            <Column.Actions>
              <Action.Delete />
            </Column.Actions>
          </ContentListTable>
          <ContentListFooter />
        </ContentList>
        {flyout}
      </>
    ),
    [flyout, openContentEditor]
  );

  return (
    <EuiPanel paddingSize="l">
      <ContentListProvider id="files-management-original" labels={labels} {...providerProps}>
        {pageElement}
        <EuiSpacer size="m" />
        <StateDiagnosticPanel element={pageElement} />
      </ContentListProvider>
    </EuiPanel>
  );
};

const ProposalStory = () => {
  const { open: openContentEditor, flyout } = useContentEditorFlyout();
  const providerProps = useFilesProviderProps(openContentEditor, PROPOSAL_SORT_FIELDS);

  const pageElement = useMemo(
    () => (
      <KibanaContentListPage>
        <KibanaContentListPage.Header
          title="Files"
          description="Manage files stored in Kibana."
          actions={
            <EuiButtonEmpty iconType="table" size="s">
              Statistics
            </EuiButtonEmpty>
          }
        />
        <KibanaContentListPage.Section>
          <ContentList emptyState={emptyState}>
            <ContentListToolbar>
              <Filters>
                <Filters.Sort />
              </Filters>
            </ContentListToolbar>
            <ContentListTable title="Files">
              <Column.Name showDescription />
              <Column
                id="fileKind"
                name="Type"
                field="fileKind"
                width="140px"
                render={(item) => (
                  <EuiBadge color="hollow">{String(item.fileKind ?? 'general')}</EuiBadge>
                )}
              />
              <Column
                id="size"
                name="Size"
                field="size"
                width="120px"
                render={(item) => {
                  const size = item.size == null ? undefined : Number(item.size);
                  return formatBytes(
                    size !== undefined && Number.isFinite(size) ? size : undefined
                  );
                }}
              />
              <Column.UpdatedAt />
              <Column.Actions>
                <Action.ContentEditor />
                <Action.Delete />
              </Column.Actions>
            </ContentListTable>
            <ContentListFooter />
            {flyout}
          </ContentList>
        </KibanaContentListPage.Section>
      </KibanaContentListPage>
    ),
    [flyout]
  );

  return (
    <ContentListProvider id="files-management-proposal" labels={labels} {...providerProps}>
      {pageElement}
      <EuiSpacer size="m" />
      <StateDiagnosticPanel element={pageElement} />
    </ContentListProvider>
  );
};

export const Original: StoryObj = {
  render: () => <OriginalStory />,
};

export const Proposal: StoryObj = {
  render: () => <ProposalStory />,
};
