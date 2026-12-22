/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildInitialPipeline } from '.';
import { BOILERPLATE_PIPELINE } from '../tools/pipeline_constants';

const LEEF_2_CARET =
  '<113>1 2019-01-18T11:07:53.520+07:00 hostname4 LEEF:2.0|Lancope|StealthWatch|1.0|41|^|src=10.0.1.8^dst=10.0.0.5^sev=5^srcPort=81^dstPort=21';

describe('buildInitialPipeline', () => {
  it('returns the boilerplate unchanged for non-LEEF samples', () => {
    expect(buildInitialPipeline(['{"a":1}'])).toEqual({
      pipeline: BOILERPLATE_PIPELINE,
    });
  });

  it('appends the LEEF block after the boilerplate and returns a hint', () => {
    const { pipeline, formatHint } = buildInitialPipeline([LEEF_2_CARET]);
    const boilerplateCount = BOILERPLATE_PIPELINE.processors.length;
    expect(pipeline.processors?.slice(0, boilerplateCount)).toEqual(
      BOILERPLATE_PIPELINE.processors
    );
    expect(pipeline.processors?.[boilerplateCount]?.grok?.tag).toBe('leef_parse_header');
    expect(formatHint).toContain('<detected_format>');
    expect(formatHint).toContain('_tmp.leef.attributes');
  });
});
