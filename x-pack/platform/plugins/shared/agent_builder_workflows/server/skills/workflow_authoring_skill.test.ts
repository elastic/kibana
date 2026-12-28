/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { validateSkillDefinition } from '@kbn/agent-builder-server/skills/type_definition';
import { platformCoreTools } from '@kbn/agent-builder-common/tools';
import { workflowAuthoringSkill } from './workflow_authoring_skill';
import { WORKFLOW_YAML_ATTACHMENT_TYPE } from '@kbn/workflows/common/constants';
import { workflowTools } from '../../common/constants';

describe('workflowAuthoringSkill', () => {
  it('passes agent-builder validation', async () => {
    await expect(validateSkillDefinition(workflowAuthoringSkill)).resolves.toBeDefined();
  });

  describe('getRegistryTools', () => {
    it('includes all surviving workflow tools, find_workflows, generate_workflow, and execute_workflow', () => {
      const tools = workflowAuthoringSkill.getRegistryTools!();
      expect(tools).toEqual([
        ...Object.values(workflowTools),
        platformCoreTools.findWorkflows,
        platformCoreTools.generateWorkflow,
        platformCoreTools.executeWorkflow,
      ]);
    });

    it('does not include the deleted low-level edit tools', () => {
      const tools = workflowAuthoringSkill.getRegistryTools!();
      expect(tools).not.toContain('workflows.workflow_insert_step');
      expect(tools).not.toContain('workflows.workflow_modify_step');
      expect(tools).not.toContain('workflows.workflow_modify_step_property');
      expect(tools).not.toContain('workflows.workflow_modify_property');
      expect(tools).not.toContain('workflows.workflow_delete_step');
      expect(tools).not.toContain('workflows.workflow_set_yaml');
    });
  });

  describe('content', () => {
    it('uses find_workflows, not SML, for workflow discovery', () => {
      expect(workflowAuthoringSkill.content).toContain(platformCoreTools.findWorkflows);
      expect(workflowAuthoringSkill.content).not.toContain('sml_search');
      expect(workflowAuthoringSkill.content).not.toContain('sml_attach');
    });

    it('does not reference the removed list_workflows tool', () => {
      expect(workflowAuthoringSkill.content).not.toContain('list_workflows');
    });

    it('names get_workflow with attach for editing a found workflow', () => {
      expect(workflowAuthoringSkill.content).toContain(
        `${workflowTools.getWorkflow}\` with \`workflowId\` set to its \`id\` and \`attach: true\``
      );
    });

    it('references the workflow attachment type', () => {
      expect(workflowAuthoringSkill.content).toContain(WORKFLOW_YAML_ATTACHMENT_TYPE);
    });

    it('delegates creation and editing to generate_workflow', () => {
      expect(workflowAuthoringSkill.content).toContain(platformCoreTools.generateWorkflow);
    });

    it('instructs to use only the slack2 namespace for Slack steps', () => {
      expect(workflowAuthoringSkill.content).toContain('ONLY use the `slack2.*` namespace');
      expect(workflowAuthoringSkill.content).toContain('slack2.sendMessage');
      expect(workflowAuthoringSkill.content).not.toMatch(/type: slack$/m);
      expect(workflowAuthoringSkill.content).not.toMatch(/type: slack_api/);
    });

    it('instructs to use the ai.* step family and avoid deprecated model-connector step types', () => {
      expect(workflowAuthoringSkill.content).toContain('ONLY use the `ai.*` step family');
      expect(workflowAuthoringSkill.content).toContain('`ai.prompt`');
      expect(workflowAuthoringSkill.content).toContain('`ai.summarize`');
      expect(workflowAuthoringSkill.content).toContain('`ai.classify`');
      expect(workflowAuthoringSkill.content).toContain('`ai.agent`');
      expect(workflowAuthoringSkill.content).toContain('type: ai.prompt');
      expect(workflowAuthoringSkill.content).not.toMatch(/type: inference\./);
      expect(workflowAuthoringSkill.content).not.toMatch(/type: bedrock\./);
      expect(workflowAuthoringSkill.content).not.toMatch(/type: gen-ai\./);
      expect(workflowAuthoringSkill.content).not.toMatch(/type: gemini\./);
    });

    it('documents the Context Engine KI steps and the verified write pattern', () => {
      expect(workflowAuthoringSkill.content).toContain('context-engine.createKi');
      expect(workflowAuthoringSkill.content).toContain('context-engine.updateKi');
      expect(workflowAuthoringSkill.content).toContain('context-engine.deleteKi');
      expect(workflowAuthoringSkill.content).toContain('context-engine.verifyKi');
      expect(workflowAuthoringSkill.content).toContain('`contextEngine:enabled` advanced setting');
      expect(workflowAuthoringSkill.content).toContain('attributes.esql');
      expect(workflowAuthoringSkill.content).toContain('passes with empty `results`');
      expect(workflowAuthoringSkill.content).toContain(
        'steps.create_ki.output.verification.passed : false'
      );
      expect(workflowAuthoringSkill.content).not.toContain(
        'if: "steps.create_ki.output.verification.passed"'
      );
    });

    it('does not document the deleted low-level edit tools', () => {
      expect(workflowAuthoringSkill.content).not.toContain('workflow_insert_step');
      expect(workflowAuthoringSkill.content).not.toContain('workflow_modify_step');
      expect(workflowAuthoringSkill.content).not.toContain('workflow_set_yaml');
    });
  });
});
