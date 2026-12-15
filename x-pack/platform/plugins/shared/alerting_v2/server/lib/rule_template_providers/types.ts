/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectsClientContract } from '@kbn/core/server';
import type { RuleTemplateResponse } from '@kbn/alerting-v2-schemas';

export interface RuleTemplateProviderContext {
  /** Request-scoped (and therefore space-scoped) Saved Objects client. */
  savedObjectsClient: SavedObjectsClientContract;
}

/**
 * Plugin-owned supplier of built-in alerting v2 rule templates.
 * Providers resolve templates per request so they can inject space-scoped app
 * settings (such as custom index patterns or data-source modes).
 */
export interface RuleTemplateProvider {
  /** Stable identifier for the provider, e.g. `apm`. */
  id: string;
  getTemplates(context: RuleTemplateProviderContext): Promise<RuleTemplateResponse[]>;
}
