/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { i18n } from '@kbn/i18n';
import type { FileLayer } from '@elastic/ems-client';
import type { IUiSettingsClient } from '@kbn/core/public';
import type { Datatable } from '@kbn/expressions-plugin/public';
import type { FormatFactory } from '@kbn/field-formats-plugin/common';
import type { ViewMode } from '@kbn/presentation-publishing';
import { CUSTOM_PALETTE } from '@kbn/coloring';
import type { VectorLayerDescriptor } from '../../../common';
import type { OrdinalColorStop } from '../../../common/descriptor_types';
import {
  FIELD_ORIGIN,
  LAYER_TYPE,
  SOURCE_TYPES,
  STYLE_TYPE,
  COLOR_MAP_TYPE,
  VECTOR_STYLES,
} from '../../../common';
import { emsWorldLayerId, LAYER_STYLE_TYPE } from '../../../common/constants';
import type { ChoroplethChartConfig, ChoroplethChartProps } from './types';
import { getEmsSuggestion } from './get_ems_suggestion';
import { PassiveMap } from '../passive_map';

/** Converts a Lens custom absolute palette into Maps ordinal color stops (inclusive lower bounds). */
export function toCustomColorRamp(
  palette: ChoroplethChartConfig['palette'],
  data: Datatable,
  valueAccessor: string
): OrdinalColorStop[] | undefined {
  const params = palette?.params;
  if (palette?.name !== CUSTOM_PALETTE || params?.rangeType !== 'number') {
    return undefined;
  }
  const colorStops = params.colorStops;
  if (!colorStops?.length) {
    return undefined;
  }

  let minDataValue: number | undefined;
  for (const row of data.rows) {
    const value = row[valueAccessor];
    if (typeof value === 'number' && Number.isFinite(value)) {
      minDataValue = minDataValue === undefined ? value : Math.min(minDataValue, value);
    }
  }

  const ramp: OrdinalColorStop[] = [];
  for (let i = 0; i < colorStops.length; i++) {
    const { color } = colorStops[i];
    let stop: number | null | undefined = colorStops[i].stop;
    if (stop == null && i === 0) {
      const upper = params.stops?.[0]?.stop;
      if (typeof upper === 'number' && Number.isFinite(upper)) {
        stop =
          upper > 0 && (minDataValue === undefined || minDataValue >= 0)
            ? 0
            : Math.min(minDataValue ?? upper, upper) - 1;
      }
    }
    if (typeof stop !== 'number' || !Number.isFinite(stop) || !color) {
      return undefined;
    }
    if (ramp.length > 0 && stop <= ramp[ramp.length - 1].stop) {
      return undefined;
    }
    ramp.push({ stop, color });
  }
  return ramp.length ? ramp : undefined;
}

interface Props extends ChoroplethChartProps {
  formatFactory: FormatFactory;
  uiSettings: IUiSettingsClient;
  emsFileLayers: FileLayer[];
  onRenderComplete: () => void;
  interactive?: boolean;
  viewMode: ViewMode;
}

export function ChoroplethChart({
  data,
  args,
  formatFactory,
  uiSettings,
  emsFileLayers,
  onRenderComplete,
  interactive = true,
  viewMode,
}: Props) {
  if (!args.regionAccessor || !args.valueAccessor) {
    return null;
  }

  let emsLayerId = args.emsLayerId ? args.emsLayerId : emsWorldLayerId;
  let emsField = args.emsField ? args.emsField : 'iso2';
  if (!args.emsLayerId || !args.emsField) {
    const emsSuggestion = getEmsSuggestion(emsFileLayers, data, args.regionAccessor);
    if (emsSuggestion) {
      emsLayerId = emsSuggestion.layerId;
      emsField = emsSuggestion.field;
    }
  }

  const emsLayerLabel = getEmsLayerLabel(emsLayerId, emsFileLayers);
  const customColorRamp = toCustomColorRamp(args.palette, data, args.valueAccessor);

  const choroplethLayer: VectorLayerDescriptor = {
    id: args.layerId,
    label: emsLayerLabel
      ? i18n.translate('xpack.maps.lens.choroplethChart.choroplethLayerLabel', {
          defaultMessage: '{emsLayerLabel} by {accessorLabel}',
          values: {
            emsLayerLabel,
            accessorLabel: getAccessorLabel(data, args.valueAccessor),
          },
        })
      : '',
    joins: [
      {
        left_field: emsField,
        right: {
          id: args.valueAccessor,
          type: SOURCE_TYPES.TABLE_SOURCE,
          __rows: data.rows,
          __columns: [
            {
              name: args.regionAccessor,
              label: getAccessorLabel(data, args.regionAccessor),
              type: 'string',
            },
            {
              name: args.valueAccessor,
              label: getAccessorLabel(data, args.valueAccessor),
              type: 'number',
            },
          ],
          // Right join/term is the field in the doc you’re trying to join it to (foreign key - e.g. US)
          term: args.regionAccessor,
        } as { id: string; type: string; [key: string]: unknown },
      },
    ],
    sourceDescriptor: {
      type: SOURCE_TYPES.EMS_FILE,
      id: emsLayerId,
      tooltip_properties: [emsField],
    },
    style: {
      type: LAYER_STYLE_TYPE.VECTOR,
      properties: {
        [VECTOR_STYLES.FILL_COLOR]: {
          type: STYLE_TYPE.DYNAMIC,
          options: {
            color: 'Blue to Red',
            color_category: 'palette_0',
            field_meta_options: { is_enabled: true, sigma: 3 },
            type: COLOR_MAP_TYPE.ORDINAL,
            field: {
              name: args.valueAccessor,
              origin: FIELD_ORIGIN.JOIN,
            },
            use_custom_color_ramp: Boolean(customColorRamp),
            ...(customColorRamp ? { custom_color_ramp: customColorRamp } : {}),
          },
        },
        [VECTOR_STYLES.LINE_COLOR]: {
          type: STYLE_TYPE.STATIC,
          options: {
            color: '#3d3d3d',
          },
        },
        [VECTOR_STYLES.LINE_WIDTH]: { type: STYLE_TYPE.STATIC, options: { size: 1 } },
      },
      is_time_aware: false,
    },
    type: LAYER_TYPE.GEOJSON_VECTOR,
  };

  return (
    <PassiveMap
      passiveLayer={choroplethLayer}
      onRenderComplete={onRenderComplete}
      interactive={interactive}
      viewMode={viewMode}
    />
  );
}

function getAccessorLabel(table: Datatable, accessor: string) {
  const column = table.columns.find((col) => {
    return col.id === accessor;
  });
  return column ? column.name : accessor;
}

function getEmsLayerLabel(emsLayerId: string, emsFileLayers: FileLayer[]): string | null {
  const fileLayer = emsFileLayers.find((file) => {
    return file.getId() === emsLayerId;
  });
  return fileLayer ? fileLayer.getDisplayName() : null;
}
