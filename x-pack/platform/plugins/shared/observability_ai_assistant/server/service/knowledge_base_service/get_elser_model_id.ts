/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/logging';
import type { CoreSetup } from '@kbn/core-lifecycle-server';
import type { SavedObjectsClientContract } from '@kbn/core/server';
import { firstValueFrom } from 'rxjs';
import type { ObservabilityAIAssistantPluginStartDependencies } from '../../types';

export async function getElserModelId({
  core,
  logger,
}: {
  core: CoreSetup<ObservabilityAIAssistantPluginStartDependencies>;
  logger: Logger;
}) {
  const defaultModelId = '.elser_model_2';
  const [coreStart, pluginsStart] = await core.getStartServices();

  // Wait for the license to be available so the ML plugin's guards pass once we ask for ELSER stats
  const license = await firstValueFrom(pluginsStart.licensing.license$);
  if (!license.hasAtLeast('enterprise')) {
    return defaultModelId;
  }

  try {
    // Wait for the ML plugin's dependency on the internal saved objects client to be ready
    const { ml } = await core.plugins.onSetup<{
      ml: {
        getElserModel: (soClient: SavedObjectsClientContract) => Promise<{ model_id: string }>;
      };
    }>('ml');

    if (!ml.found) {
      throw new Error('Could not find ML plugin');
    }

    // ML scopes a UI settings client to this repository and runs the lookup as the internal user.
    const elserModelDefinition = await ml.contract.getElserModel(
      coreStart.savedObjects.createInternalRepository()
    );

    return elserModelDefinition.model_id;
  } catch (error) {
    logger.error(`Failed to resolve ELSER model definition: ${error}`);
    return defaultModelId;
  }
}
