/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { asSpaceId } from '@kbn/core-spaces-common';
import type { CoreSetup, Logger } from '@kbn/core/server';
import type { FindingRiskSources } from '../../risk_score/finding_risk_sources';
import type { SecuritySolutionPluginStartDependencies } from '../../../../plugin_contract';
import { getPolicyRiskRules, isPolicyRiskOn } from './risk_rules';

/**
 * Registers the AI security policy rules with the risk engine as a source of findings. It offers them only
 * where the space has turned on Score AI policy findings and alerting v2 is there to read the rules.
 */
export const registerAiPolicyRiskSource = ({
  sources,
  getStartServices,
  kibanaVersion,
  logger,
}: {
  sources: FindingRiskSources;
  getStartServices: CoreSetup<SecuritySolutionPluginStartDependencies>['getStartServices'];
  kibanaVersion: string;
  logger: Logger;
}): void =>
  sources.register({
    getRules: async ({ spaceId, request }) => {
      const [coreStart, plugins] = await getStartServices();
      const on = await isPolicyRiskOn({
        repository: coreStart.savedObjects.createInternalRepository(),
        namespace: spaceId,
        kibanaVersion,
        logger,
      });
      if (!on) return [];
      if (!plugins.alertingVTwo) {
        logger.warn(
          `Policy findings are on for space "${spaceId}" but alerting v2 is not available, so risk scores read alerts only`
        );
        return [];
      }
      return getPolicyRiskRules({
        client: await plugins.alertingVTwo.getRulesClientWithRequestInSpace(
          request,
          asSpaceId(spaceId)
        ),
        spaceId,
      });
    },
  });
