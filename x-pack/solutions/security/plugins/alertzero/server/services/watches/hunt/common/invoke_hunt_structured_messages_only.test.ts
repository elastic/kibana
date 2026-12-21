/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ScopedModel } from '@kbn/agent-builder-server';
import type { ChatCompleteTemplate, InferenceConnector } from '@kbn/inference-common';
import { InferenceConnectorType } from '@kbn/inference-common';
import { InferenceChatModel } from '@kbn/inference-langchain';
import { z } from '@kbn/zod/v4';
import { invokeHuntStructured } from './invoke_hunt_structured';
import { selectHuntCallModel } from './select_hunt_call_model';

const schema = z.object({ verdict: z.string() });

const buildModel = (templateRequired: boolean) => {
  const invoke = jest.fn().mockResolvedValue({ verdict: 'from messages' });
  const chatComplete = jest.fn().mockResolvedValue({ content: '{"verdict":"from template"}' });
  const model = {
    connector: {
      connectorId: templateRequired ? 'template-only' : 'messages',
      metadata: templateRequired ? { capabilities: { templates: { policy: 'required' } } } : {},
    },
    chatModel: { withStructuredOutput: jest.fn().mockReturnValue({ invoke }) },
    inferenceClient: { chatComplete },
  } as unknown as ScopedModel;
  return { model, invoke, chatComplete };
};

/** A template the call must never open: any read of it throws. */
const unreadableTemplate = new Proxy({} as ChatCompleteTemplate, {
  get: (_target, key) => {
    throw new Error(`the template was read (${String(key)})`);
  },
});

describe('invokeHuntStructured on the model selected for a messages-only call', () => {
  it('sends the prompt as messages and never reads the template when the Cyber model requires one', async () => {
    const tier = buildModel(false);
    const cyber = buildModel(true);
    const model = selectHuntCallModel({
      tierModel: tier.model,
      cyberModel: cyber.model,
      messagesOnly: true,
    });

    expect(model).toBe(tier.model);
    await expect(
      invokeHuntStructured({
        model: tier.model,
        schema,
        prompt: 'validate this match',
        template: unreadableTemplate,
      })
    ).resolves.toEqual({ verdict: 'from messages' });
    expect(tier.invoke).toHaveBeenCalledWith('validate this match');
    expect(tier.chatComplete).not.toHaveBeenCalled();
    expect(cyber.chatComplete).not.toHaveBeenCalled();
  });

  it('ends a call the client never answers when the signal aborts', async () => {
    const chatComplete = jest.fn().mockReturnValue(new Promise(() => {}));
    const connector: InferenceConnector = {
      connectorId: 'messages',
      type: InferenceConnectorType.Inference,
      name: 'messages',
      config: {},
      capabilities: {},
      isInferenceEndpoint: true,
      isPreconfigured: true,
    };
    const tierModel = {
      connector,
      chatModel: new InferenceChatModel({ connector, chatComplete }),
      inferenceClient: { chatComplete: jest.fn() },
    } as unknown as ScopedModel;
    const cyber = buildModel(true);
    const model = selectHuntCallModel({ tierModel, cyberModel: cyber.model, messagesOnly: true });
    const controller = new AbortController();
    const settled = jest.fn();

    expect(model).toBe(tierModel);

    const call = invokeHuntStructured({
      model: tierModel,
      schema,
      prompt: 'validate this match',
      signal: controller.signal,
    });
    call.then(settled, settled);
    await new Promise((resolve) => setImmediate(resolve));

    expect(chatComplete).toHaveBeenCalledWith(
      expect.objectContaining({ abortSignal: controller.signal })
    );
    expect(settled).not.toHaveBeenCalled();

    controller.abort();

    await expect(call).rejects.toThrow();
    expect(cyber.chatComplete).not.toHaveBeenCalled();
  });

  it('still selects a tier model that requires a template, and that call sends the template', async () => {
    const tier = buildModel(true);
    const template: ChatCompleteTemplate = {
      id: '.synthetic-template',
      version: 1,
      variables: { report_text: 'report' },
    };
    const model = selectHuntCallModel({ tierModel: tier.model, messagesOnly: true });

    expect(model).toBe(tier.model);
    await expect(
      invokeHuntStructured({ model: tier.model, schema, prompt: 'validate this match', template })
    ).resolves.toEqual({ verdict: 'from template' });
    expect(tier.chatComplete).toHaveBeenCalledWith(expect.objectContaining({ template }));
    expect(tier.invoke).not.toHaveBeenCalled();
  });
});
