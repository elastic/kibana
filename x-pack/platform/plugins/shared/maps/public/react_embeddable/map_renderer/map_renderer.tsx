/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useMemo, useRef } from 'react';
import { BehaviorSubject } from 'rxjs';
import type { Filter, Query, TimeRange } from '@kbn/es-query';
import { EmbeddableRenderer } from '@kbn/embeddable-plugin/public';
import { useSearchApi } from '@kbn/presentation-publishing';
import type {
  LayerDescriptor,
  MapCenterAndZoom,
  MapSettings,
} from '../../../common/descriptor_types';
import { createBasemapLayerDescriptor } from '../../classes/layers/create_basemap_layer_descriptor';
import type { MapApi } from '../types';
import { MAP_SAVED_OBJECT_TYPE } from '../../../common/constants';
import type { MapEmbeddableState } from '../../../common';
import { hasCamelCasedSource } from '../../../common/content_management/has_camel_cased_source';
import { transformLayersOut } from '../../../common/content_management/transform_layers_out';
import type { StoredLayer } from '../../../server';
import type { RenderToolTipContent } from '../../classes/tooltips/tooltip_property';
import { MAP_RENDERER_TYPE } from './types';

function normalizeLayerList(layerList: LayerDescriptor[]) {
  return hasCamelCasedSource(layerList)
    ? (transformLayersOut(layerList as unknown as StoredLayer[]) as unknown as LayerDescriptor[])
    : layerList;
}

function getLayers(layerList: LayerDescriptor[]) {
  const basemapLayer = createBasemapLayerDescriptor();
  return basemapLayer ? [basemapLayer, ...layerList] : layerList;
}

export interface Props {
  title?: string;
  filters?: Filter[];
  query?: Query;
  timeRange?: TimeRange;
  layerList: LayerDescriptor[];
  mapSettings?: Partial<MapSettings>;
  hideFilterActions?: boolean;
  isLayerTOCOpen?: boolean;
  mapCenter?: MapCenterAndZoom;
  getTooltipRenderer?: () => RenderToolTipContent;
  onApiAvailable?: (api: MapApi) => void;
  interactive?: boolean;
}

export function MapRenderer(props: Props) {
  const mapApiRef = useRef<MapApi | undefined>(undefined);
  const beforeApiReadyLayerListRef = useRef<LayerDescriptor[] | undefined>(undefined);
  const viewMode$ = new BehaviorSubject(props.interactive === false ? 'non-interactive' : 'view');

  const layers = useMemo(() => getLayers(normalizeLayerList(props.layerList)), [props.layerList]);

  useEffect(() => {
    if (mapApiRef.current) {
      mapApiRef.current.setLayerList(layers);
    } else {
      beforeApiReadyLayerListRef.current = layers;
    }
  }, [layers]);

  const searchApi = useSearchApi({
    filters: props.filters,
    query: props.query,
    timeRange: props.timeRange,
  });

  return (
    <div className="mapEmbeddableContainer">
      <EmbeddableRenderer<MapEmbeddableState, MapApi>
        type={MAP_SAVED_OBJECT_TYPE}
        getParentApi={() => ({
          type: MAP_RENDERER_TYPE,
          viewMode$,
          getTooltipRenderer: props.getTooltipRenderer,
          hideFilterActions: props.hideFilterActions,
          getSerializedStateForChild: () => {
            return {
              attributes: {
                title: props.title ?? '',
                layers,
              },
              hidePanelTitles: !Boolean(props.title),
              isLayerTOCOpen:
                typeof props.isLayerTOCOpen === 'boolean' ? props.isLayerTOCOpen : false,
              mapCenter: props.mapCenter,
              mapSettings: props.mapSettings ?? {},
            };
          },
          ...searchApi,
        })}
        onApiAvailable={(api) => {
          mapApiRef.current = api;
          if (beforeApiReadyLayerListRef.current) {
            api.setLayerList(beforeApiReadyLayerListRef.current);
          }

          if (props.onApiAvailable) {
            props.onApiAvailable(api);
          }
        }}
        hidePanelChrome={true}
      />
    </div>
  );
}
