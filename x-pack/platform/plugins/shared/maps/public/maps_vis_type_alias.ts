/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { ContentManagementPublicStart } from '@kbn/content-management-plugin/public';
import type {
  BasicVisualizationClient,
  VisualizationStage,
} from '@kbn/visualizations-plugin/public';
import type { MapItem } from '../common/content_management';
import {
  APP_ID,
  APP_NAME,
  getEditPath,
  MAP_PATH,
  MAP_SAVED_OBJECT_TYPE,
} from '../common/constants';

export const mapsVisTypeAlias = {
  alias: {
    app: APP_ID,
    path: `/${MAP_PATH}`,
  },
  name: APP_ID,
  title: APP_NAME,
  description: i18n.translate('xpack.maps.visTypeAlias.description', {
    defaultMessage: 'Create and style maps with multiple layers and indices.',
  }),
  icon: 'map',
  stage: 'production' as VisualizationStage,
  order: 40,
  appExtensions: {
    visualizations: {
      docTypes: [MAP_SAVED_OBJECT_TYPE],
      searchFields: ['title^3'],
      client: (contentManagement: ContentManagementPublicStart) =>
        ({
          get: async (id: string) => {
            const { mapsVisualizationClient } = await import('./library/maps_visualization_client');
            return mapsVisualizationClient.get(id);
          },
          delete: async (id: string) => {
            const { mapsVisualizationClient } = await import('./library/maps_visualization_client');
            return mapsVisualizationClient.delete(id);
          },
          // TODO convert update to mapsVisualizationClient when library route exists
          update: async (request) => {
            const { getMapClient } = await import('./content_management');
            return getMapClient(contentManagement).update(request);
          },
        }) as BasicVisualizationClient,
      toListItem(mapItem: MapItem) {
        const { id, type, updatedAt, attributes, managed } = mapItem;
        const { title, description } = attributes;

        return {
          id,
          title,
          description,
          updatedAt,
          managed,
          editor: {
            editUrl: getEditPath(id),
            editApp: APP_ID,
          },
          icon: 'map',
          stage: 'production' as VisualizationStage,
          savedObjectType: type,
          typeTitle: APP_NAME,
        };
      },
    },
  },
};
