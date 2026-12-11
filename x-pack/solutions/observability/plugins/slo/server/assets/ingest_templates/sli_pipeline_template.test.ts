/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createSLO } from '../../services/fixtures/slo';
import { getSLIPipelineTemplate } from './sli_pipeline_template';
import { getSLIRoutingProcessors } from './sli_routing_pipeline_template';

describe('getSLIPipelineTemplate', () => {
  it('handles slo with groupBy having empty string', () => {
    const slo = createSLO({
      id: 'irrelevant',
      groupBy: [''],
    });

    expect(getSLIPipelineTemplate(slo, 'default')).toMatchSnapshot();
  });

  it('handles slo with many fields as groupBy', () => {
    const slo = createSLO({
      id: 'irrelevant',
      groupBy: ['host.name', 'some.labelId'],
    });

    expect(getSLIPipelineTemplate(slo, 'default')).toMatchSnapshot();
  });

  it('routes through the shared routing pipeline before the custom pipelines', () => {
    const { processors = [] } = getSLIPipelineTemplate(createSLO({ id: 'irrelevant' }), 'default');
    const routingIndex = processors.findIndex((processor) => processor?.pipeline);

    expect(processors.some((processor) => processor?.date_index_name)).toBe(false);
    expect(processors.slice(routingIndex - 2, routingIndex + 1)).toEqual(
      getSLIRoutingProcessors(3.6)
    );
    expect(processors.slice(-2).map((processor) => processor?.pipeline?.name)).toEqual([
      'slo-rollup-global@custom',
      'slo-irrelevant@custom',
    ]);
  });
});
