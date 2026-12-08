/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const SEMANTIC_INDEX_NAME = 'my_semantic_vectors';
export const DENSE_INDEX_NAME = 'my_dense_vectors';

export type GuidedApiExampleId = 'generate' | 'store';

export interface GuidedApiExample {
  indexName: string;
  mappings: { properties: Record<string, Record<string, unknown>> };
  documents: Array<Record<string, unknown>>;
}

const YELLOWSTONE =
  'Yellowstone National Park spans Wyoming, Montana, and Idaho, covering over 2.2 million acres. It is famous for the geyser Old Faithful and sits atop the Yellowstone Caldera, a supervolcano.';
const YOSEMITE =
  'Yosemite National Park covers over 750,000 acres in California. A UNESCO World Heritage Site, it is best known for its granite cliffs, waterfalls, and giant sequoia trees.';
const ROCKY =
  'Rocky Mountain National Park is known for its mountainous terrain, including Longs Peak, the highest in the park. It is a popular destination for hiking, camping, and wildlife viewing.';

/** The index and documents each guided API example creates. The API snippet is built from the same values. */
export const GUIDED_API_EXAMPLES: Record<GuidedApiExampleId, GuidedApiExample> = {
  generate: {
    indexName: SEMANTIC_INDEX_NAME,
    mappings: {
      properties: {
        content: { type: 'text', copy_to: 'semantic_content' },
        semantic_content: { type: 'semantic_text' },
      },
    },
    documents: [{ content: YELLOWSTONE }, { content: YOSEMITE }, { content: ROCKY }],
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
      { text: YELLOWSTONE, vector: [0.12, -0.04, 0.88, 0.21, 0.55] },
      { text: YOSEMITE, vector: [0.4, 0.5, 0.82, -0.3, -0.1] },
      { text: ROCKY, vector: [0.2, 0.18, 0.32, -0.5, -0.01] },
    ],
  },
};
