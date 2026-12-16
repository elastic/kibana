/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { z } from '@kbn/zod';
import { LAYER_TYPE } from '../../common/constants';
import type { TransformRegisteredSourceOut } from '../../common/content_management/transform_source_out';
import { isMapsOwnedSource } from '../../common/content_management/is_maps_owned_source';
import type { MaybeLegacyCamelCased } from '../../common/content_management/types';

/**
 * Layer types that accept a registered source.
 * LAYER_GROUP is excluded because layer groups have no source.
 */
export type LayerTypeWithSource = Exclude<LAYER_TYPE, LAYER_TYPE.LAYER_GROUP>;

/**
 * @template TSourceDescriptor snake_case source descriptor, as defined by `schema`.
 */
export interface SourceRegistryEntry<TSourceDescriptor extends object = object> {
  /**
   * Source type. Matches `sourceDescriptor.type` of stored layers
   * and the `type` registered in the public source registry.
   */
  type: string;
  /**
   * Layer types that can be backed by this source.
   */
  layerTypes: LayerTypeWithSource[];
  /**
   * Schema of the source in the API. Validated when a layer with this source type is written.
   * When transformIn and transformOut are not provided, the API source is the stored source.
   */
  schema: z.ZodType<TSourceDescriptor>;
  /**
   * API to stored. Only provide when the stored source differs from the API source.
   * Receives the validated API source and returns the stored source.
   * The stored source is read by the public source class so it must match
   * what the public ConstructorFunction expects.
   * Defaults to storing the source as provided.
   */
  transformIn?: (source: TSourceDescriptor) => object;
  /**
   * Stored to API. Only provide when the stored source differs from the API source.
   * Receives the stored source and returns the API source.
   * Stored state is not validated and may have snake_case keys or legacy camelCase keys.
   * Read the snake_case key first, then fall back to the camelCase key.
   * Output must only contain keys defined in `schema`.
   * Defaults to returning the stored source as provided.
   */
  transformOut?: (stored: MaybeLegacyCamelCased<TSourceDescriptor>) => TSourceDescriptor;
}

// The registry holds entries for many different descriptor types, so the descriptor type is erased here.
// Type safety is enforced at the registerSource boundary.
const registry = new Map<string, SourceRegistryEntry<any>>();

const LAYER_TYPES_WITH_SOURCE: string[] = Object.values(LAYER_TYPE).filter(
  (layerType) => layerType !== LAYER_TYPE.LAYER_GROUP
);

export function registerSource<TSourceDescriptor extends object>(
  entry: SourceRegistryEntry<TSourceDescriptor>
) {
  if (isMapsOwnedSource(entry)) {
    throw new Error(
      `Unable to register source type ${entry.type}. ${entry.type} is owned by the maps plugin`
    );
  }
  if (registry.has(entry.type)) {
    throw new Error(
      `Unable to register source type ${entry.type}. ${entry.type} has already been registered`
    );
  }
  if (entry.layerTypes.length === 0) {
    throw new Error(
      `Unable to register source type ${entry.type}. layerTypes must contain at least one layer type`
    );
  }
  const invalidLayerType = entry.layerTypes.find(
    (layerType) => !LAYER_TYPES_WITH_SOURCE.includes(layerType)
  );
  if (invalidLayerType) {
    throw new Error(
      `Unable to register source type ${entry.type}. Layer type ${invalidLayerType} does not support sources`
    );
  }
  registry.set(entry.type, entry);
}

export function getSourceByType(sourceType: unknown): SourceRegistryEntry<any> | undefined {
  return typeof sourceType === 'string' ? registry.get(sourceType) : undefined;
}

/**
 * Schemas of registered sources that can back any of the provided layer types.
 * Each schema is a snake_case object schema with a literal `type`, so the result
 * can be spread into a `z.discriminatedUnion('type', [...])`.
 */
export function getSourceSchemasForLayerTypes(layerTypes: LayerTypeWithSource[]): z.ZodObject[] {
  return [...registry.values()]
    .filter((entry) => entry.layerTypes.some((layerType) => layerTypes.includes(layerType)))
    .map((entry) => entry.schema as z.ZodObject);
}

export const transformRegisteredSourceOut: TransformRegisteredSourceOut = (source) => {
  const entry = getSourceByType(source.type);
  return entry?.transformOut ? entry.transformOut(source) : source;
};

/**
 * For tests only.
 */
export function clearSourceRegistry() {
  registry.clear();
}
