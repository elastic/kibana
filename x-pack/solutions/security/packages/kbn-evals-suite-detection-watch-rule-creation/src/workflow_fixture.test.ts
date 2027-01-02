/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpHandler } from '@kbn/core/public';
import type { EvalConnector } from '@kbn/evals';
import { ToolingLog } from '@kbn/tooling-log';
import { getManagedWorkflowDefinition } from '@kbn/workflows/managed';
import { RULE_CREATION_WORKFLOW_ID } from './constants';
import { assertWorkflowInstalled, parseSteps, pinDraftModel } from './workflow_fixture';

const log = new ToolingLog();
const shipped = getManagedWorkflowDefinition(RULE_CREATION_WORKFLOW_ID)?.yaml ?? '';
const workflowFetch = (yaml: string) => jest.fn(async () => ({ yaml })) as unknown as HttpHandler;

describe('parseSteps', () => {
  it('reads each top-level step and its type', () => {
    const steps = parseSteps(
      'name: x\nsteps:\n  - name: a\n    type: data.set\n    with:\n      type: nested\n  - name: b\n    type: ai.agent\noutputs:\n  - name: c\n'
    );
    expect([...steps]).toEqual([
      ['a', 'data.set'],
      ['b', 'ai.agent'],
    ]);
  });
});

describe('assertWorkflowInstalled', () => {
  it('accepts the workflow this suite was written for', async () => {
    await expect(
      assertWorkflowInstalled({ fetch: workflowFetch(shipped), log })
    ).resolves.toBeDefined();
  });

  // An older workflow had the same step names, but drafted with an agent.
  it('rejects a workflow whose draft step is another type', async () => {
    const older = shipped.replace('type: security.draftDetectionRule', 'type: data.set');
    await expect(assertWorkflowInstalled({ fetch: workflowFetch(older), log })).rejects.toThrow(
      'drafts with a data.set step'
    );
  });
});

describe('pinDraftModel', () => {
  const SOL = '.openai-gpt-6-sol-chat_completion';
  const connector = {
    id: 'eis-openai-gpt-6-sol',
    name: 'Sol',
    actionTypeId: '.inference',
    config: { inferenceId: SOL },
  } as unknown as EvalConnector;

  const settingsFetch = () => {
    interface Endpoint {
      id: string;
      parameters?: Record<string, unknown>;
    }
    let features: Array<{ feature_id: string; endpoints: Endpoint[] }> = [
      { feature_id: 'alertzero_frontier', endpoints: [{ id: 'default' }] },
    ];
    const fetch = jest.fn(async (_path: string, options: { method: string; body?: string }) => {
      if (options.method === 'PUT') {
        features = JSON.parse(options.body ?? '{}').features;
        return {};
      }
      return { data: { features } };
    });
    return {
      fetch: fetch as unknown as HttpHandler,
      frontier: () => features.find(({ feature_id: id }) => id === 'alertzero_frontier'),
      set: (endpoint: Endpoint) => {
        features = [{ feature_id: 'alertzero_frontier', endpoints: [endpoint] }];
      },
    };
  };

  it('restores the previous model', async () => {
    const settings = settingsFetch();
    const { restore } = await pinDraftModel({ fetch: settings.fetch, log, connector });
    expect(settings.frontier()?.endpoints).toEqual([{ id: SOL }]);

    await restore();

    expect(settings.frontier()?.endpoints).toEqual([{ id: 'default' }]);
  });

  it('leaves the model as is when it changed during the run', async () => {
    const settings = settingsFetch();
    const { restore } = await pinDraftModel({ fetch: settings.fetch, log, connector });
    settings.set({ id: 'other' });

    await restore();

    expect(settings.frontier()?.endpoints).toEqual([{ id: 'other' }]);
  });

  it('keeps a parameter change made during the run on the same model', async () => {
    const settings = settingsFetch();
    const { restore } = await pinDraftModel({ fetch: settings.fetch, log, connector });
    const tuned = { id: SOL, parameters: { reasoning: { effort: 'high' } } };
    settings.set(tuned);

    await restore();

    expect(settings.frontier()?.endpoints).toEqual([tuned]);
  });
});
