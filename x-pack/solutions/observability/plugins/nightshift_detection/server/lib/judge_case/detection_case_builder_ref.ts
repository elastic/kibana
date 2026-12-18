/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { injectable } from 'inversify';
import { EngineHttpError } from '../errors/engine_http_error';
import { getDetectionUnavailableMessage } from '../error_messages';
import type { DetectionCaseBuilder } from './detection_case_builder';

/**
 * The builder for what Agent Builder registers at setup: the attachment type and the tools run
 * only after start, when the plugin sets the builder here.
 */
@injectable()
export class DetectionCaseBuilderRef {
  private builder: DetectionCaseBuilder | undefined;

  public set(builder: DetectionCaseBuilder): void {
    this.builder = builder;
  }

  public get(): DetectionCaseBuilder {
    if (!this.builder) throw new EngineHttpError(getDetectionUnavailableMessage(), 503);
    return this.builder;
  }
}
