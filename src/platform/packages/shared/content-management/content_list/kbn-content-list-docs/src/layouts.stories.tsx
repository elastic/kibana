/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useMemo, useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import {
  EuiButton,
  EuiErrorBoundary,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutHeader,
  EuiText,
  EuiTitle,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { AppHeader, type AppHeaderTab } from '@kbn/app-header';
import { MockAppHeaderProvider } from '@kbn/app-header/mocks';
import {
  ContentList,
  ContentListFooter,
  ContentListProvider,
  ContentListTable,
  ContentListToolbar,
  type ContentListItem,
  type ContentListProviderProps,
} from '@kbn/content-list';
import type { FindItemsFn } from '@kbn/content-list-provider';
import { KibanaContentListPage, type KibanaContentListPageTab } from '@kbn/content-list-page';
import { MOCK_DASHBOARDS, MOCK_VISUALIZATIONS } from '@kbn/content-list-mock-data';
import {
  DASHBOARD_LABELS,
  createMockStoryFindItems,
  useMockDashboardProviderProps,
} from './stories_helpers';

const meta: Meta = {
  title: 'Content List/Layouts',
};

const { Column, Action } = ContentListTable;

export default meta;

const MinimalStory = () => {
  const dataSource = useMemo(
    () => ({
      debounceMs: 0,
      findItems: createMockStoryFindItems({ items: MOCK_DASHBOARDS }),
    }),
    []
  );

  return (
    <ContentListProvider
      id="getting-started-minimal"
      labels={DASHBOARD_LABELS}
      dataSource={dataSource}
    >
      <ContentList>
        <ContentListToolbar />
        <ContentListTable title="Dashboards" />
        <ContentListFooter />
      </ContentList>
    </ContentListProvider>
  );
};

const CoreFeaturesStory = () => {
  const { providerProps, deleteItems } = useMockDashboardProviderProps({ initialPageSize: 5 });
  const item = useMemo(
    () => ({
      getHref: ({ id }: ContentListItem) => `#/dashboard/${id}`,
      actions: {
        edit: { getItemActionHref: ({ id }: ContentListItem) => `#/dashboard/${id}?mode=edit` },
        delete: { onBulkAction: deleteItems },
      },
    }),
    [deleteItems]
  );

  return (
    <MockAppHeaderProvider>
      <AppHeader title="Dashboards" />
      <KibanaContentListPage>
        <KibanaContentListPage.Section aria-label="Dashboards">
          <ContentListProvider id="getting-started-core-features" item={item} {...providerProps}>
            <ContentList>
              <ContentListToolbar />
              <ContentListTable title="Dashboards">
                <Column.Name showDescription showTags showStarred />
                <Column.CreatedBy />
                <Column.UpdatedAt />
                <Column.Actions>
                  <Action.Edit />
                  <Action.Delete />
                </Column.Actions>
              </ContentListTable>
              <ContentListFooter />
            </ContentList>
          </ContentListProvider>
        </KibanaContentListPage.Section>
      </KibanaContentListPage>
    </MockAppHeaderProvider>
  );
};

export const Minimal: StoryObj = {
  name: 'Minimal list',
  tags: ['embeddable'],
  parameters: {
    embeddable: { height: 640 },
  },
  render: () => <MinimalStory />,
};

export const CoreFeatures: StoryObj = {
  name: 'Core features list',
  render: () => <CoreFeaturesStory />,
};

const ASYNC_TAB_DELAY_MS = 1500;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type MockContentListProps = Pick<ContentListProviderProps, 'labels' | 'dataSource'> & {
  id: string;
  title: string;
};

const MockContentList = ({ id, title, labels, dataSource }: MockContentListProps) => (
  <ContentListProvider id={id} labels={labels} dataSource={dataSource}>
    <ContentList>
      <ContentListToolbar />
      <ContentListTable title={title} />
      <ContentListFooter />
    </ContentList>
  </ContentListProvider>
);

type TabDefinition = KibanaContentListPageTab & Pick<AppHeaderTab, 'label'>;

const TABS = [
  {
    id: 'dashboards',
    label: 'Dashboards',
    render: () => (
      <MockContentList
        id="tabbed-listing-dashboards"
        title="Dashboards"
        labels={{ entity: 'dashboard', entityPlural: 'dashboards' }}
        dataSource={{
          debounceMs: 0,
          findItems: createMockStoryFindItems({ items: MOCK_DASHBOARDS }),
        }}
      />
    ),
  },
  {
    id: 'visualizations',
    label: 'Visualizations',
    load: async () => {
      await wait(ASYNC_TAB_DELAY_MS);
      return (
        <MockContentList
          id="tabbed-listing-visualizations"
          title="Visualizations"
          labels={{ entity: 'visualization', entityPlural: 'visualizations' }}
          dataSource={{
            debounceMs: 0,
            findItems: createMockStoryFindItems({ items: MOCK_VISUALIZATIONS }),
          }}
        />
      );
    },
  },
  {
    id: 'failing',
    label: 'Failing tab',
    load: async () => {
      await wait(ASYNC_TAB_DELAY_MS);
      throw new Error('The tab content failed to load.');
    },
  },
] as const satisfies readonly TabDefinition[];

type TabId = (typeof TABS)[number]['id'];

const TabbedListingStory = () => {
  const [activeTabId, setActiveTabId] = useState<TabId>('dashboards');

  const headerTabs = useMemo<AppHeaderTab[]>(
    () =>
      TABS.map(({ id, label }) => ({
        id,
        label,
        isSelected: id === activeTabId,
        onClick: () => setActiveTabId(id),
      })),
    [activeTabId]
  );

  return (
    <MockAppHeaderProvider>
      <AppHeader title="Dashboards" tabs={headerTabs} />
      <KibanaContentListPage>
        <KibanaContentListPage.Section aria-label="Dashboards">
          <EuiErrorBoundary key={activeTabId}>
            <KibanaContentListPage.ActiveTab tabs={TABS} activeTabId={activeTabId} />
          </EuiErrorBoundary>
        </KibanaContentListPage.Section>
      </KibanaContentListPage>
    </MockAppHeaderProvider>
  );
};

const FlyoutListStory = () => {
  const [isFlyoutOpen, setIsFlyoutOpen] = useState(false);
  const flyoutTitleId = useGeneratedHtmlId({ prefix: 'linkedDashboardsFlyoutTitle' });

  const dataSource = useMemo(
    () => ({
      debounceMs: 0,
      findItems: createMockStoryFindItems({ items: MOCK_DASHBOARDS }),
    }),
    []
  );

  const features = useMemo(
    () => ({
      urlSync: false,
      pagination: { initialPageSize: 5 },
    }),
    []
  );

  const item = useMemo(() => ({ getHref: ({ id }: ContentListItem) => `#/dashboard/${id}` }), []);

  return (
    <>
      <EuiButton iconType="dashboardApp" onClick={() => setIsFlyoutOpen(true)}>
        Open list in a flyout
      </EuiButton>
      {isFlyoutOpen && (
        <EuiFlyout
          size="m"
          ownFocus
          onClose={() => setIsFlyoutOpen(false)}
          aria-labelledby={flyoutTitleId}
        >
          <EuiFlyoutHeader hasBorder>
            <EuiTitle size="m">
              <h2 id={flyoutTitleId}>Linked dashboards</h2>
            </EuiTitle>
            <EuiText size="s" color="subdued">
              <p>Dashboards that use the logs-* data view.</p>
            </EuiText>
          </EuiFlyoutHeader>
          <EuiFlyoutBody>
            <ContentListProvider
              id="layouts-flyout-list"
              labels={DASHBOARD_LABELS}
              dataSource={dataSource}
              features={features}
              item={item}
            >
              <ContentList>
                <ContentListToolbar />
                <ContentListTable title="Linked dashboards">
                  <Column.Name />
                  <Column.UpdatedAt />
                </ContentListTable>
                <ContentListFooter />
              </ContentList>
            </ContentListProvider>
          </EuiFlyoutBody>
        </EuiFlyout>
      )}
    </>
  );
};

export const TabbedListing: StoryObj = {
  name: 'Tabbed listing',
  tags: ['embeddable'],
  parameters: {
    embeddable: { height: 760 },
  },
  render: () => <TabbedListingStory />,
};

export const FlyoutList: StoryObj = {
  name: 'List in a flyout',
  tags: ['embeddable'],
  parameters: {
    embeddable: { height: 80 },
  },
  render: () => <FlyoutListStory />,
};

const MODEL_CATALOG = [
  {
    id: 'arbor-embed',
    title: 'Arbor Embed',
    description: 'Text embeddings from Arbor Research for searching long documents.',
    updatedAt: new Date('2026-04-14'),
  },
  {
    id: 'cedar-chat',
    title: 'Cedar Chat',
    description:
      'A lightweight model from Cedar Labs for drafting answers and summarizing conversations.',
    updatedAt: new Date('2026-03-05'),
  },
  {
    id: 'marin-rerank',
    title: 'Marin Rerank',
    description: 'A reranking model from Marin AI that orders search results by relevance.',
    updatedAt: new Date('2026-05-22'),
  },
  {
    id: 'marin-vision',
    title: 'Marin Vision',
    description: 'Image embeddings from Marin AI for finding visually similar assets.',
    updatedAt: new Date('2026-02-11'),
  },
  {
    id: 'ridge-classify',
    title: 'Ridge Classify',
    description: 'A classification model from Ridge Systems for categorizing support tickets.',
    updatedAt: new Date('2026-06-03'),
  },
  {
    id: 'ridge-embed',
    title: 'Ridge Embed',
    description: 'Compact text embeddings from Ridge Systems for multilingual search.',
    updatedAt: new Date('2026-01-19'),
  },
] satisfies ContentListItem[];

const findModels: FindItemsFn = async ({ searchQuery, sort, page }) => {
  const query = searchQuery.trim().toLowerCase();
  const direction = sort?.direction === 'desc' ? -1 : 1;
  const matches = MODEL_CATALOG.filter(
    ({ title, description }) =>
      title.toLowerCase().includes(query) || description.toLowerCase().includes(query)
  ).sort((left, right) => {
    const comparison =
      sort?.field === 'updatedAt'
        ? left.updatedAt.getTime() - right.updatedAt.getTime()
        : left.title.localeCompare(right.title);
    return direction * comparison;
  });
  const start = page.index * page.size;

  return { items: matches.slice(start, start + page.size), total: matches.length };
};

const modelCatalogDataSource = { findItems: findModels };
const modelCatalogFeatures = { selection: false, pagination: { initialPageSize: 3 } } as const;

export const CardLayout: StoryObj = {
  name: 'Card layout',
  render: () => (
    <ContentListProvider
      id="model-catalog"
      labels={{ entity: 'model', entityPlural: 'models' }}
      dataSource={modelCatalogDataSource}
      features={modelCatalogFeatures}
    >
      <ContentList>
        <ContentListToolbar />
        <ContentListTable title="Model catalog" responsiveBreakpoint />
        <ContentListFooter />
      </ContentList>
    </ContentListProvider>
  ),
};
