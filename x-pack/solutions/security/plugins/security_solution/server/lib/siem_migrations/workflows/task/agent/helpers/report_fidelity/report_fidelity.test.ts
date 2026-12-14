/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getReportFidelity } from './report_fidelity';

const construct = {
  action_guid: 'a3',
  action_name: 'Send Slack message',
  action_slug: 'send_slack_message',
  construct: 'Agents::HTTPRequestAgent',
  verdict: 'partial',
  target: 'slack connector',
  intent: 'Notify the channel',
  reason: 'Connector ID needed.',
  remediation: 'Select a Slack connector',
};
// The prompt is piped into the structured model, and LangChain turns a function into a runnable
const modelReturning = (value: unknown) =>
  ({ withStructuredOutput: () => async () => value } as never);
const input = {
  sanitizedOriginalWorkflow: '{"name":"Alert testing"}',
  generatedWorkflow: { yaml: 'steps: []', valid: true, errors: [] },
  subWorkflows: [],
};

describe('reportFidelity', () => {
  it('should return the constructs the model reports', async () => {
    const report = { constructs: [construct], further_actions: ['Select a Slack connector'] };
    await expect(getReportFidelity({ model: modelReturning(report) })(input)).resolves.toEqual({
      fidelity_report: report,
    });
  });

  it('should fail with the schema error when the model returns an unknown verdict', async () => {
    const report = { constructs: [{ ...construct, verdict: 'fine' }], further_actions: [] };
    await expect(getReportFidelity({ model: modelReturning(report) })(input)).rejects.toThrow(
      'verdict'
    );
  });

  it('should show the judge the workflow id of each called sub-story', async () => {
    let promptText = '';
    const model = {
      withStructuredOutput: () => async (prompt: { toString: () => string }) => {
        promptText = prompt.toString();
        return { constructs: [], further_actions: [] };
      },
    } as never;
    await getReportFidelity({ model })({
      ...input,
      subWorkflows: [
        { action: 'Call MISP', name: 'MISP query', workflow_id: 'tines-default-misp-query' },
      ],
    });
    expect(promptText).toContain(
      '- "MISP query" → workflow.execute with workflow-id: tines-default-misp-query'
    );
  });
});
