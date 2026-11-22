/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IsomerDrawing } from '@kbn/isomer-plugin/server';
import type { SlackAssetSource } from './slack_assets';

/** The charts pack's nodes that server drawing draws. A `tagCloud` has no server drawing, so it stays text. */
export const CHART_NODE_TYPES = [
  'xyChart',
  'partitionChart',
  'metric',
  'legacyMetric',
  'gauge',
  'heatmap',
] as const;

/** A chart with no size from its host draws 480 wide, and the card frame pads it by 20 on each side. */
const PAGE_WIDTH = 520;

/** Draws chart nodes as PNGs with the `isomer` plugin's server drawing, one source per chart type. */
export const createChartAssetSources = ({
  getDrawing,
}: {
  getDrawing: () => Promise<IsomerDrawing>;
}): SlackAssetSource[] =>
  CHART_NODE_TYPES.map((nodeType) => ({
    nodeType,
    load: async (node) => {
      const { drawPng } = await getDrawing();

      return {
        data: await drawPng({ type: 'view', body: [node] }, { width: PAGE_WIDTH, scale: 2 }),
        mimeType: 'image/png',
        filename: `${nodeType}.png`,
      };
    },
  }));
