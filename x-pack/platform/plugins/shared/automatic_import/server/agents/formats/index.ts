/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { BOILERPLATE_PIPELINE } from '../tools/pipeline_constants';
import { buildLeefProcessors, detectLeef, formatLeefHint } from './leef';

export interface InitialPipeline {
  pipeline: estypes.IngestPipeline;
  /** Context block for the sub-agents describing the detected format and seeded processors. */
  formatHint?: string;
}

/** Returns the pipeline the agent starts from, seeded with format-specific parsing when the format is recognised. */
export const buildInitialPipeline = (samples: readonly string[]): InitialPipeline => {
  const leef = detectLeef(samples);
  if (leef) {
    return {
      pipeline: {
        ...BOILERPLATE_PIPELINE,
        processors: [...BOILERPLATE_PIPELINE.processors, ...buildLeefProcessors(leef)],
      },
      formatHint: formatLeefHint(leef),
    };
  }
  return { pipeline: BOILERPLATE_PIPELINE };
};
