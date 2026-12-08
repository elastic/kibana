/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parse, YAMLParseError } from 'yaml';
import { dataParseYamlStepCommonDefinition } from '../../../common/steps/data';
import { createServerStepDefinition } from '../../step_registry/types';

const MAX_SOURCE_LENGTH = 10 * 1024 * 1024; // 10 MB

export const dataParseYamlStepDefinition = createServerStepDefinition({
  ...dataParseYamlStepCommonDefinition,
  handler: async (context) => {
    try {
      const source = context.config.source;

      if (source === null || source === undefined) {
        return { error: new Error('Source is null or undefined') };
      }

      if (typeof source !== 'string') {
        context.logger.debug('Source is already a structured type, returning as-is');
        return { output: source };
      }

      if (source.length > MAX_SOURCE_LENGTH) {
        return {
          error: new Error(
            `Source exceeds maximum allowed size of ${MAX_SOURCE_LENGTH / 1024 / 1024} MB`
          ),
        };
      }

      // Tags such as !!set and !!omap would otherwise produce a Set or Map, which step outputs cannot persist.
      const parsed: unknown = parse(source, { resolveKnownTags: false, logLevel: 'error' });
      context.logger.debug(`Parsed YAML successfully (type: ${typeof parsed})`);
      return { output: parsed };
    } catch (error) {
      if (error instanceof YAMLParseError) {
        return { error: new Error(`Invalid YAML: ${error.message}`) };
      }
      return {
        error: new Error(error instanceof Error ? error.message : 'Failed to parse YAML'),
      };
    }
  },
});
