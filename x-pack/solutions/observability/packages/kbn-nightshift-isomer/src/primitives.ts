/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildJsxShim } from '@elastic/isomer-sdk/author';
import type { JsxShim } from '@elastic/isomer-sdk/author';
import { componentsPrimitives } from '@kbn/isomer-components';
import type { ComponentsNode } from '@kbn/isomer-components';

// `toComposition` never calls function components, so shared parts must be plain functions.
export const primitives: JsxShim<ComponentsNode, typeof componentsPrimitives> =
  buildJsxShim(componentsPrimitives);
