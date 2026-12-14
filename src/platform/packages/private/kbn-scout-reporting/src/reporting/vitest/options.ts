/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ScoutTestRunConfigCategory } from '@kbn/scout-info';

export interface ScoutVitestReporterOptions {
  /** Human-readable name identifying the reporter. */
  name?: string;
  /** Optional custom test run ID; defaults to a generated UUID. */
  runId?: string;
  /** Optional directory override for written Scout report files. */
  outputPath?: string;
  /** Scout config category (e.g. `unit-test`). */
  configCategory?: ScoutTestRunConfigCategory;
}
