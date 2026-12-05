/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-mocks';
import type { IsomerDrawing } from '@kbn/isomer-plugin/server';
import { CHART_NODE_TYPES, createChartAssetSources } from './chart_asset_source';

const context = {
  request: httpServerMock.createKibanaRequest(),
  spaceId: 'default',
  agentId: 'agent-1',
  maxBytes: 100,
};

const chart = { type: 'xyChart', title: 'Requests' };

describe('createChartAssetSources', () => {
  it('has a source for each chart type', () => {
    const sources = createChartAssetSources({ getDrawing: jest.fn() });

    expect(sources.map(({ nodeType }) => nodeType)).toEqual([...CHART_NODE_TYPES]);
  });

  it('draws the node alone as a 2x PNG', async () => {
    const drawPng = jest.fn().mockResolvedValue(Buffer.from('png'));
    const getDrawing = jest.fn().mockResolvedValue({ drawPng } as unknown as IsomerDrawing);
    const [source] = createChartAssetSources({ getDrawing });

    expect(await source.load(chart, context)).toEqual({
      data: Buffer.from('png'),
      mimeType: 'image/png',
      filename: 'xyChart.png',
    });
    expect(drawPng).toHaveBeenCalledWith({ type: 'view', body: [chart] }, { width: 520, scale: 2 });
  });

  it('rejects when server drawing is off', async () => {
    const getDrawing = jest.fn().mockRejectedValue(new Error('Server drawing is off'));
    const [source] = createChartAssetSources({ getDrawing });

    await expect(source.load(chart, context)).rejects.toThrow('Server drawing is off');
  });
});
