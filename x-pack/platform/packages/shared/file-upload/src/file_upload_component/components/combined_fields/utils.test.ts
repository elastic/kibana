/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  addCombinedFieldsToMappings,
  addCombinedFieldsToPipeline,
  createGeoPointCombinedField,
  getDefaultInferenceEndpoint,
  isWithinLatRange,
  isWithinLonRange,
  removeCombinedFieldsFromMappings,
  removeCombinedFieldsFromPipeline,
} from './utils';

const combinedFields = [createGeoPointCombinedField('lat', 'lon', 'location')];

test('addCombinedFieldsToMappings', () => {
  const mappings = {
    _meta: {
      created_by: '',
    },
    properties: {
      lat: {
        type: 'float' as 'float',
      },
      lon: {
        type: 'float' as 'float',
      },
    },
  };
  expect(addCombinedFieldsToMappings(mappings, combinedFields)).toEqual({
    _meta: {
      created_by: '',
    },
    properties: {
      lat: {
        type: 'float',
      },
      lon: {
        type: 'float',
      },
      location: {
        type: 'geo_point',
      },
    },
  });
});

test('removeCombinedFieldsFromMappings', () => {
  const mappings = {
    _meta: {
      created_by: '',
    },
    properties: {
      lat: {
        type: 'float' as 'float',
      },
      lon: {
        type: 'float' as 'float',
      },
      location: {
        type: 'geo_point' as 'geo_point',
      },
    },
  };
  expect(removeCombinedFieldsFromMappings(mappings, combinedFields)).toEqual({
    _meta: {
      created_by: '',
    },
    properties: {
      lat: {
        type: 'float',
      },
      lon: {
        type: 'float',
      },
    },
  });
});

test('addCombinedFieldsToPipeline', () => {
  const pipeline = {
    description: '',
    processors: [
      {
        set: {
          field: 'anotherfield',
          value: '{{value}}',
        },
      },
    ],
  };
  expect(addCombinedFieldsToPipeline(pipeline, combinedFields)).toEqual({
    description: '',
    processors: [
      {
        set: {
          field: 'anotherfield',
          value: '{{value}}',
        },
      },
      {
        set: {
          field: 'location',
          value: '{{lat}},{{lon}}',
        },
      },
    ],
  });
});

test('removeCombinedFieldsFromPipeline', () => {
  const pipeline = {
    description: '',
    processors: [
      {
        set: {
          field: 'anotherfield',
          value: '{{value}}',
        },
      },
      {
        set: {
          field: 'location',
          value: '{{lat}},{{lon}}',
        },
      },
    ],
  };
  expect(removeCombinedFieldsFromPipeline(pipeline, combinedFields)).toEqual({
    description: '',
    processors: [
      {
        set: {
          field: 'anotherfield',
          value: '{{value}}',
        },
      },
    ],
  });
});

test('isWithinLatRange', () => {
  expect(isWithinLatRange('fieldAlpha', {})).toBe(false);
  expect(
    isWithinLatRange('fieldAlpha', {
      fieldAlpha: {
        count: 1,
        cardinality: 1,
        top_hits: [{ count: 1, value: 1 }],
      },
    })
  ).toBe(false);
  expect(
    isWithinLatRange('fieldAlpha', {
      fieldAlpha: {
        count: 1,
        cardinality: 1,
        top_hits: [{ count: 1, value: 100 }],
        max_value: 100,
        min_value: 0,
      },
    })
  ).toBe(false);
  expect(
    isWithinLatRange('fieldAlpha', {
      fieldAlpha: {
        count: 1,
        cardinality: 1,
        top_hits: [{ count: 1, value: -100 }],
        max_value: 0,
        min_value: -100,
      },
    })
  ).toBe(false);
  expect(
    isWithinLatRange('fieldAlpha', {
      fieldAlpha: {
        count: 1,
        cardinality: 1,
        top_hits: [{ count: 1, value: 0 }],
        max_value: 0,
        min_value: 0,
      },
    })
  ).toBe(true);
});

test('isWithinLonRange', () => {
  expect(isWithinLonRange('fieldAlpha', {})).toBe(false);
  expect(
    isWithinLonRange('fieldAlpha', {
      fieldAlpha: {
        count: 1,
        cardinality: 1,
        top_hits: [{ count: 1, value: 1 }],
      },
    })
  ).toBe(false);
  expect(
    isWithinLonRange('fieldAlpha', {
      fieldAlpha: {
        count: 1,
        cardinality: 1,
        top_hits: [{ count: 1, value: 200 }],
        max_value: 200,
        min_value: 0,
      },
    })
  ).toBe(false);
  expect(
    isWithinLonRange('fieldAlpha', {
      fieldAlpha: {
        count: 1,
        cardinality: 1,
        top_hits: [{ count: 1, value: -200 }],
        max_value: 0,
        min_value: -200,
      },
    })
  ).toBe(false);
  expect(
    isWithinLonRange('fieldAlpha', {
      fieldAlpha: {
        count: 1,
        cardinality: 1,
        top_hits: [{ count: 1, value: 0 }],
        max_value: 0,
        min_value: 0,
      },
    })
  ).toBe(true);
});

describe('getDefaultInferenceEndpoint', () => {
  test('prefers Jina v5 when it is available', () => {
    expect(
      getDefaultInferenceEndpoint([
        '.elser-2-elastic',
        '.elser-2-elasticsearch',
        '.jina-embeddings-v5-text-small',
        '.multilingual-e5-small-elasticsearch',
      ])
    ).toBe('.jina-embeddings-v5-text-small');
  });

  test('prefers ELSER on ML nodes over E5 when EIS is not available', () => {
    expect(
      getDefaultInferenceEndpoint([
        '.elser-2-elasticsearch',
        '.multilingual-e5-small-elasticsearch',
      ])
    ).toBe('.elser-2-elasticsearch');
  });

  test('falls back to the first endpoint when no preconfigured endpoint is available', () => {
    expect(getDefaultInferenceEndpoint(['my-openai', 'my-cohere'])).toBe('my-openai');
  });

  test('returns undefined when there are no endpoints', () => {
    expect(getDefaultInferenceEndpoint([])).toBeUndefined();
  });
});
