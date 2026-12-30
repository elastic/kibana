/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Fs from 'fs';
import Path from 'path';
import type { Command } from '@kbn/dev-cli-runner';
import { assetPath } from '../../lib/kubernetes/manifests';
import { TRAFFIC_SCENARIOS } from '../../lib/traffic';
import {
  DEFAULT_TEMPLATE_ID,
  UNIT_TEMPLATES,
  getUnitTemplatePath,
} from '../../lib/units/unit_templates';
import type { CliContext } from '../context';

export const templatesCommand: Command<CliContext> = {
  name: 'templates',
  description: `
    List the unit templates \`publish --template\` accepts, the applications
    \`traffic --scenario\` can simulate and the example files for \`traffic --fields\`.
  `,
  run: ({ log }) => {
    log.write('Unit templates (publish --template <id>):');
    for (const { id, description, requiredEnv } of UNIT_TEMPLATES) {
      log.write(`\n  ${id}${id === DEFAULT_TEMPLATE_ID ? ' (default)' : ''}`);
      log.write(`      ${description}`);
      if (requiredEnv) {
        log.write(`      needs: ${requiredEnv.join(', ')}`);
      }
      log.write(`      ${getUnitTemplatePath(id)}`);
    }
    log.write('\nTraffic scenarios (traffic --scenario <id>):');
    for (const { id, description, serviceGraph } of TRAFFIC_SCENARIOS) {
      log.write(`\n  ${id}`);
      log.write(`      ${description}`);
      log.write(`      services: ${serviceGraph.services.map(({ name }) => name).join(', ')}`);
    }
    log.write('\nExample fields files (traffic --fields <path>):\n');
    const fieldsDirectory = assetPath('fields');
    for (const file of Fs.readdirSync(fieldsDirectory).sort()) {
      log.write(`  ${Path.join(fieldsDirectory, file)}`);
    }
    log.write('');
  },
};
