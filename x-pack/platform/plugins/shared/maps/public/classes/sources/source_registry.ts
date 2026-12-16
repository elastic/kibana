/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/* eslint-disable @typescript-eslint/consistent-type-definitions */

import type { TransformRegisteredSourceOut } from '../../../common/content_management/transform_source_out';
import type { MaybeLegacyCamelCased } from '../../../common/content_management/types';
import type { ISource } from './source';

export type SourceRegistryEntry<TSourceDescriptor extends object = object> = {
  ConstructorFunction: new (
    sourceDescriptor: TSourceDescriptor // the source-descriptor that corresponds specifically to the particular ISource instance
  ) => ISource<TSourceDescriptor>;
  type: string;
  /**
   * Transforms a source to the API source. Must match the `transformOut` registered with the server source registry.
   * Only provide when the source can differ from the API source.
   * Source is not validated and may have snake_case keys or legacy camelCase keys.
   * Read the snake_case key first, then fall back to the camelCase key.
   * Defaults to returning the source as provided.
   */
  transformOut?: (source: MaybeLegacyCamelCased<TSourceDescriptor>) => TSourceDescriptor;
};

// The registry holds entries for many different descriptor types, so the descriptor type is erased here.
// Type safety is enforced at the registerSource boundary.
const registry: Array<SourceRegistryEntry<any>> = [];

export function registerSource<TSourceDescriptor extends object>(
  entry: SourceRegistryEntry<TSourceDescriptor>
) {
  const sourceTypeExists = registry.some(({ type }) => {
    return entry.type === type;
  });
  if (sourceTypeExists) {
    throw new Error(
      `Unable to register source type ${entry.type}. ${entry.type} has already been registered`
    );
  }
  registry.push(entry);
}

export function getSourceByType(sourceType: string): SourceRegistryEntry<any> | undefined {
  return registry.find((source) => source.type === sourceType);
}

export const transformRegisteredSourceOut: TransformRegisteredSourceOut = (source) => {
  const entry = getSourceByType(source.type);
  return entry?.transformOut ? entry.transformOut(source) : source;
};
