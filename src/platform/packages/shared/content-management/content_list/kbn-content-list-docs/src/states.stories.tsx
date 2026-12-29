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
  ContentList,
  ContentListEmptyState,
  ContentListFooter,
  type ContentListLabels,
  type ContentListProps,
  ContentListProvider,
  ContentListTable,
  ContentListToolbar,
  type FindItemsResult,
} from '@kbn/content-list';
import { MOCK_DASHBOARDS } from '@kbn/content-list-mock-data';
import { DASHBOARD_LABELS, createMockStoryFindItems } from './stories_helpers';

const meta: Meta = {
  title: 'Content List/States',
};

export default meta;

const { Column } = ContentListTable;

const findNoItems = async (): Promise<FindItemsResult> => ({ items: [], total: 0 });
const findDashboards = createMockStoryFindItems({ items: MOCK_DASHBOARDS });

const StateStory = ({
  id,
  initialSearch,
  labels = DASHBOARD_LABELS,
  emptyState,
}: {
  id: string;
  initialSearch?: string;
  labels?: ContentListLabels;
  emptyState?: ContentListProps['emptyState'];
}) => {
  const findItems = initialSearch ? findDashboards : findNoItems;
  const dataSource = useMemo(() => ({ findItems, debounceMs: 0 }), [findItems]);

  const features = useMemo(
    () => ({ search: initialSearch ? { initialSearch } : true }),
    [initialSearch]
  );

  return (
    <ContentListProvider id={id} labels={labels} dataSource={dataSource} features={features}>
      <ContentList emptyState={emptyState}>
        <ContentListToolbar />
        <ContentListTable title="Dashboards">
          <Column.Name />
          <Column.UpdatedAt />
        </ContentListTable>
        <ContentListFooter />
      </ContentList>
    </ContentListProvider>
  );
};

export const Empty: StoryObj<ContentListLabels> = {
  name: 'Default empty state',
  argTypes: {
    entity: { name: 'Singular label', control: 'text' },
    entityPlural: { name: 'Plural label', control: 'text' },
  },
  args: DASHBOARD_LABELS,
  render: (labels) => <StateStory id="states-empty" labels={labels} />,
};

interface CustomEmptyStateArgs {
  title: string;
  body: string;
}

export const CustomEmptyState: StoryObj<CustomEmptyStateArgs> = {
  name: 'Custom empty state',
  tags: ['embeddable'],
  parameters: {
    embeddable: { height: 360 },
  },
  argTypes: {
    title: { name: 'Title', control: 'text' },
    body: { name: 'Body', control: 'text' },
  },
  args: {
    title: 'Create your first dashboard',
    body: 'Analyze your data in one place by creating a dashboard and adding visualizations.',
  },
  render: ({ title, body }) => (
    <StateStory
      id="states-custom-empty"
      emptyState={
        <ContentListEmptyState
          iconType="dashboardApp"
          title={title}
          body={body}
          primaryAction={{
            label: 'Create dashboard',
            iconType: 'plusCircle',
            onClick: () => undefined,
          }}
        />
      }
    />
  ),
};

export const NoResults: StoryObj = {
  name: 'No results',
  render: () => <StateStory id="states-no-results" initialSearch="no matching dashboard" />,
};
