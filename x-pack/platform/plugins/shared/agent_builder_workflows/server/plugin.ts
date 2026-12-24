/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreSetup, CoreStart, Plugin, PluginInitializerContext } from '@kbn/core/server';
import type { Logger } from '@kbn/logging';
import type { BuiltinToolDefinition } from '@kbn/agent-builder-server';
import type { WorkflowsServerPluginSetup } from '@kbn/workflows-management-plugin/server';
import type { SecurityPluginStart } from '@kbn/security-plugin-types-server';
import type { PluginStartContract as ActionsPluginStart } from '@kbn/actions-plugin/server';
import type { PluginConfig } from './config';
import type {
  PluginSetupDependencies,
  PluginStartDependencies,
  AgentBuilderWorkflowsPluginSetup,
  AgentBuilderWorkflowsPluginStart,
} from './types';
import { WorkflowsAiTelemetryClient } from './telemetry/workflows_ai_telemetry_client';
import { createWorkflowSmlType } from './sml_types/workflow';
import { registerWorkflowYamlAttachment } from './attachment_types/workflow_yaml_attachment';
import { registerWorkflowYamlDiffAttachment } from './attachment_types/workflow_yaml_diff_attachment';
import { workflowAuthoringSkill } from './skills/workflow_authoring_skill';
import { registerGetConnectorsTool } from './tools/get_connectors_tool';
import { registerGetExamplesTool } from './tools/get_examples_tool';
import { registerGetStepDefinitionsTool } from './tools/get_step_definitions_tool';
import { registerGetTriggerDefinitionsTool } from './tools/get_trigger_definitions_tool';
import { registerGetWorkflowTool } from './tools/get_workflow_tool';
import { registerValidateWorkflowTool } from './tools/validate_workflow_tool';
import { registerWorkflowExecuteStepTool } from './tools/workflow_execute_step_tool';
import { getWorkflowExecutionStatusTool } from './tools/get_workflow_execution_status';
import { listWorkflowExecutionsTool } from './tools/list_workflow_executions';
import { findWorkflowsTool } from './tools/find_workflows';
import { resumeWorkflowExecutionTool } from './tools/resume_workflow_execution';
import { generateWorkflowTool } from './tools/generate_workflow';
import { executeWorkflowTool } from './tools/execute_workflow';

type WorkflowsManagementApi = WorkflowsServerPluginSetup['management'];

export class AgentBuilderWorkflowsPlugin implements Plugin<
  AgentBuilderWorkflowsPluginSetup,
  AgentBuilderWorkflowsPluginStart,
  PluginSetupDependencies,
  PluginStartDependencies
> {
  private readonly logger: Logger;
  private api: WorkflowsManagementApi | null = null;
  private security?: SecurityPluginStart;
  private actions?: ActionsPluginStart;

  constructor(context: PluginInitializerContext<PluginConfig>) {
    this.logger = context.logger.get();
  }

  setup(
    coreSetup: CoreSetup<PluginStartDependencies, AgentBuilderWorkflowsPluginStart>,
    setupDeps: PluginSetupDependencies
  ): AgentBuilderWorkflowsPluginSetup {
    const { agentBuilder, agentBuilderSml, workflowsManagement } = setupDeps;
    const api = workflowsManagement.management;
    this.api = api;

    const getSecurity = () => this.security;
    const getActions = () => this.actions;

    const aiTelemetryClient = new WorkflowsAiTelemetryClient(coreSetup.analytics, this.logger);

    // Workflow tools
    registerValidateWorkflowTool(agentBuilder, api);
    registerGetWorkflowTool(agentBuilder, api, getSecurity);
    registerGetStepDefinitionsTool(agentBuilder, api);
    registerGetTriggerDefinitionsTool(agentBuilder, api);
    registerGetConnectorsTool(agentBuilder, api);
    registerGetExamplesTool(agentBuilder);
    registerWorkflowExecuteStepTool(agentBuilder, api, getSecurity, getActions);

    // Workflow attachment types
    registerWorkflowYamlAttachment(agentBuilder, api, getSecurity);
    registerWorkflowYamlDiffAttachment(agentBuilder);

    // Workflow authoring skill
    agentBuilder.skills.register(workflowAuthoringSkill);

    // Workflow SML type for the agent context layer
    agentBuilderSml.registerType(createWorkflowSmlType(api, getSecurity));

    // Platform-level workflow execution tools
    const platformTools: Array<BuiltinToolDefinition<any>> = [
      getWorkflowExecutionStatusTool({ workflowsManagement, getSecurity }),
      resumeWorkflowExecutionTool({ workflowsManagement, getSecurity }),
      listWorkflowExecutionsTool({ workflowsManagement, getSecurity }),
      findWorkflowsTool({ workflowsManagement, getSecurity, logger: this.logger }),
      generateWorkflowTool({ workflowsManagement, aiTelemetryClient }),
      executeWorkflowTool({ workflowsManagement, getSecurity, getActions, logger: this.logger }),
    ];
    platformTools.forEach((tool) => agentBuilder.tools.register(tool));

    return {};
  }

  start(
    coreStart: CoreStart,
    startDeps: PluginStartDependencies
  ): AgentBuilderWorkflowsPluginStart {
    this.security = startDeps.security;
    this.actions = startDeps.actions;
    if (this.api) {
      this.api.setSmlClient(startDeps.agentBuilderSml, this.logger.get('sml'));
    }
    return {};
  }

  stop() {}
}
