/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createChartsPack, type ChartsPackOptions } from '@elastic/isomer-primitives-charts';
import { MAX_INPUT_CHARACTERS, MAX_INPUT_DEPTH, MAX_INPUT_VALUES } from '@elastic/isomer-sdk';
import { createKibanaIsomerRuntime, type KibanaIsomerRuntime } from '@kbn/isomer';
import { componentsPack } from '@kbn/isomer-components';

/** Builds the plugin's runtime with the SDK's input budget, in place of the larger one the charts pack declares for dashboards. */
export const createRuntime = (charts?: ChartsPackOptions): KibanaIsomerRuntime =>
  createKibanaIsomerRuntime({
    packs: [componentsPack, createChartsPack(charts)],
    inputBudget: {
      depth: MAX_INPUT_DEPTH,
      values: MAX_INPUT_VALUES,
      characters: MAX_INPUT_CHARACTERS,
    },
  });
