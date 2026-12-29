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
import { EuiSpacer } from '@elastic/eui';
import { KbnInfoCallout } from '@kbn/ui-callout';
import {
  ContentList,
  ContentListFooter,
  ContentListProvider,
  ContentListTable,
  ContentListToolbar,
  type ContentListItem,
} from '@kbn/content-list';
import { MOCK_DASHBOARDS } from '@kbn/content-list-mock-data';
import {
  createMockStoryFindItems,
  TimeBehaviorBadge,
  useContentEditorFlyout,
  useMockDashboardProviderProps,
  withManagedDashboards,
} from './stories_helpers';

const meta: Meta = {
  title: 'Content List/Table',
};

export default meta;

const { Column, Action } = ContentListTable;

const MANAGED_DASHBOARDS = withManagedDashboards(MOCK_DASHBOARDS);

const restrictManagedEdit = ({ managed }: ContentListItem) =>
  managed ? 'Managed dashboards cannot be edited.' : undefined;

const restrictManagedDelete = ({ managed }: ContentListItem) =>
  managed ? 'Managed dashboards cannot be deleted.' : undefined;

interface ColumnPresetsArgs {
  compressed: boolean;
  starLocation: 'column' | 'name' | 'hidden';
  nameShowDescription: boolean;
  nameShowTags: boolean;
  createdByColumn: boolean;
  updatedAtColumn: boolean;
  actionsColumn: boolean;
}

const ColumnPresetsStory = ({
  compressed,
  starLocation,
  nameShowDescription,
  nameShowTags,
  createdByColumn,
  updatedAtColumn,
  actionsColumn,
}: ColumnPresetsArgs) => {
  const { providerProps, deleteItems } = useMockDashboardProviderProps();

  const item = useMemo(
    () => ({
      getHref: ({ id }: ContentListItem) => `#/dashboard/${id}`,
      actions: { delete: { onBulkAction: deleteItems } },
    }),
    [deleteItems]
  );

  return (
    <ContentListProvider id="table-column-presets" item={item} {...providerProps}>
      <ContentList>
        <ContentListToolbar />
        <ContentListTable title="Dashboards" compressed={compressed}>
          {starLocation === 'column' && <Column.Starred />}
          <Column.Name
            showDescription={nameShowDescription}
            showTags={nameShowTags}
            showStarred={starLocation === 'name'}
          />
          {createdByColumn && <Column.CreatedBy />}
          {updatedAtColumn && <Column.UpdatedAt />}
          {actionsColumn && (
            <Column.Actions>
              <Action.Delete />
            </Column.Actions>
          )}
        </ContentListTable>
        <ContentListFooter />
      </ContentList>
    </ContentListProvider>
  );
};

interface CustomColumnArgs {
  width: string;
  minWidth: string;
  maxWidth: string;
}

const getColumnWidths = ({ width, minWidth, maxWidth }: CustomColumnArgs) => ({
  width: width?.trim() || undefined,
  minWidth: minWidth?.trim() || undefined,
  maxWidth: maxWidth?.trim() || undefined,
});

const CustomColumnStory = (args: CustomColumnArgs) => {
  const dataSource = useMemo(
    () => ({
      debounceMs: 0,
      findItems: createMockStoryFindItems({
        items: MOCK_DASHBOARDS,
        extraFields: ({ attributes }) => ({ timeRestore: attributes.timeRestore }),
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
          { field: 'timeRestore', name: 'Time behavior' },
          { field: 'updatedAt', name: 'Last updated' },
        ],
      },
      pagination: { initialPageSize: 10 },
    }),
    []
  );

  return (
    <ContentListProvider
      id="table-custom-column"
      labels={{ entity: 'dashboard', entityPlural: 'dashboards' }}
      dataSource={dataSource}
      features={features}
    >
      <ContentList>
        <ContentListToolbar />
        <ContentListTable title="Dashboards">
          <Column.Name showDescription />
          <Column
            id="timeRestore"
            name="Time behavior"
            {...getColumnWidths(args)}
            render={({ timeRestore }) => <TimeBehaviorBadge restoresTime={Boolean(timeRestore)} />}
          />
          <Column.UpdatedAt />
        </ContentListTable>
        <ContentListFooter />
      </ContentList>
    </ContentListProvider>
  );
};

const ActionsAndSelectionStory = ({ enableSelection }: { enableSelection: boolean }) => {
  const [lastAction, setLastAction] = useState<string>();
  const { open: openContentEditor, flyout } = useContentEditorFlyout();
  const { providerProps, deleteItems } = useMockDashboardProviderProps({
    items: MANAGED_DASHBOARDS,
  });
  const { features, ...listProps } = providerProps;

  const item = useMemo(
    () => ({
      getHref: ({ id }: ContentListItem) => `#/dashboard/${id}`,
      actions: {
        edit: {
          getItemActionHref: ({ id }: ContentListItem) => `#/dashboard/${id}?mode=edit`,
          restriction: restrictManagedEdit,
        },
        duplicate: {
          onItemAction: ({ title }: ContentListItem) => setLastAction(`Duplicated "${title}"`),
        },
        delete: { onBulkAction: deleteItems, restriction: restrictManagedDelete },
      },
    }),
    [deleteItems]
  );

  const providerFeatures = useMemo(
    () => ({ ...features, selection: enableSelection, contentEditor: { open: openContentEditor } }),
    [features, enableSelection, openContentEditor]
  );

  return (
    <ContentListProvider
      id="table-actions-and-selection"
      item={item}
      features={providerFeatures}
      {...listProps}
    >
      {lastAction && (
        <>
          <KbnInfoCallout size="s" title={lastAction} />
          <EuiSpacer size="m" />
        </>
      )}
      <ContentList>
        <ContentListToolbar />
        <ContentListTable title="Dashboards">
          <Column.Name showDescription />
          <Column.UpdatedAt />
          <Column.Actions>
            <Action.ContentEditor />
            <Action.Edit />
            <Action id="duplicate" name="Duplicate" description="Duplicate" icon="copy" />
            <Action.Delete />
          </Column.Actions>
        </ContentListTable>
        <ContentListFooter />
      </ContentList>
      {flyout}
    </ContentListProvider>
  );
};

export const ColumnPresets: StoryObj<ColumnPresetsArgs> = {
  name: 'Built-in columns',
  argTypes: {
    compressed: { control: 'boolean', description: 'Reduce the space between table rows.' },
    starLocation: {
      name: 'Star location',
      control: {
        type: 'inline-radio',
        labels: { column: 'Own column', name: 'Name cell', hidden: 'Hidden' },
      },
      options: ['column', 'name', 'hidden'],
      description: 'Choose `Column.Starred` or `Column.Name` with `showStarred`.',
    },
    nameShowDescription: {
      control: 'boolean',
      description: '`Column.Name` `showDescription`: show the description under the title.',
    },
    nameShowTags: {
      control: 'boolean',
      description: '`Column.Name` `showTags`: show tags under the title.',
    },
    createdByColumn: { control: 'boolean', description: 'Show `Column.CreatedBy`.' },
    updatedAtColumn: { control: 'boolean', description: 'Show `Column.UpdatedAt`.' },
    actionsColumn: {
      control: 'boolean',
      description: 'Show `Column.Actions` with `Action.Delete`.',
    },
  },
  args: {
    compressed: false,
    starLocation: 'name',
    nameShowDescription: true,
    nameShowTags: false,
    createdByColumn: true,
    updatedAtColumn: true,
    actionsColumn: true,
  },
  render: (args) => <ColumnPresetsStory {...args} />,
};

export const CustomColumn: StoryObj<CustomColumnArgs> = {
  name: 'Custom column',
  tags: ['embeddable'],
  parameters: {
    embeddable: { height: 640 },
  },
  argTypes: {
    width: {
      name: 'Width',
      control: 'text',
      description:
        'Sets the preferred width. Use `em` for text columns. Clear it to let the table size the column.',
    },
    minWidth: {
      name: 'Minimum width',
      control: 'text',
      description:
        'Sets the smallest width the column can use. Choose a value that keeps the heading readable.',
    },
    maxWidth: {
      name: 'Maximum width',
      control: 'text',
      description:
        'Pair this with `width` to hold the preferred size. Clear Width and Minimum width to see why `maxWidth` alone does not constrain a table cell.',
    },
  },
  args: { width: '12em', minWidth: '10em', maxWidth: '16em' },
  render: (args) => <CustomColumnStory {...args} />,
};

export const ActionsAndSelection: StoryObj<{ enableSelection: boolean }> = {
  name: 'Actions and selection',
  tags: ['embeddable'],
  parameters: {
    embeddable: { height: 640 },
  },
  argTypes: {
    enableSelection: {
      name: 'Enable selection',
      control: 'boolean',
      description: 'Show row selection and enable bulk delete from the toolbar.',
    },
  },
  args: { enableSelection: true },
  render: ({ enableSelection }) => <ActionsAndSelectionStory enableSelection={enableSelection} />,
};
