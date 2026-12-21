/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  RESULTS_INDEX_PATTERN,
  RESULTS_INDEX_TEMPLATE,
  RESULTS_INDEX_TEMPLATE_NAME,
} from './results_template';

describe('RESULTS_INDEX_TEMPLATE', () => {
  it('targets the results index pattern with typed dates and latencies', () => {
    expect(RESULTS_INDEX_TEMPLATE_NAME).toBe('alertzero-perf-results');
    expect(RESULTS_INDEX_TEMPLATE.index_patterns).toEqual([RESULTS_INDEX_PATTERN]);
    expect(RESULTS_INDEX_TEMPLATE.template.mappings.properties['@timestamp']).toEqual({
      type: 'date',
    });
    expect(RESULTS_INDEX_TEMPLATE.template.mappings.properties.exec_max).toEqual({
      type: 'double',
    });
    expect(RESULTS_INDEX_TEMPLATE.template.mappings.dynamic_templates[0]).toMatchObject({
      strings_as_keyword: { match_mapping_type: 'string' },
    });
  });
});
