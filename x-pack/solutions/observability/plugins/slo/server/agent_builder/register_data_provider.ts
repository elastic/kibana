/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { GetSLOParams } from '@kbn/slo-schema';
import type { CoreSetup, KibanaRequest } from '@kbn/core/server';
import type {
  SLOPluginSetupDependencies,
  SLOPluginStartDependencies,
  SLOServerStart,
} from '../types';

export function registerDataProviders({
  core,
  plugins,
}: {
  core: CoreSetup<SLOPluginStartDependencies, SLOServerStart>;
  plugins: SLOPluginSetupDependencies;
}) {
  const { observabilityAgentBuilder } = plugins;
  if (!observabilityAgentBuilder) {
    return;
  }

  observabilityAgentBuilder.registerDataProvider(
    'sloDetails',
    async ({
      request,
      sloId,
      sloInstanceId,
      remoteName,
    }: {
      request: KibanaRequest;
      sloId: string;
      sloInstanceId?: GetSLOParams['instanceId'];
      remoteName?: GetSLOParams['remoteName'];
    }) => {
      const [, , sloStart] = await core.getStartServices();
      const sloClient = await sloStart.getSloClientWithRequest(request);

      return sloClient.getSlo(sloId, { instanceId: sloInstanceId, remoteName });
    }
  );
}
