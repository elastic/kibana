/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ZodObjectType } from '@kbn/zod';
import type { StateComparators } from '@kbn/presentation-publishing';
import type { getDrilldownRegistry } from '../drilldowns/registry';
import type { EmbeddableServerDefinition } from './types';

export function getEmbeddableServerRegistry(
  drilldownRegistry: ReturnType<typeof getDrilldownRegistry>
) {
  const registry: { [key: string]: EmbeddableServerDefinition<any, any> } = {};
  let schemaCache: Record<string, ZodObjectType | undefined> = {};

  function getCachedSchema(type: string) {
    if (schemaCache[type]) {
      return schemaCache[type];
    }

    const { getSchema } = registry[type] ?? {};
    const schema = getSchema?.(drilldownRegistry.getSchema);
    schemaCache[type] = schema;
    return schema;
  }

  return {
    registerEmbeddableServerDefinition: (
      type: string,
      definition: EmbeddableServerDefinition<any, any>
    ) => {
      if (registry[type]) {
        throw new Error(`Embeddable transforms for type "${type}" are already registered.`);
      }

      registry[type] = definition;
    },
    getAllEmbeddableSchemas: () => {
      const schemas: { [key: string]: { schema: ZodObjectType; title: string } } = {};
      Object.entries(registry).forEach(([type, definition]) => {
        const schema = getCachedSchema(type);
        if (schema) {
          schemas[type] = {
            schema: schema as ZodObjectType,
            title: definition.title,
          };
        }
      });
      return schemas;
    },
    getEmbeddableTransforms: (type: string) => {
      const {
        getTransforms,
        getPinnedSchema,
        throwOnUnmappedPanel,
        getReplacementPanel,
        loadReplacementPanel,
        getPanelToSave,
      } = registry[type] ?? {};
      const schema = getCachedSchema(type);
      const pinnedSchema = getPinnedSchema?.(drilldownRegistry.getSchema);
      return {
        ...getTransforms?.(drilldownRegistry.transforms),
        ...(schema ? { schema } : {}),
        ...(pinnedSchema ? { pinnedSchema } : {}),
        ...(typeof throwOnUnmappedPanel === 'boolean' ? { throwOnUnmappedPanel } : {}),
        ...(getReplacementPanel ? { getReplacementPanel } : {}),
        ...(loadReplacementPanel ? { loadReplacementPanel } : {}),
        ...(getPanelToSave ? { getPanelToSave } : {}),
      };
    },
    getComparators: async (
      type: string,
      embeddableState: object
    ): Promise<StateComparators<object> | undefined> =>
      registry[type]?.getComparators?.(embeddableState),
    resetCache: () => {
      schemaCache = {};
    },
  };
}
