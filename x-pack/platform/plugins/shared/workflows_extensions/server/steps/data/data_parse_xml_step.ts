/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { normalizeFeed, parseXml } from './xml_utils';
import { dataParseXmlStepCommonDefinition } from '../../../common/steps/data';
import { createServerStepDefinition } from '../../step_registry/types';

const MAX_SOURCE_LENGTH = 1024 * 1024; // 1 MB

export const dataParseXmlStepDefinition = createServerStepDefinition({
  ...dataParseXmlStepCommonDefinition,
  handler: async (context) => {
    const { source } = context.config;
    const { format = 'xml' } = context.input;

    if (typeof source !== 'string') {
      return { error: new Error('Source must be an XML string') };
    }

    if (source.length > MAX_SOURCE_LENGTH) {
      return {
        error: new Error(
          `Source exceeds maximum allowed size of ${MAX_SOURCE_LENGTH / 1024 / 1024} MB`
        ),
      };
    }

    try {
      const document = await parseXml(source);
      return { output: format === 'xml' ? document : normalizeFeed(document, format) };
    } catch (error) {
      return { error: error instanceof Error ? error : new Error(String(error)) };
    }
  },
});
