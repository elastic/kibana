/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RunContext } from '@kbn/dev-cli-runner';
import { resolveSettings } from '../config/settings';
import type { DevEnvironment } from '../lib/environment';
import { createDevEnvironment } from '../lib/environment';

/** What every command receives on top of the runner's own context. */
export interface CliContext {
  environment: DevEnvironment;
}

/** Resolves the settings from flags and environment, and opens a client for each service. */
export const createCliContext = ({ flagsReader, log, addCleanupTask }: RunContext): CliContext => {
  const environment = createDevEnvironment(resolveSettings(flagsReader), log);
  addCleanupTask(() => {
    void environment.elasticsearch.close();
  });
  return { environment };
};
