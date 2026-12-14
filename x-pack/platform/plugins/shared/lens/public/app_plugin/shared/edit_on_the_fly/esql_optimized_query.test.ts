/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FormBasedLayer } from '@kbn/lens-common';

import { layerTypes } from '../../..';
import type { ConvertibleLayer } from './esql_conversion_types';
import { addOptimizedQueries, hasTopNDimension } from './esql_optimized_query';
import { hasQueryChoice } from './esql_query_choice';

const exactQuery =
  'FROM logs | STATS AVG(bytes) BY host.keyword | SORT `AVG(bytes)` DESC | LIMIT 3';

const buildFormBasedLayer = (operationTypes: string[]): FormBasedLayer =>
  ({
    indexPatternId: 'logs',
    columnOrder: operationTypes.map((_, index) => `col${index}`),
    columns: Object.fromEntries(
      operationTypes.map((operationType, index) => [`col${index}`, { operationType }])
    ),
  }) as unknown as FormBasedLayer;

const buildConvertibleLayer = (overrides: Partial<ConvertibleLayer> = {}): ConvertibleLayer => ({
  id: 'layer1',
  icon: 'layers',
  name: 'Layer 1',
  type: layerTypes.DATA,
  query: exactQuery,
  isConvertibleToEsql: true,
  conversionData: { esAggsIdMap: {}, partialRows: false },
  ...overrides,
});

describe('esql optimized query', () => {
  describe('hasTopNDimension', () => {
    it('is true when the layer has a Top values column', () => {
      expect(hasTopNDimension(buildFormBasedLayer(['terms', 'average']))).toBe(true);
    });

    it('is false when the layer has no Top values column', () => {
      expect(hasTopNDimension(buildFormBasedLayer(['date_histogram', 'average']))).toBe(false);
    });
  });

  describe('addOptimizedQueries', () => {
    it('offers the optimized and the exact query for a single data layer with a top N dimension', () => {
      const [layer] = addOptimizedQueries([buildConvertibleLayer()], {
        layer1: buildFormBasedLayer(['terms', 'average']),
      });

      expect(layer.optimizedQuery).toEqual(expect.any(String));
      expect(layer.query).toBe(exactQuery);
      expect(hasQueryChoice(layer)).toBe(true);
    });

    it('makes the optimized query differ from the exact one by dropping the top N', () => {
      const [layer] = addOptimizedQueries([buildConvertibleLayer()], {
        layer1: buildFormBasedLayer(['terms', 'average']),
      });
      const optimized = layer.optimizedQuery;

      expect(optimized).toBeDefined();
      expect(optimized).not.toEqual(exactQuery);
      expect(optimized).not.toMatch(/SORT|LIMIT/);
    });

    it('does not offer a choice without a top N dimension', () => {
      const layers = [buildConvertibleLayer()];

      expect(
        addOptimizedQueries(layers, { layer1: buildFormBasedLayer(['date_histogram', 'average']) })
      ).toEqual(layers);
    });

    it('does not offer a choice when the chart has several data layers', () => {
      const layers = [buildConvertibleLayer(), buildConvertibleLayer({ id: 'layer2' })];

      const result = addOptimizedQueries(layers, {
        layer1: buildFormBasedLayer(['terms', 'average']),
        layer2: buildFormBasedLayer(['terms', 'average']),
      });

      expect(result.some(hasQueryChoice)).toBe(false);
    });

    it('does not offer a choice when the data layer cannot be converted', () => {
      const layers = [buildConvertibleLayer({ isConvertibleToEsql: false })];

      expect(
        addOptimizedQueries(layers, { layer1: buildFormBasedLayer(['terms', 'average']) })
      ).toEqual(layers);
    });

    it('keeps non-data layers unchanged next to the data layer that offers a choice', () => {
      const annotationLayer = buildConvertibleLayer({
        id: 'annotations',
        type: layerTypes.ANNOTATIONS,
        query: '',
        isConvertibleToEsql: false,
      });

      const result = addOptimizedQueries([buildConvertibleLayer(), annotationLayer], {
        layer1: buildFormBasedLayer(['terms', 'average']),
      });

      expect(hasQueryChoice(result[0])).toBe(true);
      expect(result[1]).toBe(annotationLayer);
    });
  });
});
