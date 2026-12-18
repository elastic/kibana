/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { SecuritySolutionApiRequestHandlerContext } from '../../../../../types';
import { withSecuritySpan } from '../../../../../utils/with_security_span';
import type { IPrebuiltRuleAssetsClient } from '../rule_assets/prebuilt_rule_assets_client';
import { installPrebuiltRulesPackage } from './install_prebuilt_rules_package';

export async function ensureLatestRulesPackageInstalled(
  ruleAssetsClient: IPrebuiltRuleAssetsClient,
  securityContext: SecuritySolutionApiRequestHandlerContext,
  logger: Logger
): Promise<void> {
  return withSecuritySpan('prebuiltRules.ensureLatestRulesPackageInstalled', async () => {
    // Assets are then kept by the distribution sync tasks, never by the Fleet package
    if (securityContext.getConfig().experimentalFeatures.prebuiltRulesGitDistributionEnabled) {
      logger.debug(
        'ensureLatestRulesPackageInstalled: git distribution enabled, nothing to install'
      );

      return;
    }

    logger.debug(
      'ensureLatestRulesPackageInstalled: Fetching latest versions of prebuilt rule assets'
    );

    const latestPrebuiltRules = await ruleAssetsClient.fetchLatestAssets({ size: 1 });

    logger.debug(
      `ensureLatestRulesPackageInstalled: Fetching latest versions of prebuilt rule assets - done. Fetched assets: ${latestPrebuiltRules.length}.`
    );

    if (latestPrebuiltRules.length === 0) {
      // Seems no packages with prepackaged rules were installed, try to install the default rules package
      await installPrebuiltRulesPackage(securityContext, logger);
    }
  });
}
