/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EndpointAppContextService } from '../../../endpoint/endpoint_app_context_services';
import { createMockEndpointAppContext } from '../../../endpoint/mocks';
import { validateSkillDefinition } from '@kbn/agent-builder-server/skills/type_definition';
import {
  createEndpointResponseActionsSkill,
  ISOLATE_TOOL_ID,
  UNISOLATE_TOOL_ID,
  GET_ENDPOINT_STATUS_TOOL_ID,
  LIST_ENDPOINTS_TOOL_ID,
  RUNNING_PROCESSES_TOOL_ID,
  SCAN_TOOL_ID,
  GET_RESPONSE_ACTION_STATUS_TOOL_ID,
} from '.';

describe('createEndpointResponseActionsSkill', () => {
  let mockEndpointAppContextService: EndpointAppContextService;

  beforeEach(() => {
    mockEndpointAppContextService = createMockEndpointAppContext().service;
  });

  describe('skill definition', () => {
    it.each([[true, 'security-elastic-defend-configuration-troubleshooting']] as const)(
      'routes diagnosis with universal flag %s',
      (enabled, name) => {
        const skill = createEndpointResponseActionsSkill(mockEndpointAppContextService, {
          automaticTroubleshootingUniversalSkill: enabled,
        });
        expect(skill.description).toContain(`use ${name}.`);
        expect(skill.content).toContain(`routes to the ${name}\nskill.`);
        expect(skill.content).toContain(`load ${name} and follow it.`);
      }
    );

    it('returns a valid skill definition', () => {
      const skill = createEndpointResponseActionsSkill(mockEndpointAppContextService, {
        automaticTroubleshootingUniversalSkill: false,
      });

      expect(skill).toBeDefined();
      expect(skill.id).toBe('endpoint-response-actions');
      expect(skill.name).toBe('endpoint-response-actions');
      expect(skill.basePath).toBe('skills/security/endpoint');
      expect(skill.description).toContain('List enrolled Elastic Defend endpoints');
      expect(skill.description).toContain('elastic-defend-configuration-troubleshooting');
      expect(skill.description).toContain('by hostname or agent ID');
      expect(skill.description).toContain('isolation state');
      expect(skill.description).toContain('response action by ID');
      expect(skill.content).toContain('Endpoint Response Actions Skill');
    });

    it('leads the description with the capability, not excluded intents', () => {
      const skill = createEndpointResponseActionsSkill(mockEndpointAppContextService, {
        automaticTroubleshootingUniversalSkill: false,
      });
      const [firstSentence] = skill.description.split(/(?<=\.)\s/);
      expect(firstSentence).toMatch(/status|List/);
      expect(firstSentence).not.toMatch(/\bwhy\b|offline|missing|unhealthy/i);
      expect(skill.description).toContain('elastic-defend-configuration-troubleshooting');
      expect(skill.description.length).toBeLessThanOrEqual(1024);
    });

    it('stops diagnosis before routing to any response actions tool', () => {
      const skill = createEndpointResponseActionsSkill(mockEndpointAppContextService, {
        automaticTroubleshootingUniversalSkill: false,
      });
      const process = skill.content.slice(skill.content.indexOf('## Process'));
      expect(process).toMatch(/0\. .*WHY.*unhealthy.*offline.*missing/);
      expect(process).toContain('WHY a response action');
      expect(process).toContain("do not call this skill's tools");
      expect(process).toContain('load elastic-defend-configuration-troubleshooting');
      expect(process.indexOf('0.')).toBeLessThan(process.indexOf('1.'));
    });

    it('does not claim to be read-only and documents the shipped write-tool contract', () => {
      const skill = createEndpointResponseActionsSkill(mockEndpointAppContextService, {
        automaticTroubleshootingUniversalSkill: false,
      });
      const reference =
        skill.referencedContent?.find((entry) => entry.name === 'reference')?.content ?? '';

      for (const text of [skill.description, skill.content, reference]) {
        expect(text).not.toMatch(/read-only/i);
        expect(text).not.toMatch(/only reads state/i);
        expect(text).not.toMatch(/cannot isolate, release, scan/i);
      }
      expect(skill.description).toMatch(/isolate or release/);
      expect(skill.description).toMatch(/malware scan/);
      expect(skill.description.length).toBeLessThanOrEqual(1024);

      // the unshipped actions stay refused
      expect(skill.content).toMatch(/execute, kill-process.*not available/s);
      expect(skill.content).toContain('Response Actions UI');

      // one contract: write tools are called directly, ambiguity handled by the tool
      expect(skill.content).toContain('call directly');
      expect(skill.content).toContain('ambiguous_hostname');
      expect(skill.content).toMatch(/no\s+\\?`?get_endpoint_status\\?`? pre-check/);
      expect(reference).not.toMatch(/Before isolate or release, call/);
      expect(reference).toMatch(/isolate_host.*directly/);
      // only the tools that change the host pause for the analyst
      expect(skill.content).toContain(
        'running processes → `get_running_processes` (no confirmation)'
      );
      expect(skill.content).toMatch(
        /isolate, release and scan pause for\s+the analyst's confirmation/i
      );
      // running processes still enqueues a real action, so it needs an explicit ask
      expect(skill.content).toMatch(/only\s+when the analyst explicitly asks for the process list/);
      expect(skill.content).toMatch(/Do not call\s+`get_running_processes` for them/);
    });

    it('requires one confirmation per host by issuing write calls one at a time', () => {
      const skill = createEndpointResponseActionsSkill(mockEndpointAppContextService, {
        automaticTroubleshootingUniversalSkill: false,
      });
      const process = skill.content.slice(
        skill.content.indexOf('## Process'),
        skill.content.indexOf('## Guardrails')
      );
      const reference =
        skill.referencedContent?.find((entry) => entry.name === 'reference')?.content ?? '';

      expect(process).toContain('**Multiple hosts or actions**');
      expect(process).toMatch(/one write tool call per host per action, one\s+at a time/);
      expect(process).toMatch(/Never batch write calls in a single turn/);
      expect(process).toMatch(/deferred, not\s+declined/);
      expect(process.indexOf('**Multiple hosts or actions**')).toBeLessThan(
        process.indexOf('**Report**')
      );
      expect(reference).toContain('Write call deferred');
      expect(reference).toMatch(/several hosts.*one at a time.*never batch/s);
    });

    it('includes system instructions in content', () => {
      const skill = createEndpointResponseActionsSkill(mockEndpointAppContextService, {
        automaticTroubleshootingUniversalSkill: false,
      });

      expect(skill.content).toContain('Endpoint Response Actions Skill');
      expect(skill.content).toContain('When to Use This Skill');
      expect(skill.content).toContain('host by hostname or agent ID');
      expect(skill.content).toContain(
        'response action failed — that routes to the elastic-defend-configuration-troubleshooting'
      );
      expect(skill.content).toContain('Process');
      expect(skill.content).toContain('Guardrails');
      expect(skill.content).toContain('does not restrict');
      expect(skill.content).toContain('other loaded skills');
      expect(skill.content).not.toContain('Never use `platform.core.search`');
    });

    it('exposes detailed reference material via referencedContent', () => {
      const skill = createEndpointResponseActionsSkill(mockEndpointAppContextService, {
        automaticTroubleshootingUniversalSkill: false,
      });

      const reference =
        skill.referencedContent?.find((entry) => entry.name === 'reference')?.content ?? '';
      expect(reference).toContain('Error Handling Reference');
      expect(reference).toContain('Other skills');
      expect(reference).not.toContain('for endpoint or response action state');
      expect(reference).toContain('get_endpoint_status');
    });
  });

  describe('getInlineTools', () => {
    it('returns exactly 7 inline tools (list_endpoints, isolate_host, unisolate_host, get_endpoint_status, running_processes, scan, get_response_action_status)', async () => {
      const skill = createEndpointResponseActionsSkill(mockEndpointAppContextService, {
        automaticTroubleshootingUniversalSkill: false,
      });
      const inlineTools = await skill.getInlineTools?.();
      expect(inlineTools).toHaveLength(7);
      const toolIds = (inlineTools ?? []).map((t) => t.id);
      expect(toolIds).toContain(LIST_ENDPOINTS_TOOL_ID);
      expect(toolIds).toContain(ISOLATE_TOOL_ID);
      expect(toolIds).toContain(UNISOLATE_TOOL_ID);
      expect(toolIds).toContain(GET_ENDPOINT_STATUS_TOOL_ID);
      expect(toolIds).toContain(RUNNING_PROCESSES_TOOL_ID);
      expect(toolIds).toContain(SCAN_TOOL_ID);
      expect(toolIds).toContain(GET_RESPONSE_ACTION_STATUS_TOOL_ID);
    });

    it('satisfies the 7-tool hard cap enforced by validateSkillDefinition', async () => {
      const skill = createEndpointResponseActionsSkill(mockEndpointAppContextService, {
        automaticTroubleshootingUniversalSkill: false,
      });
      await expect(validateSkillDefinition(skill)).resolves.toBeDefined();
    });

    it('includes isolate_host tool', async () => {
      const skill = createEndpointResponseActionsSkill(mockEndpointAppContextService, {
        automaticTroubleshootingUniversalSkill: false,
      });

      const inlineTools = await skill.getInlineTools?.();

      const isolateTool = inlineTools?.find((tool) => tool.id === ISOLATE_TOOL_ID);

      expect(isolateTool).toBeDefined();
      expect(isolateTool?.description).toContain('Isolates a host');
    });

    it('includes unisolate_host tool', async () => {
      const skill = createEndpointResponseActionsSkill(mockEndpointAppContextService, {
        automaticTroubleshootingUniversalSkill: false,
      });

      const inlineTools = await skill.getInlineTools?.();

      const unisolateTool = inlineTools?.find((tool) => tool.id === UNISOLATE_TOOL_ID);

      expect(unisolateTool).toBeDefined();
      expect(unisolateTool?.description).toContain('Un-isolates a host');
    });

    it('includes get_endpoint_status tool', async () => {
      const skill = createEndpointResponseActionsSkill(mockEndpointAppContextService, {
        automaticTroubleshootingUniversalSkill: false,
      });

      const inlineTools = await skill.getInlineTools?.();

      const statusTool = inlineTools?.find((tool) => tool.id === GET_ENDPOINT_STATUS_TOOL_ID);

      expect(statusTool).toBeDefined();
      expect(statusTool?.description).toContain('Retrieves the current status');
    });

    it('includes get_response_action_status tool', async () => {
      const skill = createEndpointResponseActionsSkill(mockEndpointAppContextService, {
        automaticTroubleshootingUniversalSkill: false,
      });

      const inlineTools = await skill.getInlineTools?.();

      const statusTool = inlineTools?.find(
        (tool) => tool.id === GET_RESPONSE_ACTION_STATUS_TOOL_ID
      );

      expect(statusTool).toBeDefined();
      expect(statusTool?.description).toContain('action ID');
    });
  });
});
