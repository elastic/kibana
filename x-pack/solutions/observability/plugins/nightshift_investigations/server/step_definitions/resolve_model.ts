/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart, Logger } from '@kbn/core/server';
import type { InferenceServerStart } from '@kbn/inference-plugin/server';
import { NightshiftModelBlockedError } from '@kbn/significant-events-schema';
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import { resolveNightshiftModelForRequest } from '@kbn/nightshift-ai';
import { resolveModelStepCommonDefinition } from '../../common/workflows/steps/resolve_model';

export const resolveModelStepDefinition = ({
  getInference,
  getSavedObjects,
  getUiSettings,
  logger,
}: {
  getInference: () => InferenceServerStart | undefined;
  getSavedObjects: () => CoreStart['savedObjects'] | undefined;
  getUiSettings: () => CoreStart['uiSettings'] | undefined;
  logger: Logger;
}) =>
  createServerStepDefinition({
    ...resolveModelStepCommonDefinition,
    handler: async (context) => {
      const inference = getInference();
      const savedObjects = getSavedObjects();
      const uiSettings = getUiSettings();
      if (!inference || !savedObjects || !uiSettings) {
        throw new Error('Nightshift model resolution is unavailable');
      }

      try {
        const connectorId = await resolveNightshiftModelForRequest({
          request: context.contextManager.getFakeRequest(),
          inference,
          savedObjects,
          uiSettings,
          step: context.input.step,
          requestedId: context.input.connector_id,
          roundConnectorId: context.input.round_connector_id,
          onFallback: (reason) =>
            logger.warn(
              `Nightshift round model is unavailable, using the default: ${reason.message}`
            ),
        });

        return { output: { connector_id: connectorId } };
      } catch (error) {
        if (error instanceof NightshiftModelBlockedError) {
          logger.error(error);
        }
        throw error;
      }
    },
  });
