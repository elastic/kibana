/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod';
import { LAYER_TYPE } from '../../../../common';
import {
  clearSourceRegistry,
  registerSource,
} from '../../../../common/content_management/source_registry';
import { rasterLayerSchema, vectorLayerSchema } from './layer_schemas';

const schema = z.object({ type: z.literal('MY_SOURCE'), my_key: z.string() }).strict();

beforeEach(() => {
  clearSourceRegistry();
  registerSource({
    type: 'MY_SOURCE',
    layerTypes: [LAYER_TYPE.GEOJSON_VECTOR],
    schema,
    transformOut: (stored) => stored as z.infer<typeof schema>,
  });
});

function vectorLayer(sourceDescriptor: object, type = LAYER_TYPE.GEOJSON_VECTOR) {
  return { id: '1', type, sourceDescriptor };
}

test('should accept registered source that matches its schema', () => {
  expect(vectorLayerSchema.safeParse(vectorLayer({ type: 'MY_SOURCE', my_key: 'a' })).success).toBe(
    true
  );
});

test('should reject registered source that does not match its schema', () => {
  const result = vectorLayerSchema.safeParse(vectorLayer({ type: 'MY_SOURCE', my_key: 1 }));
  expect(result.success).toBe(false);
  expect(result.error!.issues[0].path).toEqual(['sourceDescriptor', 'my_key']);
});

test('should reject registered source on unsupported layer type', () => {
  const result = rasterLayerSchema.safeParse({
    id: '1',
    type: LAYER_TYPE.RASTER_TILE,
    sourceDescriptor: { type: 'MY_SOURCE', my_key: 'a' },
  });
  expect(result.success).toBe(false);
  expect(result.error!.issues[0].message).toContain('not supported by layer type');
});

test('should not validate unregistered sources', () => {
  expect(
    vectorLayerSchema.safeParse(vectorLayer({ type: 'UNREGISTERED', anything: 1 })).success
  ).toBe(true);
});
