/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StudioConfig } from '@elastic/isomer-sdk';
import { createKibanaIsomerRuntime } from '@kbn/isomer';

import { componentsPack } from './src/pack';

// React previews take the runtime's live context, which the pack's `distillery` provides.
export const studioConfig = {
  title: '@kbn/isomer-components',
  runtime: createKibanaIsomerRuntime({ packs: [componentsPack] }),
  imageFonts: './isomer_studio_fonts.ts',
} satisfies StudioConfig;
