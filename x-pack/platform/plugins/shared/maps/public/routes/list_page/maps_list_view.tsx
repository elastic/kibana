/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useEffect, useMemo } from 'react';
import type { ScopedHistory } from '@kbn/core/public';
import { METRIC_TYPE } from '@kbn/analytics';
import { toStoredTags } from '@kbn/as-code-shared-transforms';
import { i18n } from '@kbn/i18n';
import { AppHeader } from '@kbn/app-header';
import type { AppHeaderMenu } from '@kbn/app-header';
import type { ContentListItem, ContentListItemConfig } from '@kbn/content-list';
import { KibanaContentListPage } from '@kbn/content-list-page';
import {
  ContentListClientProvider,
  createTagsService,
  type ContentEditorConfig,
  type ContentListClientFeatures,
  type ContentListClientServices,
} from '@kbn/content-list-provider-client';

import { APP_ID, APP_NAME, getEditPath, MAP_PATH } from '../../../common/constants';
import {
  getCore,
  getCoreChrome,
  getExecutionContextService,
  getMapsCapabilities,
  getNavigateToApp,
  getSavedObjectsTagging,
  getServerless,
  getUsageCollection,
} from '../../kibana_services';
import { MapList } from '../../components/map_list';
import { findItems } from './find_items';
import { getMapClient } from '../../content_management';
import { mapsLibraryClient } from '../../library';

const PAGE_DATA_TEST_SUBJ = 'mapLandingPage';

const navigateToNewMap = () => {
  getUsageCollection()?.reportUiCounter(APP_ID, METRIC_TYPE.CLICK, 'create_maps_vis_editor');
  getNavigateToApp()(APP_ID, { path: MAP_PATH });
};

const deleteMap = async (item: ContentListItem) => {
  await mapsLibraryClient.delete(item.id);
};

const deleteMaps = async (items: ContentListItem[]) => {
  await Promise.all(items.map(deleteMap));
};

const onSave: ContentEditorConfig['onSave'] = async ({ id, title, description, tags }) => {
  const {
    data: { tags: existingTags, ...attributes },
  } = await mapsLibraryClient.get(id);
  const tagging = getSavedObjectsTagging();
  const existingReferences = toStoredTags({ tags: existingTags }).references;
  const references = tagging
    ? tagging.ui.updateTagsReferences(existingReferences, tags)
    : existingReferences;
  await getMapClient().update({
    id,
    data: { ...attributes, title, description },
    options: { references },
  });
};

const labels = {
  entity: i18n.translate('xpack.maps.mapListing.entityName', {
    defaultMessage: 'map',
  }),
  entityPlural: i18n.translate('xpack.maps.mapListing.entityNamePlural', {
    defaultMessage: 'maps',
  }),
};

const createMapLabel = i18n.translate('xpack.maps.mapListing.createMapButtonLabel', {
  defaultMessage: 'Create map',
});

interface Props {
  history: ScopedHistory;
}

const MapsListViewComp = ({ history }: Props) => {
  getExecutionContextService().set({
    type: 'application',
    name: APP_ID,
    page: 'list',
  });

  const isReadOnly = !getMapsCapabilities().save;

  // `setBreadcrumbs` triggers observables that change state in adjacent
  // components (e.g. `ScreenReaderRouteAnnouncements`); run the chrome side
  // effects after render so we never trigger a state change during render.
  useEffect(() => {
    getCoreChrome().docTitle.change(APP_NAME);
    const serverless = getServerless();

    if (serverless) {
      serverless.setBreadcrumbs({ text: APP_NAME });
    } else {
      getCoreChrome().setBreadcrumbs([{ text: APP_NAME }]);
    }
  }, []);

  const services: ContentListClientServices = useMemo(() => {
    const savedObjectsTagging = getSavedObjectsTagging();
    return {
      tags: createTagsService(savedObjectsTagging?.ui),
      savedObjectsTagging,
    };
  }, []);

  const item: ContentListItemConfig = useMemo(
    () => ({
      getHref: ({ id }: ContentListItem) => history.createHref({ pathname: getEditPath(id) }),
      actions: {
        delete: { onBulkAction: deleteMaps, onItemAction: deleteMap },
      },
    }),
    [history]
  );

  const features: ContentListClientFeatures = useMemo(
    () => ({ contentEditor: { isReadonly: isReadOnly, onSave } }),
    [isReadOnly]
  );

  const menu = useMemo<AppHeaderMenu | undefined>(() => {
    if (isReadOnly) {
      return undefined;
    }

    return {
      primaryActionItem: {
        id: 'createMap',
        label: createMapLabel,
        iconType: 'plusCircle',
        testId: 'newItemButton',
        run: navigateToNewMap,
      },
    };
  }, [isReadOnly]);

  return (
    <ContentListClientProvider
      id="map"
      core={getCore()}
      {...{ labels, isReadOnly, findItems, services, features, item }}
    >
      <KibanaContentListPage data-test-subj={PAGE_DATA_TEST_SUBJ}>
        <AppHeader title={APP_NAME} menu={menu} />
        <KibanaContentListPage.Section aria-label={APP_NAME}>
          <MapList />
        </KibanaContentListPage.Section>
      </KibanaContentListPage>
    </ContentListClientProvider>
  );
};

export const MapsListView = memo(MapsListViewComp);
