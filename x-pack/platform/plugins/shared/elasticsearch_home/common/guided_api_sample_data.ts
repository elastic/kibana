/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MappingTypeMapping } from '@elastic/elasticsearch/lib/api/types';

export const SEMANTIC_INDEX_NAME = 'my_semantic_vectors';
export const DENSE_INDEX_NAME = 'my_dense_vectors';

export type GuidedApiMethod = 'generate' | 'store';

export interface GuidedApiSampleDocument {
  /** The document ID Run indexes under. The code examples leave it out. */
  id: string;
  source: Record<string, unknown>;
}

export interface GuidedApiSampleData {
  indexName: string;
  mappings: MappingTypeMapping;
  documents: GuidedApiSampleDocument[];
}

export const YELLOWSTONE =
  'Yellowstone National Park spans Wyoming, Montana, and Idaho, covering over 2.2 million acres. It is famous for the geyser Old Faithful and sits atop the Yellowstone Caldera, a supervolcano.';
export const YOSEMITE =
  'Yosemite National Park covers over 750,000 acres in California. A UNESCO World Heritage Site, it is best known for its granite cliffs, waterfalls, and giant sequoia trees.';
export const ROCKY =
  'Rocky Mountain National Park is known for its mountainous terrain, including Longs Peak, the highest in the park. It is a popular destination for hiking, camping, and wildlife viewing.';

export const YELLOWSTONE_VECTOR = [0.12, -0.04, 0.88, 0.21, 0.55];
export const YOSEMITE_VECTOR = [0.4, 0.5, 0.82, -0.3, -0.1];
export const ROCKY_VECTOR = [0.2, 0.18, 0.32, -0.5, -0.01];

/** The index and documents each guided API example creates. The API snippet is built from the same values. */
export const GUIDED_API_SAMPLE_DATA: Record<GuidedApiMethod, GuidedApiSampleData> = {
  generate: {
    indexName: SEMANTIC_INDEX_NAME,
    mappings: {
      properties: {
        content: { type: 'text', copy_to: 'semantic_content' },
        semantic_content: { type: 'semantic_text' },
      },
    },
    documents: [
      { id: 'Yellowstone National Park', source: { content: YELLOWSTONE } },
      { id: 'Yosemite National Park', source: { content: YOSEMITE } },
      { id: 'Rocky Mountain National Park', source: { content: ROCKY } },
    ],
  },
  store: {
    indexName: DENSE_INDEX_NAME,
    mappings: {
      properties: {
        vector: { type: 'dense_vector' },
        text: { type: 'text' },
      },
    },
    documents: [
      {
        id: 'Yellowstone National Park',
        source: { text: YELLOWSTONE, vector: YELLOWSTONE_VECTOR },
      },
      { id: 'Yosemite National Park', source: { text: YOSEMITE, vector: YOSEMITE_VECTOR } },
      { id: 'Rocky Mountain National Park', source: { text: ROCKY, vector: ROCKY_VECTOR } },
    ],
  },
};
