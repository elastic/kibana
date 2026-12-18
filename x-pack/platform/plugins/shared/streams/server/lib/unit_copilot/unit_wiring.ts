/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StreamsUnit } from '@kbn/streams-schema';

type Pipeline = StreamsUnit.Configuration['pipelines'][number];

/** The routing rules of a pipeline, in the order it evaluates them. */
export const routesOf = ({ config }: Pipeline) =>
  config.flatMap((entry) => (entry.name === 'routes' ? entry.value : []));

/** The sources a pipeline reads from. */
export const sourceIdsOf = ({ config }: Pipeline): string[] =>
  config.flatMap((entry) => (entry.name === 'sources' ? entry.value : []));

/** The processors a pipeline runs, itself and in its rules. */
export const processorIdsOf = (pipeline: Pipeline): string[] => [
  ...pipeline.config.flatMap((entry) => (entry.name === 'processors' ? entry.value : [])),
  ...routesOf(pipeline).flatMap(({ processors = [] }) => processors),
];

/** The destinations a pipeline sends to, itself and through its rules. */
export const destinationIdsOf = (pipeline: Pipeline): string[] => [
  ...pipeline.config.flatMap((entry) => (entry.name === 'destinations' ? entry.value : [])),
  ...routesOf(pipeline).flatMap((route) =>
    'destinations' in route ? (route.destinations ?? []) : []
  ),
];
