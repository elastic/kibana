/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parseEml } from './eml_utils';
import { dataParseEmlStepCommonDefinition } from '../../../common/steps/data';
import { createServerStepDefinition } from '../../step_registry/types';

const MAX_SOURCE_BYTES = 10 * 1024 * 1024; // 10 MB

export const dataParseEmlStepDefinition = createServerStepDefinition({
  ...dataParseEmlStepCommonDefinition,
  handler: async (context) => {
    const { source } = context.config;
    const { encoding = 'text' } = context.input;

    if (typeof source !== 'string') {
      return { error: new Error('Source must be a string') };
    }

    const bufferEncoding = encoding === 'base64' ? 'base64' : 'utf8';
    if (Buffer.byteLength(source, bufferEncoding) > MAX_SOURCE_BYTES) {
      return {
        error: new Error(
          `Source exceeds maximum allowed size of ${MAX_SOURCE_BYTES / 1024 / 1024} MB`
        ),
      };
    }

    try {
      return { output: await parseEml(Buffer.from(source, bufferEncoding)) };
    } catch (error) {
      return { error: error instanceof Error ? error : new Error(String(error)) };
    }
  },
});
