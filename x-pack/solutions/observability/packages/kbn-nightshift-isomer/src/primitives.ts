/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { chartsPrimitives } from '@elastic/isomer-primitives-charts';
import type { ChartsNode } from '@elastic/isomer-primitives-charts';
import { buildJsxShim } from '@elastic/isomer-sdk/author';
import type { JsxShim } from '@elastic/isomer-sdk/author';
import { componentsPrimitives } from '@kbn/isomer-components';
import type { ComponentsNode } from '@kbn/isomer-components';

export type NightshiftNode = ComponentsNode | ChartsNode;

// `toComposition` never calls function components, so shared parts must be plain functions.
export const primitives: JsxShim<
  NightshiftNode,
  readonly [...typeof componentsPrimitives, ...typeof chartsPrimitives]
> = buildJsxShim([...componentsPrimitives, ...chartsPrimitives] as const);
