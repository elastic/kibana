/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentBuilderPluginSetup } from '@kbn/agent-builder-server';
import type { Logger } from '@kbn/logging';
import type { SecuritySolutionPluginCoreSetupDependencies } from '../../../plugin_contract';
import type { ExperimentalFeatures } from '../../../../common';
import type { ProductFeaturesService } from '../../../lib/product_features_service/product_features_service';
import { isRuleMigrationChatCreateEnabled } from './common/chat_create';
import { getRuleMigrationTool } from './rules/get_rule_migration_tool';
import { createRuleMigrationTool } from './rules/create_rule_migration_tool';
import { addRuleMigrationResourcesTool } from './rules/add_rule_migration_resources_tool';
import { startRuleMigrationTool } from './rules/start_rule_migration_tool';
import { getAllRuleMigrationStatsTool } from './rules/get_all_rule_migration_stats_tool';
import { getMigrationRulesTool } from './rules/get_migration_rules_tool';
import { getRuleMigrationStatsTool } from './rules/get_rule_migration_stats_tool';
import { getRuleMigrationTranslationStatsTool } from './rules/get_rule_migration_translation_stats_tool';
import { getMissingRuleMigrationResourcesTool } from './rules/get_missing_rule_migration_resources_tool';
import { stopRuleMigrationTool } from './rules/stop_rule_migration_tool';
import { updateRuleMigrationTool } from './rules/update_rule_migration_tool';
import { deleteRuleMigrationTool } from './rules/delete_rule_migration_tool';
import { updateTranslatedRuleTool } from './rules/update_translated_rule_tool';

import { installMigrationRulesTool } from './rules/install_migration_rules_tool';

export const registerSiemMigrationTools = (
  agentBuilder: AgentBuilderPluginSetup,
  core: SecuritySolutionPluginCoreSetupDependencies,
  productFeaturesService: ProductFeaturesService,
  logger: Logger,
  experimentalFeatures: ExperimentalFeatures
) => {
  agentBuilder.tools.register(getRuleMigrationTool(core, logger, productFeaturesService));
  // Chat create-from-upload and resource upload additionally require both vendor import
  // features, so the routes they replay are always registered (the agent-builder flag is
  // already guaranteed by the caller), and ship in lockstep with the
  // automatic-migration-rules-create-migration skill.
  if (isRuleMigrationChatCreateEnabled(experimentalFeatures)) {
    agentBuilder.tools.register(createRuleMigrationTool(core, logger, productFeaturesService));
    agentBuilder.tools.register(
      addRuleMigrationResourcesTool(core, logger, productFeaturesService)
    );
  }
  agentBuilder.tools.register(startRuleMigrationTool(core, logger, productFeaturesService));
  agentBuilder.tools.register(getAllRuleMigrationStatsTool(core, logger, productFeaturesService));
  agentBuilder.tools.register(getMigrationRulesTool(core, logger, productFeaturesService));
  agentBuilder.tools.register(getRuleMigrationStatsTool(core, logger, productFeaturesService));
  agentBuilder.tools.register(
    getRuleMigrationTranslationStatsTool(core, logger, productFeaturesService)
  );
  agentBuilder.tools.register(
    getMissingRuleMigrationResourcesTool(core, logger, productFeaturesService)
  );
  agentBuilder.tools.register(stopRuleMigrationTool(core, logger, productFeaturesService));
  agentBuilder.tools.register(updateRuleMigrationTool(core, logger, productFeaturesService));
  agentBuilder.tools.register(deleteRuleMigrationTool(core, logger, productFeaturesService));
  agentBuilder.tools.register(updateTranslatedRuleTool(core, logger, productFeaturesService));
  agentBuilder.tools.register(installMigrationRulesTool(core, logger, productFeaturesService));
};
