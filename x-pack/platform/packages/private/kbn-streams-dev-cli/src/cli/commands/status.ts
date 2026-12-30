/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Command } from '@kbn/dev-cli-runner';
import { collectStatus, hasMissing, printStatusReport } from '../../lib/status';
import type { CliContext } from '../context';

export const statusCommand: Command<CliContext> = {
  name: 'status',
  description: `
    Check every part of the local deployment and say how to fix what is missing.
    With --verbose, also say where each part runs: URLs, ports, namespaces, paths.
  `,
  run: async ({ environment, log, flagsReader }) => {
    const sections = await collectStatus(environment);
    printStatusReport(sections, { log, verbose: flagsReader.boolean('verbose') });
    if (hasMissing(sections)) {
      process.exitCode = 1;
    }
  },
};
