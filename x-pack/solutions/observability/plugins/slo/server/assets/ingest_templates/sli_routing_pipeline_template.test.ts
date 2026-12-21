/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  getSLIRoutingPipelineTemplate,
  getSLIRoutingProcessors,
  isSLIRoutingPipelineCurrent,
} from './sli_routing_pipeline_template';

const SCHEDULE = [
  { from: null, rounding: 'legacy' as const },
  { from: '2027-01-01T00:00:00.000Z', rounding: 'M' as const },
];

describe('getSLIRoutingPipelineTemplate', () => {
  it('renders the major-scoped routing pipeline from the schedule', () => {
    expect(getSLIRoutingPipelineTemplate(SCHEDULE)).toMatchSnapshot();
  });

  it('passes the segment starts to the routing script as epoch millis', () => {
    const { processors = [] } = getSLIRoutingPipelineTemplate(SCHEDULE);
    const script = processors.find((processor) => processor?.script)?.script;

    expect(script?.params).toEqual({
      segments: [
        { from: null, rounding: 'legacy' },
        { from: Date.parse('2027-01-01T00:00:00.000Z'), rounding: 'M' },
      ],
    });
  });
});

describe('getSLIRoutingProcessors', () => {
  it.each([
    [3.6, '.slo-observability.sli-v3.6.', 'd'],
    [3.5, '.slo-observability.sli-v3.5.', 'M'],
    [3, '.slo-observability.sli-v3.', 'M'],
  ])('passes the prefix and legacy rounding of version %s', (version, prefix, rounding) => {
    expect(getSLIRoutingProcessors(version)).toEqual([
      expect.objectContaining({
        set: expect.objectContaining({ field: '_slo_routing.prefix', value: prefix }),
      }),
      expect.objectContaining({
        set: expect.objectContaining({ field: '_slo_routing.legacy_rounding', value: rounding }),
      }),
      { pipeline: expect.objectContaining({ name: '.slo-observability.sli.routing-v3' }) },
    ]);
  });
});

describe('isSLIRoutingPipelineCurrent', () => {
  it('accepts the rendered pipeline', () => {
    const { id, ...pipeline } = getSLIRoutingPipelineTemplate(SCHEDULE);

    expect(isSLIRoutingPipelineCurrent(pipeline, SCHEDULE)).toBe(true);
  });

  it('rejects a pipeline rendered from another schedule', () => {
    const { id, ...pipeline } = getSLIRoutingPipelineTemplate([{ from: null, rounding: 'M' }]);

    expect(isSLIRoutingPipelineCurrent(pipeline, SCHEDULE)).toBe(false);
  });

  it('rejects a pipeline of another contract version', () => {
    const { id, _meta: meta, ...pipeline } = getSLIRoutingPipelineTemplate(SCHEDULE);

    expect(
      isSLIRoutingPipelineCurrent({ ...pipeline, _meta: { ...meta, routing_version: 0 } }, SCHEDULE)
    ).toBe(false);
  });
});
