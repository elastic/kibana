/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EuiStepProps } from '@elastic/eui';
import type { ElasticsearchHomeServices } from '../types';

/** Home page card and route metadata for one wizard. `key` also prefixes its test and telemetry IDs. */
export interface WizardHomeCard {
  key: string;
  /** A `HOME_PATHS` value. */
  path: string;
  title: string;
  getDescription: (isServerless: boolean) => string;
}

/** One documentation link. Each wizard content file exports an array of these. */
export interface WizardDocumentationEntry {
  id: string;
  title: string;
  description: string;
  href: (links: ElasticsearchHomeServices['docLinks']['links']) => string;
}

/** One wizard step. `EuiSteps` assigns `step` from the array index, so wizards must not set it. */
export type WizardStep = Omit<EuiStepProps, 'step'>;
