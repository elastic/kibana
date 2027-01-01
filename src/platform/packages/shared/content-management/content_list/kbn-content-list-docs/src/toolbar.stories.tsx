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
  ContentListFooter,
  ContentListProvider,
  ContentListTable,
  ContentListToolbar,
  type ContentListItem,
} from '@kbn/content-list';
import {
  ContentListClientProvider,
  createFilterControl,
  defineContentListFilter,
  type ContentListClientProviderProps,
} from '@kbn/content-list-provider-client';
import {
  type DashboardMockItem,
  mockContentListUserProfilesServices,
  mockTagsService,
} from '@kbn/content-list-mock-data';
import {
  DASHBOARD_LABELS,
  TimeBehaviorBadge,
  useMockDashboardProviderProps,
} from './stories_helpers';
import { clientStoryCore, findDashboardsForClient } from './client_provider_story_helpers';

const meta: Meta = {
  title: 'Content List/Toolbar',
};

export default meta;

const { Column } = ContentListTable;
const { Filters } = ContentListToolbar;

interface FilterPresetsArgs {
  mode: 'default' | 'custom' | 'searchOnly';
  starred: boolean;
  tags: boolean;
  createdBy: boolean;
  sort: boolean;
}

const BUILT_IN_FILTERS = [
  { arg: 'starred', name: 'Starred' },
  { arg: 'tags', name: 'Tags' },
  { arg: 'createdBy', name: 'CreatedBy' },
  { arg: 'sort', name: 'Sort' },
] as const;

const getToolbarConfig = (args: FilterPresetsArgs) => {
  const { mode } = args;
  const customFilters = mode === 'custom' ? BUILT_IN_FILTERS.filter(({ arg }) => args[arg]) : [];
  const searchOnly = mode === 'searchOnly' || (mode === 'custom' && customFilters.length === 0);
  return { customFilters, searchOnly };
};

const FilterPresetsStory = (args: FilterPresetsArgs) => {
  const { providerProps } = useMockDashboardProviderProps();
  const { customFilters, searchOnly } = getToolbarConfig(args);
  const { features: providerFeatures } = providerProps;
  const features = useMemo(
    () =>
      searchOnly
        ? ({
            ...providerFeatures,
            starred: false,
            tags: false,
            userProfiles: false,
            sorting: false,
          } as const)
        : providerFeatures,
    [providerFeatures, searchOnly]
  );
  const item = useMemo(() => ({ getHref: ({ id }: ContentListItem) => `#/dashboard/${id}` }), []);

  return (
    <ContentListProvider
      id="toolbar-filter-presets"
      {...providerProps}
      features={features}
      item={item}
    >
      <ContentList>
        <ContentListToolbar>
          {customFilters.length > 0 && (
            <Filters>
              {customFilters.map(({ name }) => {
                const Filter = Filters[name];
                return <Filter key={name} />;
              })}
            </Filters>
          )}
        </ContentListToolbar>
        <ContentListTable title="Dashboards">
          <Column.Name showDescription showTags />
          <Column.UpdatedAt />
        </ContentListTable>
        <ContentListFooter />
      </ContentList>
    </ContentListProvider>
  );
};

type TimeRestoreFilterValue = 'restoresTime' | 'usesGlobalTime';

const timeRestoreFilter = defineContentListFilter<DashboardMockItem, TimeRestoreFilterValue>({
  id: 'timeRestore',
  title: 'Time behavior',
  getItemValue: (item) => (item.attributes.timeRestore ? 'restoresTime' : 'usesGlobalTime'),
  options: [
    { value: 'restoresTime', label: 'Restores time range' },
    { value: 'usesGlobalTime', label: 'Uses global time' },
  ],
});

const TimeRestoreFilter = createFilterControl(timeRestoreFilter, {
  'data-test-subj': 'contentListTimeRestoreFilter',
});

const clientProviderFeatures = {
  pagination: { initialPageSize: 10 },
  filters: { timeRestore: timeRestoreFilter },
} satisfies ContentListClientProviderProps['features'];

const CustomFilterStory = () => (
  <ContentListClientProvider
    id="toolbar-custom-filter"
    labels={DASHBOARD_LABELS}
    core={clientStoryCore}
    services={{ tags: mockTagsService, userProfiles: mockContentListUserProfilesServices }}
    features={clientProviderFeatures}
    findItems={findDashboardsForClient}
  >
    <ContentList>
      <ContentListToolbar>
        <Filters>
          <Filters.Tags />
          <TimeRestoreFilter />
          <Filters.Sort />
        </Filters>
      </ContentListToolbar>
      <ContentListTable title="Dashboards">
        <Column.Name showDescription />
        <Column
          id="timeRestore"
          name="Time behavior"
          width="12em"
          minWidth="10em"
          maxWidth="16em"
          render={({ timeRestore }) => <TimeBehaviorBadge restoresTime={Boolean(timeRestore)} />}
        />
        <Column.UpdatedAt />
      </ContentListTable>
      <ContentListFooter />
    </ContentList>
  </ContentListClientProvider>
);

export const FilterPresets: StoryObj<FilterPresetsArgs> = {
  name: 'Built-in toolbar controls',
  argTypes: {
    mode: {
      name: 'Toolbar controls',
      options: ['default', 'custom', 'searchOnly'],
      control: {
        type: 'inline-radio',
        labels: { default: 'Use default controls', custom: 'Custom', searchOnly: 'Search only' },
      },
    },
    starred: {
      control: 'boolean',
      if: { arg: 'mode', eq: 'custom' },
      description: 'Show Filters.Starred. Requires a favorites service.',
    },
    tags: {
      control: 'boolean',
      if: { arg: 'mode', eq: 'custom' },
      description: 'Show Filters.Tags. Requires a tags service.',
    },
    createdBy: {
      control: 'boolean',
      if: { arg: 'mode', eq: 'custom' },
      description: 'Show Filters.CreatedBy. Requires a user profile service.',
    },
    sort: {
      control: 'boolean',
      if: { arg: 'mode', eq: 'custom' },
      description: 'Show Filters.Sort. Uses the sort options supported by the provider.',
    },
  },
  args: {
    mode: 'default',
    starred: false,
    tags: true,
    createdBy: false,
    sort: true,
  },
  render: (args) => <FilterPresetsStory {...args} />,
};

export const CustomFilter: StoryObj = {
  name: 'Custom filter',
  tags: ['embeddable'],
  parameters: {
    embeddable: { height: 640 },
  },
  render: () => <CustomFilterStory />,
};
