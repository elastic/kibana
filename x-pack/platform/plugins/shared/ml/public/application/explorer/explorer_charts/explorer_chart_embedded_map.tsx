/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState, useEffect } from 'react';
import { useEuiTheme } from '@elastic/eui';
import type { LayerDescriptor } from '@kbn/maps-plugin/common';
import { INITIAL_LOCATION } from '@kbn/maps-plugin/common';
import type { Dictionary } from '@kbn/ml-common-types/common';
import { getMLAnomaliesActualLayer, getMLAnomaliesTypicalLayer } from './map_config';
import { useMlKibana } from '../../contexts/kibana';
interface Props {
  seriesConfig: Dictionary<any>;
}

export function EmbeddedMapComponentWrapper({ seriesConfig }: Props) {
  const { euiTheme } = useEuiTheme();
  const {
    services: { maps: mapsPlugin },
  } = useMlKibana();

  const [layerList, setLayerList] = useState<LayerDescriptor[]>([]);

  useEffect(() => {
    if (seriesConfig.mapData && seriesConfig.mapData.length > 0) {
      setLayerList([
        getMLAnomaliesActualLayer(seriesConfig.mapData, euiTheme),
        getMLAnomaliesTypicalLayer(seriesConfig.mapData),
      ]);
    }
  }, [seriesConfig, euiTheme]);

  return mapsPlugin ? (
    <div data-test-subj="xpack.ml.explorer.embeddedMap" style={{ width: '100%', height: 300 }}>
      <mapsPlugin.Map
        layerList={layerList}
        hideFilterActions={true}
        mapSettings={{
          initial_location: INITIAL_LOCATION.AUTO_FIT_TO_BOUNDS,
          auto_fit_to_data_bounds: true,
        }}
      />
    </div>
  ) : null;
}
