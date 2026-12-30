/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { firstValueFrom } from 'rxjs';
import { i18n } from '@kbn/i18n';
import type { CoreStart } from '@kbn/core/public';
import type { DashboardListingTab } from '@kbn/dashboard-plugin/public';
import type { EmbeddableStart } from '@kbn/embeddable-plugin/public';
import type { SavedObjectsTaggingApi } from '@kbn/saved-objects-tagging-oss-plugin/public';
import type { VisualizationsStart } from '@kbn/visualizations-plugin/public';
import { VISUALIZE_APP_NAME } from '@kbn/visualizations-common';
import {
  ContentList,
  ContentListFooter,
  ContentListTable,
  ContentListToolbar,
  NameCell,
  useContentListItems,
  type ContentListItem,
  type ContentListItemConfig,
} from '@kbn/content-list';
import {
  ContentListClientProvider,
  createTagsService,
  type ContentListClientFeatures,
  type TableListViewFindItemsFn,
} from '@kbn/content-list-provider-client';
import {
  getNoItemsMessage,
  VisualizationTypeCell,
  visualizationTypeColumnName,
  visualizationTypeSortLabels,
} from '@kbn/visualization-listing-components';
import { showNewVisModalFromDashboard } from '../show_new_vis_modal';

// Match the maximum hit count accepted by the embeddable library search response.
const MAX_VISUALIZATION_LISTING_FETCH_SIZE = 10_000;

const { Column, Action } = ContentListTable;

const labels = {
  entity: i18n.translate('visualizationListing.listing.table.entityName', {
    defaultMessage: 'visualization',
  }),
  entityPlural: i18n.translate('visualizationListing.listing.table.entityNamePlural', {
    defaultMessage: 'visualizations',
  }),
};

const tableTitle = i18n.translate('visualizationListing.listing.table.listTitle', {
  defaultMessage: 'Visualize library',
});

type VisualizationLibraryItem = Awaited<
  ReturnType<VisualizationsStart['findListItems']>
>['hits'][number];

const getVisualization = ({ visualization }: ContentListItem) =>
  visualization as VisualizationLibraryItem;

const managedVisualizationRestriction = i18n.translate(
  'visualizationListing.managedLegacyVisMessage',
  {
    defaultMessage: 'Elastic manages this visualization. Changing it is not possible.',
  }
);

const getEditRestriction = (item: ContentListItem): string | undefined => {
  if (item.managed) {
    return managedVisualizationRestriction;
  }

  const { readOnly, error, editor } = getVisualization(item);
  if (readOnly || error || !editor) {
    return i18n.translate('visualizationListing.readOnlyLegacyVisMessage', {
      defaultMessage:
        "These details can't be edited because this visualization is no longer supported.",
    });
  }
};

const getDeleteRestriction = ({ managed }: ContentListItem): string | undefined =>
  managed ? managedVisualizationRestriction : undefined;

type VisualizationContentListProps = Parameters<DashboardListingTab['load']>[0] & {
  core: CoreStart;
  visualizations: VisualizationsStart;
  embeddable: EmbeddableStart;
  savedObjectsTagging?: SavedObjectsTaggingApi;
};

const VisualizationTable = ({
  canSave,
  edit,
  create,
  editRefreshSignal,
}: {
  canSave: boolean;
  edit: (item: ContentListItem) => Promise<void>;
  create: () => void;
  editRefreshSignal: number;
}) => {
  const { refetch } = useContentListItems();
  const previousSignal = useRef(editRefreshSignal);

  useEffect(() => {
    if (previousSignal.current !== editRefreshSignal) {
      previousSignal.current = editRefreshSignal;
      void refetch();
    }
  }, [editRefreshSignal, refetch]);

  return (
    <ContentList emptyState={getNoItemsMessage(create)}>
      <ContentListToolbar />
      <ContentListTable title={tableTitle}>
        <Column.Name
          render={(item) => {
            const { readOnly, error, editor } = getVisualization(item);
            return (
              <NameCell
                item={item}
                showTags
                onClick={editor && !readOnly && !error ? edit : undefined}
              />
            );
          }}
        />
        <Column
          id="typeTitle"
          name={visualizationTypeColumnName}
          width="11em"
          minWidth="6em"
          render={(item) => <VisualizationTypeCell item={getVisualization(item)} />}
        />
        <Column.UpdatedAt />
        <Column.Actions>
          {canSave && <Action.Edit />}
          <Action.ContentEditor />
        </Column.Actions>
      </ContentListTable>
      <ContentListFooter />
    </ContentList>
  );
};

export const VisualizationContentList = ({
  core,
  visualizations,
  embeddable,
  savedObjectsTagging,
  getBreadcrumbs,
}: VisualizationContentListProps) => {
  const { application, notifications } = core;
  const canSave = application.capabilities.visualize_v2.save === true;
  const canDelete = application.capabilities.visualize_v2.delete === true;
  const [editRefreshSignal, setEditRefreshSignal] = useState(0);
  const closeNewVisModal = useRef<() => void>();

  useEffect(() => () => closeNewVisModal.current?.(), []);

  const create = useCallback(async () => {
    closeNewVisModal.current = await showNewVisModalFromDashboard(
      core,
      visualizations,
      getBreadcrumbs
    );
  }, [core, visualizations, getBreadcrumbs]);

  const edit = useCallback(
    async (item: ContentListItem) => {
      const { id, editor } = getVisualization(item);
      if (!editor) return;

      if ('onEdit' in editor) {
        await editor.onEdit(id);
        // Editors opened in place may save changes before closing.
        setEditRefreshSignal((signal) => signal + 1);
        return;
      }

      const { editApp, editUrl } = editor;
      const currentApp = await firstValueFrom(application.currentAppId$);
      const targetApp = editApp ?? VISUALIZE_APP_NAME;
      const editorPath = editApp ? editUrl : `#${editUrl}`;

      if (currentApp && currentApp !== VISUALIZE_APP_NAME) {
        const separator = editUrl.includes('?') ? '&' : '?';
        await embeddable.getStateTransfer().navigateToEditor(targetApp, {
          path: `${editorPath}${separator}originatingApp=${encodeURIComponent(currentApp)}`,
          state: { originatingApp: currentApp, breadcrumbs: getBreadcrumbs(currentApp) },
        });
        return;
      }

      await application.navigateToApp(targetApp, { path: editorPath });
    },
    [application, embeddable, getBreadcrumbs]
  );

  const findItems = useCallback<TableListViewFindItemsFn>(
    async (search, { references, referencesToExclude, listingLimit = 1000 } = {}, signal) => {
      signal?.throwIfAborted();
      const { total, hits } = await visualizations.findListItems(
        search,
        Math.min(listingLimit, MAX_VISUALIZATION_LISTING_FETCH_SIZE),
        references,
        referencesToExclude
      );
      return {
        total,
        hits: hits.map((visualization) => ({
          id: visualization.id,
          type: visualization.savedObjectType,
          typeTitle: visualization.typeTitle,
          managed: visualization.managed,
          updatedAt: visualization.updatedAt ?? '',
          references: visualization.references,
          attributes: {
            title: visualization.title,
            description: visualization.description,
          },
          visualization,
        })),
      };
    },
    [visualizations]
  );

  const item = useMemo<ContentListItemConfig>(
    () => ({
      actions: {
        edit: { onItemAction: edit, restriction: getEditRestriction },
        ...(canDelete && {
          delete: {
            restriction: getDeleteRestriction,
            onBulkAction: async (items) => {
              const results = await Promise.allSettled(
                items.map((row) => {
                  const { id, savedObjectType } = getVisualization(row);
                  return visualizations.deleteVisualizationLibraryItem(id, savedObjectType);
                })
              );
              const failure = results.find((result) => result.status === 'rejected');
              if (failure) {
                notifications.toasts.addError(failure.reason, {
                  title: i18n.translate('visualizationListing.visualizeListingDeleteErrorTitle', {
                    defaultMessage: 'Error deleting visualization',
                  }),
                });
              }
            },
          },
        }),
      },
    }),
    [canDelete, edit, notifications.toasts, visualizations]
  );

  const features = useMemo<ContentListClientFeatures>(
    () => ({
      selection: canDelete,
      sorting: {
        fields: {
          typeTitle: {
            id: 'typeTitle',
            title: visualizationTypeColumnName,
            ...visualizationTypeSortLabels,
          },
        },
      },
      contentEditor: {
        isReadonly: !canSave,
        onSave: async ({ title, description, tags }, row) => {
          const { id, savedObjectType } = getVisualization(row);
          await visualizations.updateVisualizationLibraryItem(id, savedObjectType, {
            title,
            description: description ?? '',
            ...(savedObjectsTagging && { tags }),
          });
        },
      },
    }),
    [canSave, canDelete, savedObjectsTagging, visualizations]
  );

  const services = useMemo(
    () => ({ tags: createTagsService(savedObjectsTagging?.ui), savedObjectsTagging }),
    [savedObjectsTagging]
  );

  return (
    <ContentListClientProvider
      id="visualizationListing"
      core={core}
      labels={labels}
      findItems={findItems}
      features={features}
      item={item}
      services={services}
      isReadOnly={!canSave && !canDelete}
    >
      <VisualizationTable {...{ canSave, edit, create, editRefreshSignal }} />
    </ContentListClientProvider>
  );
};
