/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useCallback, useMemo, useReducer } from 'react';
import type { DropResult } from '@hello-pangea/dnd';
import type { EuiTabbedContentTab } from '@elastic/eui';
import { css } from '@emotion/react';
import {
  EuiBadge,
  EuiCodeBlock,
  EuiDragDropContext,
  EuiFlexGroup,
  EuiFlexItem,
  EuiMarkdownFormat,
  EuiPanel,
  EuiSpacer,
  EuiTabbedContent,
  EuiText,
  euiDragDropReorder,
} from '@elastic/eui';
import {
  ContentList,
  ContentListProvider,
  ContentListEmptyState,
  ContentListTable,
  ContentListToolbar,
  ContentListFooter,
  type ContentListItem,
} from '@kbn/content-list';

import {
  buildMockItems,
  createMockFavoritesClient,
  createStoryFindItems,
  createMockTagFacetProvider,
  createMockUserProfileFacetProvider,
  mockTagsService,
  mockContentListUserProfilesServices,
  toJsx,
  useContentEditorFlyout,
} from '../stories_helpers';
import { BuilderPanel } from './builder_panel';
import type { PlaygroundState } from './playground_state';
import { INITIAL_STATE, playgroundReducer } from './playground_state';
import INSTRUCTIONS_MD from './instructions.md?raw';

// =============================================================================
// Styles
// =============================================================================

const layoutCss = css({ minHeight: 600 });

const panelCss = css({ height: '100%', overflow: 'auto' });

// =============================================================================
// Sort field mapping
// =============================================================================

interface SortFieldDef {
  field: string;
  name: string;
  ascLabel?: string;
  descLabel?: string;
}

/**
 * Build the sort fields array from the current column configuration.
 * Each sortable column type contributes a sort field definition.
 */
const buildSortFields = (columns: PlaygroundState['table']['columns']): SortFieldDef[] => {
  const fields: SortFieldDef[] = [];

  for (const col of columns) {
    switch (col.type) {
      case 'name':
        fields.push({ field: 'title', name: 'Name' });
        break;
      case 'updatedAt':
        fields.push({
          field: 'updatedAt',
          name: 'Last updated',
          ascLabel: 'Old-Recent',
          descLabel: 'Recent-Old',
        });
        break;
      default:
        break;
    }
  }

  return fields;
};

// =============================================================================
// Preview hook
// =============================================================================

const { Column, Action } = ContentListTable;

const usePreview = (state: PlaygroundState, openContentEditor: (item: ContentListItem) => void) => {
  const { provider, features, table, data } = state;
  const { getHref } = state.item;
  const actionTypes = new Set(
    table.columns.find(({ type }) => type === 'actions')?.actions.map(({ type }) => type)
  );
  const hasEditAction = actionTypes.has('edit');
  const hasDeleteAction = actionTypes.has('delete');
  const hasContentEditorAction = actionTypes.has('contentEditor');
  const hasExportAction = actionTypes.has('export');

  const labels = useMemo(
    () => ({ entity: provider.entity, entityPlural: provider.entityPlural }),
    [provider.entity, provider.entityPlural]
  );

  const sortFields = useMemo(() => buildSortFields(table.columns), [table.columns]);

  const hasTags = features.tags;
  const hasStarred = features.starred;
  const hasUserProfiles = features.userProfiles;

  const favoritesClient = useMemo(
    () => (hasStarred ? createMockFavoritesClient() : undefined),
    [hasStarred]
  );

  const mockItems = useMemo(() => buildMockItems(data.totalItems), [data.totalItems]);

  const dataSource = useMemo(() => {
    const baseOptions = {
      totalItems: data.totalItems,
      isEmpty: !data.hasItems,
      favoritesClient,
    };
    if (data.isLoading) {
      return {
        findItems: createStoryFindItems({ ...baseOptions, delay: 800 }),
      };
    }
    return {
      findItems: createStoryFindItems(baseOptions),
    };
  }, [data.totalItems, data.isLoading, data.hasItems, favoritesClient]);

  const providerFeatures = useMemo(
    () => ({
      sorting: features.sorting ? { fields: sortFields } : (false as const),
      pagination: features.pagination
        ? { initialPageSize: features.initialPageSize }
        : (false as const),
      search: features.search ? {} : (false as const),
      tags: hasTags ? createMockTagFacetProvider(mockItems) : (false as const),
      starred: hasStarred ? true : (false as const),
      userProfiles: hasUserProfiles
        ? createMockUserProfileFacetProvider(mockItems)
        : (false as const),
      ...(hasContentEditorAction ? { contentEditor: { open: openContentEditor } } : {}),
    }),
    [
      features.sorting,
      features.pagination,
      features.initialPageSize,
      features.search,
      hasContentEditorAction,
      sortFields,
      hasTags,
      hasStarred,
      hasUserProfiles,
      mockItems,
      openContentEditor,
    ]
  );

  const providerItemConfig = useMemo(() => {
    const config: Record<string, unknown> = {};
    const actions: Record<string, unknown> = {};

    if (getHref) {
      config.getHref = (i: ContentListItem) => `#/${provider.entity}/${i.id}`;
    }
    if (hasEditAction) {
      actions.edit = { onItemAction: (i: ContentListItem) => alert(`Edit: ${i.title}`) };
    }
    if (hasDeleteAction) {
      actions.delete = {
        onBulkAction: async () => {
          await new Promise((resolve) => setTimeout(resolve, 300));
        },
      };
    }
    if (hasExportAction) {
      actions.export = {
        onItemAction: (item: ContentListItem) => alert(`Export: ${item.title}`),
      };
    }

    if (Object.keys(actions).length > 0) {
      config.actions = actions;
    }

    return Object.keys(config).length > 0 ? config : undefined;
  }, [getHref, provider.entity, hasEditAction, hasDeleteAction, hasExportAction]);

  const columns = useMemo(
    () =>
      table.columns.map((col) => {
        const cleanProps = Object.fromEntries(
          Object.entries(col.props).filter(([, v]) => v !== '' && v !== undefined)
        );

        switch (col.type) {
          case 'starred':
            return <Column.Starred key={col.instanceId} {...cleanProps} />;
          case 'name':
            return <Column.Name key={col.instanceId} {...cleanProps} />;
          case 'updatedAt':
            return <Column.UpdatedAt key={col.instanceId} {...cleanProps} />;
          case 'createdBy':
            return <Column.CreatedBy key={col.instanceId} {...cleanProps} />;
          case 'type': {
            const { columnTitle, ...rest } = cleanProps;
            return (
              <Column
                key={col.instanceId}
                id="type"
                name={(columnTitle as string) || 'Type'}
                {...rest}
                render={(item: ContentListItem) => (
                  <EuiBadge color="hollow">{item.type ?? 'unknown'}</EuiBadge>
                )}
              />
            );
          }
          case 'actions':
            return (
              <Column.Actions key={col.instanceId} {...cleanProps}>
                {col.actions.map((act) => {
                  switch (act.type) {
                    case 'edit':
                      return <Action.Edit key={act.instanceId} />;
                    case 'contentEditor':
                      return <Action.ContentEditor key={act.instanceId} />;
                    case 'delete':
                      return <Action.Delete key={act.instanceId} />;
                    case 'export':
                      return (
                        <Action key={act.instanceId} id="export" name="Export" icon="upload" />
                      );
                    default:
                      return null;
                  }
                })}
              </Column.Actions>
            );
          default:
            return null;
        }
      }),
    [table.columns]
  );

  const services = useMemo(() => {
    const s: Record<string, unknown> = {};
    if (hasTags) {
      s.tags = mockTagsService;
    }
    if (hasStarred && favoritesClient) {
      s.favorites = favoritesClient;
    }
    if (hasUserProfiles) {
      s.userProfiles = mockContentListUserProfilesServices;
    }
    return Object.keys(s).length > 0 ? s : undefined;
  }, [hasTags, hasStarred, favoritesClient, hasUserProfiles]);

  // Isolate the React Query cache per data variant. The QueryClient is a
  // module-level singleton shared across every provider remount in the
  // playground, so without this the cache from a previous variant (e.g. items
  // from a non-empty state) is briefly shown when toggling `Empty`, causing a
  // flash of the old table before the new fetch resolves.
  const queryKeyScope = useMemo(
    () =>
      `playground-${data.hasItems ? '1' : '0'}-${data.totalItems}-${data.isLoading ? '1' : '0'}`,
    [data.hasItems, data.totalItems, data.isLoading]
  );

  const providerProps = useMemo(
    () => ({
      labels,
      dataSource,
      features: providerFeatures,
      isReadOnly: provider.isReadOnly,
      item: providerItemConfig,
      queryKeyScope,
      ...(services && { services }),
    }),
    [
      labels,
      dataSource,
      providerFeatures,
      provider.isReadOnly,
      providerItemConfig,
      queryKeyScope,
      services,
    ]
  );

  const tableTitle = `${provider.entityPlural} table`;
  const tableSection = useMemo(
    () =>
      columns.length > 0 ? (
        <>
          <ContentListTable title={tableTitle}>{columns}</ContentListTable>
          <ContentListFooter />
        </>
      ) : null,
    [columns, tableTitle]
  );

  const consumerJsx = useMemo(
    () => (
      <ContentListProvider id="playground" {...providerProps}>
        <ContentList emptyState={<ContentListEmptyState />}>
          <ContentListToolbar />
          {tableSection}
        </ContentList>
      </ContentListProvider>
    ),
    [providerProps, tableSection]
  );

  return { providerProps, tableSection, consumerJsx };
};

// =============================================================================
// PlaygroundBuilder
// =============================================================================

export const PlaygroundBuilder = () => {
  const [state, dispatch] = useReducer(playgroundReducer, INITIAL_STATE);
  const { open: openContentEditor, flyout } = useContentEditorFlyout();
  const { providerProps, tableSection, consumerJsx } = usePreview(state, openContentEditor);

  const stateKey = JSON.stringify(state);
  const actionsCol = state.table.columns.find((c) => c.type === 'actions');

  const handleDragEnd = useCallback(
    ({ source, destination }: DropResult) => {
      if (!destination) {
        return;
      }
      if (source.droppableId === destination.droppableId && source.index === destination.index) {
        return;
      }

      if (source.droppableId === 'columns') {
        const reordered = euiDragDropReorder(state.table.columns, source.index, destination.index);
        dispatch({ type: 'REORDER_COLUMNS', columns: reordered });
      } else if (source.droppableId === 'actions' && actionsCol) {
        const reordered = euiDragDropReorder(actionsCol.actions, source.index, destination.index);
        dispatch({ type: 'REORDER_ACTIONS', actions: reordered });
      }
    },
    [state.table.columns, actionsCol]
  );

  const jsx = useMemo(() => toJsx(consumerJsx), [consumerJsx]);

  const tabs = useMemo<EuiTabbedContentTab[]>(
    () => [
      {
        id: 'preview',
        name: 'Preview',
        content: (
          <>
            <EuiSpacer size="m" />
            <ContentListProvider key={stateKey} id="playground" {...providerProps}>
              <ContentList emptyState={<ContentListEmptyState />}>
                <ContentListToolbar />
                {tableSection ?? (
                  <EuiText size="s">Select a column or row action to show the table.</EuiText>
                )}
              </ContentList>
            </ContentListProvider>
            {flyout}
            <EuiSpacer size="l" />
            <EuiCodeBlock language="tsx" fontSize="s" paddingSize="s" overflowHeight={300}>
              {jsx}
            </EuiCodeBlock>
          </>
        ),
      },
      {
        id: 'about',
        name: 'About',
        content: (
          <>
            <EuiSpacer size="m" />
            <EuiMarkdownFormat textSize="s">{INSTRUCTIONS_MD}</EuiMarkdownFormat>
          </>
        ),
      },
    ],
    [stateKey, providerProps, tableSection, jsx, flyout]
  );

  return (
    <EuiDragDropContext onDragEnd={handleDragEnd}>
      <EuiFlexGroup gutterSize="l" responsive={false} css={layoutCss}>
        {/* ── Builder (left) ──────────────────────────────────────── */}
        <EuiFlexItem grow={4}>
          <EuiPanel paddingSize="m" hasBorder css={panelCss}>
            <BuilderPanel {...{ state, dispatch }} />
          </EuiPanel>
        </EuiFlexItem>

        {/* ── Preview & About (right) ───────────────────────── */}
        <EuiFlexItem grow={6}>
          <EuiPanel paddingSize="m" hasBorder css={panelCss}>
            <EuiTabbedContent tabs={tabs} initialSelectedTab={tabs[0]} autoFocus="selected" />
          </EuiPanel>
        </EuiFlexItem>
      </EuiFlexGroup>
    </EuiDragDropContext>
  );
};
