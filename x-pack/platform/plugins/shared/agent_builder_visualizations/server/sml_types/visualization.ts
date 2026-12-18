/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SmlTypeDefinition } from '@kbn/agent-builder-sml-plugin/server';
import {
  getSmlOriginId,
  kibanaPermissions,
  searchSavedObjectsByTitle,
} from '@kbn/agent-builder-sml-plugin/server';
import { isSavedObjectErrorResult } from '@kbn/core/server';
import type { LensAttributes } from '@kbn/lens-embeddable-utils';
import { VISUALIZATION_KI_TYPE } from '@kbn/agent-builder-elastic-ai-index-ki-types';
import { VISUALIZATION_ATTACHMENT_TYPE } from '@kbn/agent-builder-visualizations-common';
import {
  withLensReferences,
  toLensApiConfig,
  toSupportedChartType,
  extractEsqlFromLens,
} from '../lens_reference';

/**
 * Lookup-only SML type: serves the `#` picker and `sml://` links without indexing visualizations.
 * The empty `list` makes the crawler sweep entries indexed by earlier versions.
 */
export const visualizationSmlType: SmlTypeDefinition = {
  id: VISUALIZATION_KI_TYPE,
  attachmentType: VISUALIZATION_ATTACHMENT_TYPE,
  fetchFrequency: () => '1h',

  async *list() {},

  getSmlEntry: async () => undefined,

  getPermissions: () => kibanaPermissions({ kiType: VISUALIZATION_KI_TYPE }),

  searchByTitle: ({ title, size }, { savedObjectsClient }) =>
    searchSavedObjectsByTitle({ type: 'lens', title, size, savedObjectsClient }),

  toAttachment: async (item, context) => {
    const originId = getSmlOriginId(item);
    const resolveResult = await context.savedObjectsClient.resolve('lens', originId);
    const savedObject = resolveResult.saved_object;
    if (isSavedObjectErrorResult(savedObject)) {
      return undefined;
    }

    const lensAttributes = withLensReferences(
      savedObject.attributes as LensAttributes,
      savedObject.references
    );
    const lensApiConfig = toLensApiConfig(lensAttributes);

    return {
      type: VISUALIZATION_KI_TYPE,
      data: {
        query: lensAttributes.title ?? originId,
        visualization: lensApiConfig as unknown as Record<string, unknown>,
        chart_type: toSupportedChartType(lensApiConfig.type),
        esql: extractEsqlFromLens(lensAttributes),
      },
    };
  },
};
