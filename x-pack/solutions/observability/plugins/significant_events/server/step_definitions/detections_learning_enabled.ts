/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import type { SourcesClient } from '@kbn/nightshift-sources-plugin/server';
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import { detectionsLearningEnabledStepCommonDefinition } from '../../common/workflows/steps/detections_learning_enabled';

export const detectionsLearningEnabledStepDefinition = ({
  isEnabled,
  getSourcesClient,
}: {
  isEnabled: () => boolean;
  getSourcesClient: (request: KibanaRequest) => Promise<SourcesClient>;
}) =>
  createServerStepDefinition({
    ...detectionsLearningEnabledStepCommonDefinition,
    handler: async (context) => {
      const enabled = isEnabled();
      // The flag is the operator switch. Skip the catalog read while it is off: a disabled
      // deployment learns nothing, and has_enabled_source stays false without claiming the
      // catalog was checked.
      if (!enabled) {
        return { output: { enabled: false, has_enabled_source: false } };
      }

      const sources = await getSourcesClient(context.contextManager.getFakeRequest());
      const { total } = await sources.list({ page: 1, perPage: 1, enabled: true });
      return { output: { enabled: true, has_enabled_source: total > 0 } };
    },
  });
