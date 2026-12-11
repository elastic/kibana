/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { SearchQuery } from '@kbn/content-management-plugin/common';
import type { ContentManagementPublicStart } from '@kbn/content-management-plugin/public';
import type { VisualizationClient } from '@kbn/visualizations-plugin/public/vis_types/vis_type_alias_registry';

import type { MapCrudTypes } from '../../common/content_management';
import { CONTENT_ID as contentTypeId } from '../../common/content_management';
import { getContentManagement } from '../kibana_services';
import type { MapAttributes } from '../../server';

export function getMapClient(
  cm: ContentManagementPublicStart = getContentManagement()
): Pick<VisualizationClient<'map', MapAttributes>, 'search'> {
  const search = async (query: SearchQuery = {}, options?: MapCrudTypes['SearchOptions']) => {
    return cm.client.search<MapCrudTypes['SearchIn'], MapCrudTypes['SearchOut']>({
      contentTypeId,
      query,
      options,
    });
  };

  return {
    search,
  } as Pick<VisualizationClient<'map', MapAttributes>, 'search'>;
}
