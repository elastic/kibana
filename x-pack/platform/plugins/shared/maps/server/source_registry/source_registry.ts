/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { z } from '@kbn/zod';
import { LAYER_TYPE } from '../../common/constants';
import type { TransformRegisteredSourceIn } from '../../common/content_management/transform_map_attributes_in';
import type { TransformRegisteredSourceOut } from '../../common/content_management/transform_source_out';
import { isMapsOwnedSource } from '../../common/content_management/is_maps_owned_source';
import type { AnySourceDescriptor } from '../api/schemas';

/**
 * Layer types that accept a registered source.
 * Other layer types have a fixed source or no source.
 */
const REGISTERABLE_LAYER_TYPES = [
  LAYER_TYPE.RASTER_TILE,
  LAYER_TYPE.BLENDED_VECTOR,
  LAYER_TYPE.GEOJSON_VECTOR,
  LAYER_TYPE.MVT_VECTOR,
] as const;

export type RegisterableLayerType = (typeof REGISTERABLE_LAYER_TYPES)[number];

/**
 * @template TSourceDescriptor snake_case source descriptor, as defined by `schema`.
 */
export interface SourceRegistryEntry<
  TSourceDescriptor extends AnySourceDescriptor = AnySourceDescriptor,
> {
  /**
   * Source type. Matches `sourceDescriptor.type` of stored layers
   * and the `type` registered in the public source registry.
   */
  type: string;
  /**
   * Layer types that can be backed by this source.
   */
  layerTypes: RegisterableLayerType[];
  /**
   * Schema of the source in the API. Validated when a layer with this source type is written.
   * When transformIn and transformOut are not provided, the API source is the stored source.
   */
  schema: z.ZodType<TSourceDescriptor>;
  /**
   * Transforms the API source to the stored source.
   * Only provide when the stored source differs from the API source.
   * Output is stored, and read back through `transformOut` when provided.
   */
  transformIn?: (source: TSourceDescriptor) => {
    type: TSourceDescriptor['type'];
    [key: string]: unknown;
  };
  /**
   * Transforms a maybe legacy source to the API source.
   * Only provide when the source state changed between versions before a `schema` was provided.
   * Output must validate against `schema`, or map CRUD responses will fail validation.
   */
  transformOut?: (maybeLegacySource: {
    type: TSourceDescriptor['type'];
    [key: string]: unknown;
  }) => TSourceDescriptor;
}

// The registry holds entries for many different descriptor types, so the descriptor type is erased here.
// Type safety is enforced at the registerSource boundary.
const registry = new Map<string, SourceRegistryEntry<any>>();

export function registerSource<TSourceDescriptor extends AnySourceDescriptor>(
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
    (layerType) => !(REGISTERABLE_LAYER_TYPES as readonly LAYER_TYPE[]).includes(layerType)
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
export function getSourceSchemasForLayerTypes(layerTypes: RegisterableLayerType[]): z.ZodObject[] {
  return [...registry.values()]
    .filter((entry) => entry.layerTypes.some((layerType) => layerTypes.includes(layerType)))
    .map((entry) => entry.schema as z.ZodObject);
}

export const transformRegisteredSourceOut: TransformRegisteredSourceOut = (maybeLegacySource) => {
  const entry = getSourceByType(maybeLegacySource.type);
  return entry?.transformOut ? entry.transformOut(maybeLegacySource) : maybeLegacySource;
};

export const transformRegisteredSourceIn: TransformRegisteredSourceIn = (source) => {
  const entry = getSourceByType(source.type);
  return entry?.transformIn ? entry.transformIn(source) : source;
};
