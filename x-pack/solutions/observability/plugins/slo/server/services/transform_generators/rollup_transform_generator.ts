/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TransformPutTransformRequest } from '@elastic/elasticsearch/lib/api/types';
import type { IndicatorTypes, SLODefinition } from '../../domain/models';
import type { ITransformParamsGenerator } from '../transform_manager';
import type { TransformGenerator } from './transform_generator';

export class RollupTransformGenerator implements ITransformParamsGenerator {
  constructor(private readonly generators: Partial<Record<IndicatorTypes, TransformGenerator>>) {}

  async generate(slo: SLODefinition): Promise<TransformPutTransformRequest> {
    const generator = this.generators[slo.indicator.type];
    if (!generator) {
      throw new Error(`Unsupported indicator type [${slo.indicator.type}]`);
    }

    return generator.getTransformParams(slo);
  }
}
