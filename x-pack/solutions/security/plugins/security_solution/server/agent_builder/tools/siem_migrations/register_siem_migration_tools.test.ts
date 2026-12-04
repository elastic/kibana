/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import { coreMock } from '@kbn/core/server/mocks';
import { agentBuilderMocks } from '@kbn/agent-builder-plugin/server/mocks';
import { isAllowedBuiltinTool } from '@kbn/agent-builder-server/allow_lists';

import { allowedExperimentalValues, type ExperimentalFeatures } from '../../../../common';
import type { ProductFeaturesService } from '../../../lib/product_features_service/product_features_service';
import { createAutomaticMigrationRulesCreateMigrationSkill } from '../../skills/siem_migration/automatic_migration_rules_create_migration_skill';
import { registerSiemMigrationTools } from './register_siem_migration_tools';
import {
  SIEM_MIGRATION_CREATE_RULE_MIGRATION_TOOL_ID,
  SIEM_MIGRATION_ADD_RULE_MIGRATION_RESOURCES_TOOL_ID,
} from './rules/tool_ids';

/**
 * `agentBuilderMocks.createSetup()` returns a bare `jest.fn()` for `tools.register`, which
 * accepts any id. Production goes through the tools service, which throws when the id is
 * missing from `AGENT_BUILDER_BUILTIN_TOOLS`. Re-applying that guard here is what makes the
 * test bite: without it, an unlisted tool registers cleanly and the test passes under the very
 * regression it exists to catch.
 */
const createAllowListEnforcingAgentBuilder = () => {
  const agentBuilder = agentBuilderMocks.createSetup();

  agentBuilder.tools.register.mockImplementation((tool) => {
    if (!isAllowedBuiltinTool(tool.id)) {
      throw new Error(
        `Built-in tool with id "${tool.id}" is not in the list of allowed built-in tools.`
      );
    }
  });

  return agentBuilder;
};

const registeredToolIds = (agentBuilder: ReturnType<typeof createAllowListEnforcingAgentBuilder>) =>
  agentBuilder.tools.register.mock.calls.map(([tool]) => tool.id);

describe('registerSiemMigrationTools', () => {
  const productFeaturesService = {
    isEnabled: jest.fn().mockReturnValue(true),
  } as unknown as ProductFeaturesService;

  const register = (overrides: Partial<ExperimentalFeatures> = {}) => {
    const agentBuilder = createAllowListEnforcingAgentBuilder();
    registerSiemMigrationTools(
      agentBuilder,
      coreMock.createSetup(),
      productFeaturesService,
      loggerMock.create(),
      { ...allowedExperimentalValues, ...overrides }
    );
    return agentBuilder;
  };

  it('should register both chat-create tools when chat create is enabled', () => {
    const agentBuilder = register();

    expect(registeredToolIds(agentBuilder)).toEqual(
      expect.arrayContaining([
        SIEM_MIGRATION_CREATE_RULE_MIGRATION_TOOL_ID,
        SIEM_MIGRATION_ADD_RULE_MIGRATION_RESOURCES_TOOL_ID,
      ])
    );
  });

  it('should not register the chat-create tools when the QRadar import is off', () => {
    const agentBuilder = register({ qradarRulesMigration: false });

    const registered = registeredToolIds(agentBuilder);
    expect(registered).not.toContain(SIEM_MIGRATION_CREATE_RULE_MIGRATION_TOOL_ID);
    expect(registered).not.toContain(SIEM_MIGRATION_ADD_RULE_MIGRATION_RESOURCES_TOOL_ID);
  });

  it('should register every tool the create skill needs', async () => {
    const agentBuilder = register();
    const registered = registeredToolIds(agentBuilder);
    const skillTools =
      (await createAutomaticMigrationRulesCreateMigrationSkill({
        chatCreate: true,
      }).getRegistryTools?.()) ?? [];

    expect(skillTools.length).toBeGreaterThan(0);
    expect(registered).toEqual(expect.arrayContaining(skillTools));
  });

  it('should only use tool ids from the allow-list', () => {
    const agentBuilder = register();

    const registered = registeredToolIds(agentBuilder);
    expect(registered.length).toBeGreaterThan(0);
    for (const toolId of registered) {
      expect(isAllowedBuiltinTool(toolId)).toBe(true);
    }
  });
});
