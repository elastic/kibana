/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ReportingError } from '@kbn/reporting-common';
import type { UnsavedFailure } from './render_retry';

/** The final failure of an earlier run, which that run could not save to its report. */
export class UnsavedFailureError extends ReportingError {
  constructor(private readonly failure: UnsavedFailure) {
    super(failure.details);
  }

  public get code() {
    return this.failure.code;
  }

  public humanFriendlyMessage() {
    return this.failure.friendlyMessage ?? this.message;
  }
}
