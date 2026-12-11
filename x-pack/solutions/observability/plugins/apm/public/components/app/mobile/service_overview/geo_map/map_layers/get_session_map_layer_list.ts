/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  EMSFileSourceDescriptor,
  LayerDescriptor as BaseLayerDescriptor,
  VectorLayerDescriptor as BaseVectorLayerDescriptor,
} from '@kbn/maps-plugin/common';
import { AGG_TYPE, LAYER_TYPE, SOURCE_TYPES } from '@kbn/maps-plugin/common';
import { v4 as uuidv4 } from 'uuid';
import type { MapsStartApi } from '@kbn/maps-plugin/public';
import { i18n } from '@kbn/i18n';
import {
  CLIENT_GEO_COUNTRY_ISO_CODE,
  CLIENT_GEO_REGION_ISO_CODE,
  SESSION_ID,
} from '../../../../../../../common/es_fields/apm';
import { getLayerStyle, PalleteColors } from './get_map_layer_style';
import type { StyleColorParams } from './style_color_params';

interface VectorLayerDescriptor extends BaseVectorLayerDescriptor {
  sourceDescriptor: EMSFileSourceDescriptor;
}

const PER_COUNTRY_LAYER_ID = 'per_country';
const PER_REGION_LAYER_ID = 'per_region';
const COUNTRY_NAME = 'name';
const SESSION_PER_COUNTRY = `__kbnjoin__cardinality_of_session.id__${PER_COUNTRY_LAYER_ID}`;
const SESSION_PER_REGION = `__kbnjoin__cardinality_of_session.id__${PER_REGION_LAYER_ID}`;

const label = i18n.translate('xpack.apm.serviceOverview.embeddedMap.session.metric.label', {
  defaultMessage: 'Sessions',
});
export function getSessionMapLayerList(
  maps: MapsStartApi | undefined,
  dataViewId: string,
  styleColors: StyleColorParams
) {
  const sessionsByCountryLayer: VectorLayerDescriptor = {
    joins: [
      {
        left_field: 'iso2',
        right: {
          type: SOURCE_TYPES.ES_TERM_SOURCE,
          id: PER_COUNTRY_LAYER_ID,
          term: CLIENT_GEO_COUNTRY_ISO_CODE,
          metrics: [
            {
              type: AGG_TYPE.UNIQUE_COUNT,
              field: SESSION_ID,
              label,
            },
          ],
          index_pattern_id: dataViewId,
          apply_global_query: true,
          apply_global_time: true,
          apply_force_refresh: true,
        },
      },
    ],
    sourceDescriptor: {
      type: SOURCE_TYPES.EMS_FILE,
      id: 'world_countries',
      tooltip_properties: [COUNTRY_NAME],
    },
    style: getLayerStyle(SESSION_PER_COUNTRY, PalleteColors.BluetoRed, styleColors),
    id: uuidv4(),
    label: i18n.translate('xpack.apm.serviceOverview.embeddedMap.sessionCountry.metric.label', {
      defaultMessage: 'Sessions per country',
    }),
    min_zoom: 0,
    max_zoom: 2,
    alpha: 0.75,
    visible: true,
    type: LAYER_TYPE.GEOJSON_VECTOR,
  };

  const sessionsByRegionLayer: VectorLayerDescriptor = {
    joins: [
      {
        left_field: 'region_iso_code',
        right: {
          type: SOURCE_TYPES.ES_TERM_SOURCE,
          id: PER_REGION_LAYER_ID,
          term: CLIENT_GEO_REGION_ISO_CODE,
          metrics: [
            {
              type: AGG_TYPE.UNIQUE_COUNT,
              field: SESSION_ID,
              label,
            },
          ],
          index_pattern_id: dataViewId,
          apply_global_query: true,
          apply_global_time: true,
          apply_force_refresh: true,
        },
      },
    ],
    sourceDescriptor: {
      type: SOURCE_TYPES.EMS_FILE,
      id: 'administrative_regions_lvl2',
      tooltip_properties: ['region_iso_code'],
    },
    style: getLayerStyle(SESSION_PER_REGION, PalleteColors.YellowtoRed, styleColors),
    id: uuidv4(),
    label: i18n.translate('xpack.apm.serviceOverview.embeddedMap.sessionRegion.metric.label', {
      defaultMessage: 'Sessions per region',
    }),
    min_zoom: 1,
    max_zoom: 24,
    alpha: 0.75,
    visible: true,
    type: LAYER_TYPE.GEOJSON_VECTOR,
  };

  return [sessionsByRegionLayer, sessionsByCountryLayer] as BaseLayerDescriptor[];
}
