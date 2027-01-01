/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { last } from 'lodash';
import { createLlmProxy, createToolCallMessage, type LlmProxy } from '@kbn/ftr-llm-proxy';
import type { ScoutPage } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';
import { spaceTest as test } from '../../fixtures';
import { cleanupWorkflowsAndRules } from '../../fixtures/cleanup';

/**
 * These tests drive a real Agent Builder conversation against a scripted LLM and check that the
 * workflow the agent proposes reaches the YAML editor as a diff. The proposed_changes spec covers
 * how the editor resolves a proposal; it injects the proposal directly, so it does not cover how a
 * proposal gets from the chat to the editor.
 */

const GENERATE_WORKFLOW_TOOL = 'platform_core_generate_workflow';
/** The id the workflow editor gives its workflow attachment. */
const EDITOR_ATTACHMENT_ID = 'workflow-yaml-editor';
const FINAL_ANSWER = 'I proposed a fix in the workflow editor.';

type ProxyRequestBody = Parameters<Parameters<LlmProxy['intercept']>[0]['when']>[0];

const lastRole = (body: ProxyRequestBody) => last(body.messages)?.role;
const offersTool = (body: ProxyRequestBody, toolName: string) =>
  body.tools?.some((tool) => tool.function.name === toolName) ?? false;
const hasToolResult = (body: ProxyRequestBody) =>
  body.messages.some((message) => message.role === 'tool');
const isTitleRequest = (body: ProxyRequestBody) => offersTool(body, 'set_title');
const isAgentRequest = (body: ProxyRequestBody) => offersTool(body, GENERATE_WORKFLOW_TOOL);

/**
 * Scripts one agent turn: the agent calls generate_workflow on the editor attachment. Inside the
 * tool, the generation model replaces the YAML with `fixedYaml` and finishes. Then the agent answers.
 * Each request is matched by the tools it offers and the messages it has, so the order of the
 * calls does not matter.
 */
const scriptGenerateWorkflowTurn = (proxy: LlmProxy, fixedYaml: string) => {
  void proxy
    .intercept({
      name: 'title',
      when: isTitleRequest,
      responseMock: createToolCallMessage('set_title', { title: 'Workflow fix' }),
    })
    .completeAfterIntercept();
  void proxy
    .intercept({
      name: 'agent: call generate_workflow',
      when: (body) => isAgentRequest(body) && !hasToolResult(body),
      responseMock: createToolCallMessage(GENERATE_WORKFLOW_TOOL, {
        query: 'Fix the failing step',
        attachmentId: EDITOR_ATTACHMENT_ID,
      }),
    })
    .completeAfterIntercept();
  void proxy
    .intercept({
      name: 'generation: set_yaml',
      when: (body) => offersTool(body, 'set_yaml') && lastRole(body) !== 'tool',
      responseMock: createToolCallMessage('set_yaml', { yaml: fixedYaml }),
    })
    .completeAfterIntercept();
  void proxy
    .intercept({
      name: 'generation: done',
      when: (body) => offersTool(body, 'set_yaml') && lastRole(body) === 'tool',
      responseMock: 'Replaced the failing step.',
    })
    .completeAfterIntercept();
  void proxy
    .intercept({
      name: 'agent: final answer',
      // After a tool call the agent also gets an "attachment added" event, so the last message
      // is not always the tool result.
      when: (body) => isAgentRequest(body) && hasToolResult(body),
      responseMock: FINAL_ANSWER,
    })
    .completeAfterIntercept();
};

const DIAGNOSIS_ANSWER = 'The HTTP call fails because nothing listens on that port.';

/** Scripts one agent turn that answers with text only, as a diagnosis does. */
const scriptDiagnosisTurn = (proxy: LlmProxy) => {
  void proxy
    .intercept({
      name: 'title',
      when: isTitleRequest,
      responseMock: createToolCallMessage('set_title', { title: 'Diagnosis' }),
    })
    .completeAfterIntercept();
  void proxy
    .intercept({
      name: 'agent: diagnosis',
      when: (body) => isAgentRequest(body) && !hasToolResult(body),
      responseMock: DIAGNOSIS_ANSWER,
    })
    .completeAfterIntercept();
};

const getFailingWorkflowYaml = (name: string) => `name: ${name}
enabled: true
description: Fails on an unreachable HTTP call
triggers:
  - type: manual
steps:
  - name: call_api
    type: http
    with:
      url: http://127.0.0.1:1/unreachable
      method: GET
`;

const getFixedWorkflowYaml = (name: string) => `name: ${name}
enabled: true
description: Fails on an unreachable HTTP call
triggers:
  - type: manual
steps:
  - name: call_api
    type: console
    with:
      message: "fixed by the agent"
`;

const chatInput = (page: ScoutPage) => page.testSubj.locator('agentBuilderConversationInputEditor');

const openSidebarChat = async (page: ScoutPage) => {
  // The sidebar can open by itself when the space has an AI connector.
  if (!(await chatInput(page).isVisible())) {
    await page.testSubj.click('AgentBuilderNavControlButton');
  }
  await expect(chatInput(page)).toBeVisible();
};

const sendChatMessage = async (page: ScoutPage, message: string) => {
  await chatInput(page).click();
  await chatInput(page).fill(message);
  await page.testSubj.click('agentBuilderConversationInputSubmitButton');
};

test.describe(
  'Agent chat proposals reach the workflow editor',
  // Local only: Kibana must reach the proxy, which runs next to the test runner.
  { tag: ['@local-stateful-classic'] },
  () => {
    let proxy: LlmProxy;
    let connectorId: string | undefined;

    test.beforeAll(async ({ log, scoutSpace, apiServices }) => {
      proxy = await createLlmProxy(log);
      const connector = await apiServices.alerting.connectors.create(
        {
          name: 'scout-workflows-llm-proxy',
          connectorTypeId: '.gen-ai',
          config: {
            apiProvider: 'OpenAI',
            apiUrl: `http://localhost:${proxy.getPort()}`,
            defaultModel: 'gpt-4',
          },
          secrets: { apiKey: 'scout-test-key' },
        },
        scoutSpace.id
      );
      connectorId = connector.id;
      // A preconfigured connector would otherwise take priority over the proxy.
      await scoutSpace.uiSettings.set({ 'genAiSettings:defaultAIConnector': connector.id });
    });

    test.beforeEach(async ({ browserAuth }) => {
      proxy.clear();
      await browserAuth.loginAsPrivilegedUser();
    });

    test.afterAll(async ({ scoutSpace, apiServices }) => {
      proxy?.close();
      await scoutSpace.uiSettings.unset('genAiSettings:defaultAIConnector');
      if (connectorId) {
        await apiServices.alerting.connectors.delete(connectorId, scoutSpace.id);
      }
      await cleanupWorkflowsAndRules({ scoutSpace, apiServices });
    });

    test('a change the agent proposes from the editor chat shows as a diff', async ({
      page,
      pageObjects,
      apiServices,
    }) => {
      const name = 'Agent chat proposal';
      const workflow = await apiServices.workflows.create(getFailingWorkflowYaml(name));
      const fixedYaml = getFixedWorkflowYaml(name);
      scriptGenerateWorkflowTurn(proxy, fixedYaml);

      await pageObjects.workflowEditor.gotoWorkflow(workflow.id);
      await pageObjects.workflowEditor.waitForTestBridge();
      await openSidebarChat(page);
      await sendChatMessage(page, 'Fix the failing step');

      await expect(pageObjects.workflowEditor.acceptAllButton).toBeVisible({ timeout: 60_000 });
      await expect(page.testSubj.locator('agentBuilderResponseMessage')).toContainText(
        FINAL_ANSWER
      );

      await pageObjects.workflowEditor.acceptAllProposals();
      expect(await pageObjects.workflowEditor.getYamlEditorValue()).toBe(fixedYaml);
    });

    test('a fix the agent proposes from Diagnose with AI shows as a diff and keeps the chat', async ({
      page,
      pageObjects,
      apiServices,
    }) => {
      const name = 'Diagnose proposal';
      const workflow = await apiServices.workflows.create(getFailingWorkflowYaml(name));
      const { workflowExecutionId } = await apiServices.workflows.run(workflow.id, {});
      const execution = await apiServices.workflows.waitForTermination({ workflowExecutionId });
      expect(execution?.status).toBe('failed');

      const fixedYaml = getFixedWorkflowYaml(name);
      scriptGenerateWorkflowTurn(proxy, fixedYaml);

      await pageObjects.workflowExecution.gotoOverview(workflow.id, workflowExecutionId);
      // The editor registers its chat on mount. A click before that opens a separate chat.
      await pageObjects.workflowEditor.waitForTestBridge();
      // Diagnose sends its own first message, so the scripted turn starts on this click.
      await page.testSubj.click('workflowFailedStepDiagnose');

      await expect(pageObjects.workflowEditor.acceptAllButton).toBeVisible({ timeout: 60_000 });
      // The page leaves the Executions tab so the diff is visible.
      await expect(page).toHaveURL(/[?&]tab=workflow\b/);
      // The chat stays on the Diagnose conversation instead of resetting to a new one.
      await expect(page.testSubj.locator('agentBuilderResponseMessage')).toContainText(
        FINAL_ANSWER
      );

      await pageObjects.workflowEditor.acceptAllProposals();
      expect(await pageObjects.workflowEditor.getYamlEditorValue()).toBe(fixedYaml);
    });

    test('Diagnose with AI from the executions page, with no workflow editor, opens its own chat', async ({
      page,
      apiServices,
    }) => {
      const workflow = await apiServices.workflows.create(
        getFailingWorkflowYaml('Diagnose without editor')
      );
      const { workflowExecutionId } = await apiServices.workflows.run(workflow.id, {});
      const execution = await apiServices.workflows.waitForTermination({ workflowExecutionId });
      expect(execution?.status).toBe('failed');

      scriptDiagnosisTurn(proxy);

      await page.gotoApp('workflows/executions', { params: { executionId: workflowExecutionId } });
      await page.testSubj.click('workflowFailedStepDiagnose');

      await expect(page.testSubj.locator('agentBuilderResponseMessage')).toContainText(
        DIAGNOSIS_ANSWER,
        { timeout: 60_000 }
      );
      // No editor holds the workflow here, so the page stays where it is.
      await expect(page).toHaveURL(/\/workflows\/executions\?/);
    });
  }
);
