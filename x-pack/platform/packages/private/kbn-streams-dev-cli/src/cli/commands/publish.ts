/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Command, FlagOptions } from '@kbn/dev-cli-runner';
import { DEFAULT_TEMPLATE_ID } from '../../lib/units/unit_templates';
import type { CliContext } from '../context';
import { readUnitToPublish, runPublish } from '../tasks/publish';

/** Flags shared by `publish` and `up`. */
export const PUBLISH_FLAGS: FlagOptions = {
  string: ['template', 'config'],
  help: `
  --template             a template from \`templates\` (default ${DEFAULT_TEMPLATE_ID})
  --config               a unit file of your own, YAML or JSON; \${env:NAME} is replaced
                         from the environment`,
};

export const publishCommand: Command<CliContext> = {
  name: 'publish',
  description: `
    Publish a unit through Kibana, exactly as saving the map does, and wait until the
    controller has deployed it. Kibana mints the destination API keys; credentials of
    remote destinations are read from the environment.
  `,
  flags: PUBLISH_FLAGS,
  run: async ({ environment, flagsReader }) => {
    await runPublish(
      environment,
      readUnitToPublish({
        template: flagsReader.string('template'),
        configPath: flagsReader.string('config'),
      })
    );
  },
};
