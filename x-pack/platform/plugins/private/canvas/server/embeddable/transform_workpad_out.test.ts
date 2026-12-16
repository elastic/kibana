/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { savedObjectsClientMock } from '@kbn/core/server/mocks';
import type { SavedObjectReference } from '@kbn/core/server';

import { fromExpression } from '@kbn/interpreter';
import { encode } from '../../common/lib/embeddable_dataurl';
import { DEFAULT_TIME_RANGE } from '../../common/lib';
import { embeddableService, logger } from '../kibana_services';

import { transformWorkpadOut } from './transform_workpad_out';
import { makeWorkpad, getDecodedConfig, getExpressionFunctionName } from './fixtures';
import { VISUALIZE_EMBEDDABLE_TYPE } from '@kbn/visualizations-common';

const mockLensTransforms = {
  transformOut: jest.fn((config: any, references: SavedObjectReference[]) => {
    return { ...config, savedObjectId: references[0].id };
  }),
};

const mockVisualizationTransforms = {
  transformOut: jest.fn((config: any, references: SavedObjectReference[]) => {
    return { ...config, savedObjectId: references[0].id };
  }),
};

const mockMapTransforms = {
  transformOut: jest.fn((config: any, references: SavedObjectReference[]) => {
    return { ...config, savedObjectId: references[0].id };
  }),
};

jest.mock('../kibana_services', () => ({
  embeddableService: {
    getTransforms: jest.fn((type: string) => {
      switch (type) {
        case 'lens-dashboard-app':
          return mockLensTransforms;
        case 'legacy_vis':
          return mockVisualizationTransforms;
        case 'map':
          return mockMapTransforms;
      }
    }),
  },
  logger: {
    warn: jest.fn(),
  },
}));

describe('transformWorkpadOut', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('does not apply transforms to non-embeddable elements', async () => {
    const expression = 'shape "square" | render';
    await transformWorkpadOut(makeWorkpad(expression), []);
    expect(embeddableService?.getTransforms).not.toHaveBeenCalled();
  });

  describe('embeddable', () => {
    it('applies transformOut to embeddable config', async () => {
      const expression = `embeddable type="lens" config="${encode({
        title: 'Test lens embeddable',
        savedObjectId: 'test-id',
      })}" | render`;
      const workpad = makeWorkpad(expression);

      const references = [
        { id: 'test-id', name: 'element-id:savedObjectRef', type: 'lens' },
        { id: 'test-id-3', name: 'other-element-id:savedObjectRef', type: 'lens' },
        { id: 'test-id-4', name: 'other-element-id:savedObjectRef', type: 'lens' },
        { id: 'test-id-5', name: 'other-element-id:savedObjectRef', type: 'lens' },
      ] as SavedObjectReference[];

      const transformedWorkpad = await transformWorkpadOut(workpad, references);
      expect(getDecodedConfig(transformedWorkpad)).toEqual({
        title: 'Test lens embeddable',
        savedObjectId: 'test-id',
      });
      expect(embeddableService.getTransforms).toHaveBeenCalledWith('lens-dashboard-app');
      expect(mockLensTransforms.transformOut).toHaveBeenCalledWith(
        { title: 'Test lens embeddable', savedObjectId: 'test-id' },
        [{ id: 'test-id', name: 'savedObjectRef', type: 'lens' }]
      );
    });

    it('applies transformOut to embeddable config with an explicit saved object id without references', async () => {
      const expression = `embeddable type="visualization" config="${encode({
        savedObjectId: 'embeddable-id',
        timeRange: DEFAULT_TIME_RANGE,
      })}" | render`;
      const workpad = makeWorkpad(expression);
      const references = [] as SavedObjectReference[];
      const transformedWorkpad = await transformWorkpadOut(workpad, references);
      expect(getExpressionFunctionName(transformedWorkpad)).toBe('embeddable');
      expect(getDecodedConfig(transformedWorkpad)).toEqual({
        timeRange: DEFAULT_TIME_RANGE,
        savedObjectId: 'embeddable-id',
      });
      expect(embeddableService.getTransforms).toHaveBeenCalledWith(VISUALIZE_EMBEDDABLE_TYPE);
      expect(mockVisualizationTransforms.transformOut).toHaveBeenCalledWith(
        { timeRange: DEFAULT_TIME_RANGE, savedObjectId: 'embeddable-id' },
        [
          {
            id: 'embeddable-id',
            name: 'savedObjectRef',
            type: 'visualization',
          },
        ]
      );
    });

    it('overrides the legacy reference names with savedObjectRef', async () => {
      const expression = `embeddable type="map" config="${encode({
        title: 'Test map embeddable',
        savedObjectId: 'embeddable.id',
      })}" | render`;
      const workpad = makeWorkpad(expression);
      const references = [{ id: 'test-id', name: 'element-id:embeddable.id', type: 'map' }];
      const transformedWorkpad = await transformWorkpadOut(workpad, references);
      expect(getDecodedConfig(transformedWorkpad)).toEqual({
        title: 'Test map embeddable',
        savedObjectId: 'test-id',
      });
      expect(embeddableService.getTransforms).toHaveBeenCalledWith('map');
      expect(mockMapTransforms.transformOut).toHaveBeenCalledWith(
        { title: 'Test map embeddable', savedObjectId: 'embeddable.id' },
        [{ id: 'test-id', name: 'savedObjectRef', type: 'map' }]
      );
    });
  });
});

describe('legacy expressions', () => {
  describe('savedLens', () => {
    it('migrates savedLens to an embeddable expression with transforms applied', async () => {
      const expression = 'savedLens id="savedLens.id" | render';
      const workpad = makeWorkpad(expression);
      const references = [{ id: 'lens-id', name: 'element-id:l0_savedLens.id', type: 'lens' }];
      const transformedWorkpad = await transformWorkpadOut(workpad, references);

      expect(getExpressionFunctionName(transformedWorkpad)).toBe('embeddable');
      expect(getDecodedConfig(transformedWorkpad)).toEqual({
        timeRange: DEFAULT_TIME_RANGE,
        savedObjectId: 'lens-id',
      });
      expect(embeddableService.getTransforms).toHaveBeenCalledWith('lens-dashboard-app');
      expect(mockLensTransforms.transformOut).toHaveBeenCalledWith(
        { timeRange: DEFAULT_TIME_RANGE, savedObjectId: 'savedLens.id' },
        [{ id: 'lens-id', name: 'savedObjectRef', type: 'lens' }]
      );
    });

    it('migrates savedLens with an explicit title', async () => {
      const expression = 'savedLens id="savedLens.id" title="My Lens" | render';
      const workpad = makeWorkpad(expression);
      const references = [{ id: 'lens-id', name: 'element-id:l1_savedLens.id', type: 'lens' }];
      const transformedWorkpad = await transformWorkpadOut(workpad, references);

      expect(getExpressionFunctionName(transformedWorkpad)).toBe('embeddable');
      expect(getDecodedConfig(transformedWorkpad)).toEqual({
        timeRange: DEFAULT_TIME_RANGE,
        title: 'My Lens',
        savedObjectId: 'lens-id',
      });
      expect(embeddableService.getTransforms).toHaveBeenCalledWith('lens-dashboard-app');
      expect(mockLensTransforms.transformOut).toHaveBeenCalledWith(
        { timeRange: DEFAULT_TIME_RANGE, title: 'My Lens', savedObjectId: 'savedLens.id' },
        [{ id: 'lens-id', name: 'savedObjectRef', type: 'lens' }]
      );
    });

    it('migrates savedLens with an explicit timerange', async () => {
      const expression =
        'savedLens id="savedLens.id" timerange={timerange from="now-7d" to="now"} | render';
      const workpad = makeWorkpad(expression);
      const references = [{ id: 'lens-id', name: 'element-id:l2_savedLens.id', type: 'lens' }];
      const transformedWorkpad = await transformWorkpadOut(workpad, references);

      expect(getExpressionFunctionName(transformedWorkpad)).toBe('embeddable');
      expect(getDecodedConfig(transformedWorkpad)).toEqual({
        timeRange: { from: 'now-7d', to: 'now' },
        savedObjectId: 'lens-id',
      });
      expect(embeddableService.getTransforms).toHaveBeenCalledWith('lens-dashboard-app');
      expect(mockLensTransforms.transformOut).toHaveBeenCalledWith(
        { timeRange: { from: 'now-7d', to: 'now' }, savedObjectId: 'savedLens.id' },
        [{ id: 'lens-id', name: 'savedObjectRef', type: 'lens' }]
      );
    });

    it('migrates savedLens with an explicit saved object id without references', async () => {
      const expression = 'savedLens id="lens-id" | render';
      const workpad = makeWorkpad(expression);
      const references = [] as SavedObjectReference[];
      const transformedWorkpad = await transformWorkpadOut(workpad, references);

      expect(getExpressionFunctionName(transformedWorkpad)).toBe('embeddable');
      expect(getDecodedConfig(transformedWorkpad)).toEqual({
        timeRange: DEFAULT_TIME_RANGE,
        savedObjectId: 'lens-id',
      });
      expect(embeddableService.getTransforms).toHaveBeenCalledWith('lens-dashboard-app');
      expect(mockLensTransforms.transformOut).toHaveBeenCalledWith(
        { timeRange: DEFAULT_TIME_RANGE, savedObjectId: 'lens-id' },
        [
          {
            id: 'lens-id',
            name: 'savedObjectRef',
            type: 'lens',
          },
        ]
      );
    });
  });

  describe('savedVisualization', () => {
    it('migrates savedVisualization to an embeddable expression with transforms applied', async () => {
      const expression = 'savedVisualization id="savedVisualization.id" | render';
      const workpad = makeWorkpad(expression);
      const references = [
        { id: 'vis-id', name: 'element-id:l0_savedVisualization.id', type: 'visualization' },
      ];
      const transformedWorkpad = await transformWorkpadOut(workpad, references);

      expect(getExpressionFunctionName(transformedWorkpad)).toBe('embeddable');
      expect(getDecodedConfig(transformedWorkpad)).toEqual({
        timeRange: DEFAULT_TIME_RANGE,
        savedObjectId: 'vis-id',
      });
      expect(embeddableService.getTransforms).toHaveBeenCalledWith(VISUALIZE_EMBEDDABLE_TYPE);
      expect(mockVisualizationTransforms.transformOut).toHaveBeenCalledWith(
        { timeRange: DEFAULT_TIME_RANGE, savedObjectId: 'savedVisualization.id' },
        [{ id: 'vis-id', name: 'savedObjectRef', type: 'visualization' }]
      );
    });

    it('migrates savedVisualization with an explicit title', async () => {
      const expression = 'savedVisualization id="savedVisualization.id" title="My Viz" | render';
      const workpad = makeWorkpad(expression);
      const references = [
        { id: 'vis-id', name: 'element-id:l1_savedVisualization.id', type: 'visualization' },
      ];
      const transformedWorkpad = await transformWorkpadOut(workpad, references);

      expect(getExpressionFunctionName(transformedWorkpad)).toBe('embeddable');
      expect(getDecodedConfig(transformedWorkpad)).toEqual({
        timeRange: DEFAULT_TIME_RANGE,
        title: 'My Viz',
        savedObjectId: 'vis-id',
      });
      expect(embeddableService.getTransforms).toHaveBeenCalledWith(VISUALIZE_EMBEDDABLE_TYPE);
      expect(mockVisualizationTransforms.transformOut).toHaveBeenCalledWith(
        { timeRange: DEFAULT_TIME_RANGE, title: 'My Viz', savedObjectId: 'savedVisualization.id' },
        [{ id: 'vis-id', name: 'savedObjectRef', type: 'visualization' }]
      );
    });

    it('migrates savedVisualization with an explicit timerange', async () => {
      const expression =
        'savedVisualization id="savedVisualization.id" timerange={timerange from="now-7d" to="now"} | render';
      const workpad = makeWorkpad(expression);
      const references = [
        { id: 'vis-id', name: 'element-id:l2_savedVisualization.id', type: 'visualization' },
      ];
      const transformedWorkpad = await transformWorkpadOut(workpad, references);

      expect(getExpressionFunctionName(transformedWorkpad)).toBe('embeddable');
      expect(getDecodedConfig(transformedWorkpad)).toEqual(
        expect.objectContaining({ timeRange: { from: 'now-7d', to: 'now' } })
      );
      expect(embeddableService.getTransforms).toHaveBeenCalledWith(VISUALIZE_EMBEDDABLE_TYPE);
      expect(mockVisualizationTransforms.transformOut).toHaveBeenCalledWith(
        { timeRange: { from: 'now-7d', to: 'now' }, savedObjectId: 'savedVisualization.id' },
        [{ id: 'vis-id', name: 'savedObjectRef', type: 'visualization' }]
      );
    });

    it('migrates savedVisualization with hideLegend=true', async () => {
      const expression = 'savedVisualization id="savedVisualization.id" hideLegend=true | render';
      const workpad = makeWorkpad(expression);
      const references = [
        { id: 'vis-id', name: 'element-id:l3_savedVisualization.id', type: 'visualization' },
      ];
      const transformedWorkpad = await transformWorkpadOut(workpad, references);

      expect(getExpressionFunctionName(transformedWorkpad)).toBe('embeddable');
      expect(getDecodedConfig(transformedWorkpad)).toEqual({
        timeRange: DEFAULT_TIME_RANGE,
        savedObjectId: 'vis-id',
        vis: {
          legendOpen: false,
        },
      });
      expect(embeddableService.getTransforms).toHaveBeenCalledWith(VISUALIZE_EMBEDDABLE_TYPE);
      expect(mockVisualizationTransforms.transformOut).toHaveBeenCalledWith(
        {
          timeRange: DEFAULT_TIME_RANGE,
          savedObjectId: 'savedVisualization.id',
          vis: { legendOpen: false },
        },
        [{ id: 'vis-id', name: 'savedObjectRef', type: 'visualization' }]
      );
    });

    it('migrates savedVisualization with an hideLegend=false', async () => {
      const expression = 'savedVisualization id="savedVisualization.id" hideLegend=false | render';
      const workpad = makeWorkpad(expression);
      const references = [
        { id: 'vis-id', name: 'element-id:l4_savedVisualization.id', type: 'visualization' },
      ];
      const transformedWorkpad = await transformWorkpadOut(workpad, references);

      expect(getExpressionFunctionName(transformedWorkpad)).toBe('embeddable');
      expect(getDecodedConfig(transformedWorkpad)).toEqual({
        timeRange: DEFAULT_TIME_RANGE,
        savedObjectId: 'vis-id',
      });
      expect(embeddableService.getTransforms).toHaveBeenCalledWith(VISUALIZE_EMBEDDABLE_TYPE);
      expect(mockVisualizationTransforms.transformOut).toHaveBeenCalledWith(
        { timeRange: DEFAULT_TIME_RANGE, savedObjectId: 'savedVisualization.id' },
        [{ id: 'vis-id', name: 'savedObjectRef', type: 'visualization' }]
      );
    });

    it('migrates savedVisualization with an explicit saved object id without references', async () => {
      const expression = 'savedVisualization id="vis-id" | render';
      const workpad = makeWorkpad(expression);
      const references = [] as SavedObjectReference[];
      const transformedWorkpad = await transformWorkpadOut(workpad, references);

      expect(getExpressionFunctionName(transformedWorkpad)).toBe('embeddable');
      expect(getDecodedConfig(transformedWorkpad)).toEqual({
        timeRange: DEFAULT_TIME_RANGE,
        savedObjectId: 'vis-id',
      });
      expect(embeddableService.getTransforms).toHaveBeenCalledWith(VISUALIZE_EMBEDDABLE_TYPE);
      expect(mockVisualizationTransforms.transformOut).toHaveBeenCalledWith(
        { timeRange: DEFAULT_TIME_RANGE, savedObjectId: 'vis-id' },
        [
          {
            id: 'vis-id',
            name: 'savedObjectRef',
            type: 'visualization',
          },
        ]
      );
    });
  });

  describe('savedMap', () => {
    it('migrates savedMap to an embeddable expression with transforms applied', async () => {
      const expression = 'savedMap id="savedMap.id" | render';
      const workpad = makeWorkpad(expression);
      const references = [{ id: 'map-id', name: 'element-id:l0_savedMap.id', type: 'map' }];
      const transformedWorkpad = await transformWorkpadOut(workpad, references);

      expect(getExpressionFunctionName(transformedWorkpad)).toBe('embeddable');
      expect(getDecodedConfig(transformedWorkpad)).toEqual({
        timeRange: DEFAULT_TIME_RANGE,
        savedObjectId: 'map-id',
        hiddenLayers: [],
      });
      expect(embeddableService.getTransforms).toHaveBeenCalledWith('map');
      expect(mockMapTransforms.transformOut).toHaveBeenCalledWith(
        {
          timeRange: DEFAULT_TIME_RANGE,
          hiddenLayers: [],
          savedObjectId: 'savedMap.id',
        },
        [{ id: 'map-id', name: 'savedObjectRef', type: 'map' }]
      );
    });

    it('migrates savedMap with an explicit title', async () => {
      const expression = 'savedMap id="savedMap.id" title="My Map" | render';
      const workpad = makeWorkpad(expression);
      const references = [{ id: 'map-id', name: 'element-id:l1_savedMap.id', type: 'map' }];
      const transformedWorkpad = await transformWorkpadOut(workpad, references);

      expect(getExpressionFunctionName(transformedWorkpad)).toBe('embeddable');
      expect(getDecodedConfig(transformedWorkpad)).toEqual({
        timeRange: DEFAULT_TIME_RANGE,
        savedObjectId: 'map-id',
        hiddenLayers: [],
        title: 'My Map',
      });
      expect(embeddableService.getTransforms).toHaveBeenCalledWith('map');
      expect(mockMapTransforms.transformOut).toHaveBeenCalledWith(
        { timeRange: DEFAULT_TIME_RANGE, savedObjectId: 'savedMap.id', hiddenLayers: [] },
        [{ id: 'map-id', name: 'savedObjectRef', type: 'map' }]
      );
    });

    it('migrates savedMap with an explicit timerange', async () => {
      const expression =
        'savedMap id="savedMap.id" timerange={timerange from="now-7d" to="now"} | render';
      const workpad = makeWorkpad(expression);
      const references = [{ id: 'map-id', name: 'element-id:l2_savedMap.id', type: 'map' }];
      const transformedWorkpad = await transformWorkpadOut(workpad, references);
      expect(getExpressionFunctionName(transformedWorkpad)).toBe('embeddable');
      expect(getDecodedConfig(transformedWorkpad)).toEqual({
        timeRange: { from: 'now-7d', to: 'now' },
        savedObjectId: 'map-id',
        hiddenLayers: [],
      });
      expect(embeddableService.getTransforms).toHaveBeenCalledWith('map');
      expect(mockMapTransforms.transformOut).toHaveBeenCalledWith(
        {
          timeRange: { from: 'now-7d', to: 'now' },
          savedObjectId: 'savedMap.id',
          hiddenLayers: [],
        },
        [{ id: 'map-id', name: 'savedObjectRef', type: 'map' }]
      );
    });

    it('migrates savedMap with an explicit hideLayer', async () => {
      const expression =
        'savedMap id="savedMap.id" hideLayer="layer-id-1" hideLayer="layer-id-2" | render';
      const workpad = makeWorkpad(expression);
      const references = [{ id: 'map-id', name: 'element-id:l3_savedMap.id', type: 'map' }];
      const transformedWorkpad = await transformWorkpadOut(workpad, references);

      expect(getExpressionFunctionName(transformedWorkpad)).toBe('embeddable');
      expect(getDecodedConfig(transformedWorkpad)).toEqual({
        timeRange: DEFAULT_TIME_RANGE,
        savedObjectId: 'map-id',
        hiddenLayers: ['layer-id-1', 'layer-id-2'],
      });
      expect(embeddableService.getTransforms).toHaveBeenCalledWith('map');
      expect(mockMapTransforms.transformOut).toHaveBeenCalledWith(
        {
          timeRange: DEFAULT_TIME_RANGE,
          savedObjectId: 'savedMap.id',
          hiddenLayers: ['layer-id-1', 'layer-id-2'],
        },
        [{ id: 'map-id', name: 'savedObjectRef', type: 'map' }]
      );
    });

    it('migrates savedMap with an explicit center', async () => {
      const expression =
        'savedMap id="savedMap.id" center={mapCenter lat=37.7749 lon=-122.4194 zoom=12} | render';
      const workpad = makeWorkpad(expression);
      const references = [{ id: 'map-id', name: 'element-id:l4_savedMap.id', type: 'map' }];
      const transformedWorkpad = await transformWorkpadOut(workpad, references);
      expect(getExpressionFunctionName(transformedWorkpad)).toBe('embeddable');
      expect(getDecodedConfig(transformedWorkpad)).toEqual({
        timeRange: DEFAULT_TIME_RANGE,
        savedObjectId: 'map-id',
        hiddenLayers: [],
        mapCenter: {
          lat: 37.7749,
          lon: -122.4194,
          zoom: 12,
        },
      });
      expect(embeddableService.getTransforms).toHaveBeenCalledWith('map');
      expect(mockMapTransforms.transformOut).toHaveBeenCalledWith(
        {
          timeRange: DEFAULT_TIME_RANGE,
          savedObjectId: 'savedMap.id',
          mapCenter: { lat: 37.7749, lon: -122.4194, zoom: 12 },
          hiddenLayers: [],
        },
        [{ id: 'map-id', name: 'savedObjectRef', type: 'map' }]
      );
    });

    it('migrates savedMap with an explicit saved object id without references', async () => {
      const expression = 'savedMap id="map-id" | render';
      const workpad = makeWorkpad(expression);
      const references = [] as SavedObjectReference[];
      const transformedWorkpad = await transformWorkpadOut(workpad, references);

      expect(getExpressionFunctionName(transformedWorkpad)).toBe('embeddable');
      expect(getDecodedConfig(transformedWorkpad)).toEqual({
        timeRange: DEFAULT_TIME_RANGE,
        savedObjectId: 'map-id',
        hiddenLayers: [],
      });
      expect(embeddableService.getTransforms).toHaveBeenCalledWith('map');
      expect(mockMapTransforms.transformOut).toHaveBeenCalledWith(
        { timeRange: DEFAULT_TIME_RANGE, savedObjectId: 'map-id', hiddenLayers: [] },
        [
          {
            id: 'map-id',
            name: 'savedObjectRef',
            type: 'map',
          },
        ]
      );
    });
  });

  it('logs warnings when transformation fails and returns the original embeddable config', async () => {
    (mockLensTransforms.transformOut as jest.Mock).mockImplementationOnce(() => {
      throw new Error('Transform failed');
    });

    const expression = `embeddable type="lens" config="${encode({
      title: 'Test',
      savedObjectId: 'embeddable-id',
    })}" | render`;
    const workpad = makeWorkpad(expression);
    const references = [] as SavedObjectReference[];
    const transformedWorkpad = await transformWorkpadOut(workpad, references);

    expect(getDecodedConfig(transformedWorkpad)).toEqual({
      title: 'Test',
      savedObjectId: 'embeddable-id',
    });
    expect(logger.warn).toHaveBeenCalledWith(
      'Error transforming element [element-id] out: Transform failed'
    );
  });
});

describe('transformWorkpadOut panel type migrations', () => {
  const workpad = makeWorkpad(
    `embeddable type="visualization" config="${encode({ title: 'Legacy vis' })}" | render`
  );
  const references = [
    { id: 'vis-id', name: 'element-id:savedObjectRef', type: 'visualization' },
  ] as SavedObjectReference[];
  const getEmbeddableType = (transformedWorkpad: typeof workpad) =>
    fromExpression(transformedWorkpad.pages[0].elements[0].expression).chain[0].arguments.type[0];
  const getReplacementPanel = jest.fn();
  const getTransforms = jest.mocked(embeddableService.getTransforms);
  const getTransformsImplementation = getTransforms.getMockImplementation();

  beforeEach(() => {
    jest.clearAllMocks();
    getTransforms.mockImplementation((type: string) => ({
      ...getTransformsImplementation?.(type),
      getReplacementPanel,
    }));
    getReplacementPanel.mockReturnValue({ type: 'vega', config: { title: 'Migrated' } });
  });

  afterAll(() => {
    getTransforms.mockImplementation(getTransformsImplementation);
  });

  it('replaces the embeddable type and config with panel replacement options', async () => {
    const transformedWorkpad = await transformWorkpadOut(workpad, references, {
      replacementPanelContext: {},
    });

    expect(getEmbeddableType(transformedWorkpad)).toBe('vega');
    expect(getDecodedConfig(transformedWorkpad)).toEqual({ title: 'Migrated', type: 'vega' });
    expect(getReplacementPanel).toHaveBeenCalledWith(
      { title: 'Legacy vis', savedObjectId: 'vis-id' },
      {}
    );
  });

  it('does not replace without panel replacement options', async () => {
    const transformedWorkpad = await transformWorkpadOut(workpad, references);

    expect(getEmbeddableType(transformedWorkpad)).toBe(VISUALIZE_EMBEDDABLE_TYPE);
    expect(getReplacementPanel).not.toHaveBeenCalled();
  });

  it('keeps the transformed element and logs a warning when the migration throws', async () => {
    getReplacementPanel.mockImplementation(() => {
      throw new Error('Migration failed');
    });

    const transformedWorkpad = await transformWorkpadOut(workpad, references, {
      replacementPanelContext: {},
    });

    expect(getEmbeddableType(transformedWorkpad)).toBe(VISUALIZE_EMBEDDABLE_TYPE);
    expect(getDecodedConfig(transformedWorkpad)).toEqual({
      title: 'Legacy vis',
      savedObjectId: 'vis-id',
    });
    expect(logger.warn).toHaveBeenCalledWith(
      'Error transforming element [element-id] out: Migration failed'
    );
  });

  it('awaits an async replacement', async () => {
    getReplacementPanel.mockResolvedValue({ type: 'vega', config: { title: 'Async' } });

    const transformedWorkpad = await transformWorkpadOut(workpad, references, {
      replacementPanelContext: {},
    });

    expect(getEmbeddableType(transformedWorkpad)).toBe('vega');
    expect(getDecodedConfig(transformedWorkpad)).toEqual({ title: 'Async', type: 'vega' });
  });

  it('keeps the transformed element and logs a warning when an async replacement rejects', async () => {
    getReplacementPanel.mockRejectedValue(new Error('Read failed'));

    const transformedWorkpad = await transformWorkpadOut(workpad, references, {
      replacementPanelContext: {},
    });

    expect(getEmbeddableType(transformedWorkpad)).toBe(VISUALIZE_EMBEDDABLE_TYPE);
    expect(logger.warn).toHaveBeenCalledWith(
      'Error transforming element [element-id] out: Read failed'
    );
  });

  it('passes the saved objects client to the replacement', async () => {
    const savedObjectsClient = savedObjectsClientMock.create();

    await transformWorkpadOut(workpad, references, {
      replacementPanelContext: { savedObjectsClient },
    });

    expect(getReplacementPanel).toHaveBeenCalledWith(expect.any(Object), { savedObjectsClient });
  });

  it('migrates the stored config of a type without transformOut', async () => {
    const transformedWorkpad = await transformWorkpadOut(
      makeWorkpad(
        `embeddable type="no_transforms" config="${encode({ title: 'Stored' })}" | render`
      ),
      [],
      { replacementPanelContext: {} }
    );

    expect(getEmbeddableType(transformedWorkpad)).toBe('vega');
    expect(getReplacementPanel).toHaveBeenCalledWith({ title: 'Stored' }, {});
  });
});
