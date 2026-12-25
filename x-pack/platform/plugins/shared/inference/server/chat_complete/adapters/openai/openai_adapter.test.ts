/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isNativeFunctionCallingSupportedMock } from './openai_adapter.test.mocks';
import type OpenAI from 'openai';
import { v4 } from 'uuid';
import { PassThrough } from 'stream';
import { pick } from 'lodash';
import { lastValueFrom, toArray, filter, of, noop } from 'rxjs';
import { loggerMock } from '@kbn/logging-mocks';
import {
  ToolChoiceType,
  ChatCompletionEventType,
  isChatCompletionChunkEvent,
  MessageRole,
  InferenceConnectorType,
} from '@kbn/inference-common';
import type { ChatCompletionReasoning, InferenceConnector } from '@kbn/inference-common';
import { observableIntoEventSourceStream } from '../../../util/observable_into_event_source_stream';
import type { InferenceExecutor } from '../../utils/inference_executor';
import { openAIAdapter } from './openai_adapter';

function createOpenAIChunk({
  delta,
  usage,
}: {
  delta?: OpenAI.ChatCompletionChunk['choices'][number]['delta'];
  usage?: OpenAI.ChatCompletionChunk['usage'];
}): OpenAI.ChatCompletionChunk {
  return {
    choices: delta
      ? [
          {
            finish_reason: null,
            index: 0,
            delta,
          },
        ]
      : [],
    created: new Date().getTime(),
    id: v4(),
    model: 'gpt-4o',
    object: 'chat.completion.chunk',
    usage,
  };
}

function createOpenAIResponse({
  content = null,
  tool_calls = [],
  usage,
}: {
  content?: string | null;
  tool_calls?: OpenAI.ChatCompletion['choices'][0]['message']['tool_calls'];
  usage?: OpenAI.ChatCompletion['usage'];
}): OpenAI.ChatCompletion {
  return {
    id: v4(),
    created: new Date().getTime(),
    model: 'gpt-4o',
    object: 'chat.completion',
    choices: [
      {
        index: 0,
        finish_reason: 'stop',
        message: { content, refusal: null, role: 'assistant', tool_calls },
        logprobs: null,
      },
    ],
    usage,
  };
}

describe('openAIAdapter', () => {
  const executorMock = {
    getConnector: jest.fn(),
    invoke: jest.fn(),
  } as InferenceExecutor & {
    invoke: jest.MockedFn<InferenceExecutor['invoke']>;
    getConnector: jest.MockedFn<InferenceExecutor['getConnector']>;
  };

  const logger = loggerMock.create();
  const connector: InferenceConnector = {
    type: InferenceConnectorType.OpenAI,
    name: 'OpenAI connector',
    connectorId: 'test-connector-id',
    config: {},
    capabilities: {},
    isInferenceEndpoint: false,
    isPreconfigured: false,
  };

  beforeEach(() => {
    executorMock.invoke.mockReset();
    executorMock.getConnector.mockReset().mockReturnValue(connector);
    isNativeFunctionCallingSupportedMock.mockReset().mockReturnValue(true);

    executorMock.invoke.mockImplementation(async () => {
      return {
        actionId: '',
        status: 'ok',
        data: new PassThrough(),
      };
    });
  });

  const defaultArgs = {
    executor: executorMock,
    logger,
  };

  function getRequest() {
    const params = executorMock.invoke.mock.calls[0][0].subActionParams as Record<string, any>;

    return { stream: params.stream, body: JSON.parse(params.body) };
  }

  function getSubActionParams() {
    return executorMock.invoke.mock.calls[0][0].subActionParams as Record<string, unknown>;
  }

  describe('when creating the request', () => {
    it('correctly formats messages ', () => {
      openAIAdapter
        .chatComplete({
          ...defaultArgs,
          system: 'system',
          messages: [
            {
              role: MessageRole.User,
              content: 'question',
            },
            {
              role: MessageRole.Assistant,
              content: 'answer',
            },
            {
              role: MessageRole.User,
              content: 'another question',
            },
          ],
        })
        .subscribe(noop);

      expect(getRequest().body.messages).toEqual([
        {
          content: 'system',
          role: 'system',
        },
        {
          content: 'question',
          role: 'user',
        },
        {
          content: 'answer',
          role: 'assistant',
        },
        {
          content: 'another question',
          role: 'user',
        },
      ]);
    });

    it('passes maxContentLength for buffered requests', () => {
      openAIAdapter
        .chatComplete({
          ...defaultArgs,
          messages: [{ role: MessageRole.User, content: 'question' }],
          stream: false,
          maxContentLength: 10 * 1024 * 1024,
        })
        .subscribe(noop);

      expect(getSubActionParams()).toEqual(
        expect.objectContaining({
          stream: false,
          maxContentLength: 10 * 1024 * 1024,
        })
      );
    });

    it('passes maxContentLength for streaming requests', () => {
      // Streaming responses are still subject to the connector's axios `maxContentLength`
      // (enforced while the response stream is consumed), so the override must be forwarded
      // for streaming requests too — otherwise large streamed completions fail at the 1MB default.
      openAIAdapter
        .chatComplete({
          ...defaultArgs,
          messages: [{ role: MessageRole.User, content: 'question' }],
          stream: true,
          maxContentLength: 10 * 1024 * 1024,
        })
        .subscribe(noop);

      expect(getSubActionParams()).toEqual(
        expect.objectContaining({
          stream: true,
          maxContentLength: 10 * 1024 * 1024,
        })
      );
    });

    it('forwards only connector-supported telemetry metadata', () => {
      openAIAdapter
        .chatComplete({
          ...defaultArgs,
          messages: [{ role: MessageRole.User, content: 'question' }],
          metadata: {
            connectorTelemetry: {
              pluginId: 'feature',
              aggregateBy: 'parent',
              productSolution: 'solution',
              productFeature: 'product-feature',
              interactionId: 'interaction-1',
            },
          },
        })
        .subscribe(noop);

      expect(getSubActionParams().telemetryMetadata).toEqual({
        pluginId: 'feature',
        aggregateBy: 'parent',
      });
    });

    it('correctly formats messages with content parts', () => {
      openAIAdapter
        .chatComplete({
          executor: executorMock,
          logger,
          messages: [
            {
              role: MessageRole.User,
              content: [
                {
                  type: 'text',
                  text: 'question',
                },
              ],
            },
            {
              role: MessageRole.Assistant,
              content: 'answer',
            },
            {
              role: MessageRole.User,
              content: [
                {
                  type: 'image',
                  source: {
                    data: 'aaaaaa',
                    mimeType: 'image/png',
                  },
                },
                {
                  type: 'image',
                  source: {
                    data: 'bbbbbb',
                    mimeType: 'image/png',
                  },
                },
              ],
            },
          ],
        })
        .subscribe(noop);

      expect(executorMock.invoke).toHaveBeenCalledTimes(1);

      const {
        body: { messages },
      } = getRequest();

      expect(messages).toEqual([
        {
          content: [
            {
              text: 'question',
              type: 'text',
            },
          ],
          role: 'user',
        },
        {
          content: 'answer',
          role: 'assistant',
        },
        {
          content: [
            {
              type: 'image_url',
              image_url: {
                url: 'data:image/png;base64,aaaaaa',
              },
            },
            {
              type: 'image_url',
              image_url: {
                url: 'data:image/png;base64,bbbbbb',
              },
            },
          ],
          role: 'user',
        },
      ]);
    });

    it('injects a dummy tool when history has tool use and tools are omitted', () => {
      openAIAdapter
        .chatComplete({
          ...defaultArgs,
          messages: [
            {
              role: MessageRole.User,
              content: 'question',
            },
            {
              role: MessageRole.Assistant,
              content: 'answer',
              toolCalls: [
                {
                  function: {
                    name: 'my_function',
                    arguments: {
                      foo: 'bar',
                    },
                  },
                  toolCallId: '0',
                },
              ],
            },
            {
              name: 'my_function',
              role: MessageRole.Tool,
              toolCallId: '0',
              response: {
                bar: 'foo',
              },
            },
          ],
        })
        .subscribe(noop);

      expect(pick(getRequest().body, 'tools')).toEqual({
        tools: [
          {
            type: 'function',
            function: {
              name: 'doNotCallThisTool',
              description: 'Do not call this tool, it is strictly forbidden',
              parameters: {
                type: 'object',
                properties: {},
              },
            },
          },
        ],
      });
    });

    it('correctly formats tools and tool choice', () => {
      openAIAdapter
        .chatComplete({
          ...defaultArgs,
          system: 'system',
          messages: [
            {
              role: MessageRole.User,
              content: 'question',
            },
            {
              role: MessageRole.Assistant,
              content: 'answer',
              toolCalls: [
                {
                  function: {
                    name: 'my_function',
                    arguments: {
                      foo: 'bar',
                    },
                  },
                  toolCallId: '0',
                },
              ],
            },
            {
              name: 'my_function',
              role: MessageRole.Tool,
              toolCallId: '0',
              response: {
                bar: 'foo',
              },
            },
          ],
          toolChoice: { function: 'myFunction' },
          tools: {
            myFunction: {
              description: 'myFunction',
            },
            myFunctionWithArgs: {
              description: 'myFunctionWithArgs',
              schema: {
                type: 'object',
                properties: {
                  foo: {
                    type: 'string',
                    description: 'foo',
                  },
                },
                required: ['foo'],
              },
            },
          },
        })
        .subscribe(noop);

      expect(pick(getRequest().body, 'messages', 'tools', 'tool_choice')).toEqual({
        messages: [
          {
            content: 'system',
            role: 'system',
          },
          {
            content: 'question',
            role: 'user',
          },
          {
            content: 'answer',
            role: 'assistant',
            tool_calls: [
              {
                function: {
                  name: 'my_function',
                  arguments: JSON.stringify({ foo: 'bar' }),
                },
                id: '0',
                type: 'function',
              },
            ],
          },
          {
            role: 'tool',
            tool_call_id: '0',
            content: JSON.stringify({ bar: 'foo' }),
          },
        ],
        tools: [
          {
            function: {
              name: 'myFunction',
              description: 'myFunction',
              parameters: {
                type: 'object',
                properties: {},
              },
            },
            type: 'function',
          },
          {
            function: {
              name: 'myFunctionWithArgs',
              description: 'myFunctionWithArgs',
              parameters: {
                type: 'object',
                properties: {
                  foo: {
                    type: 'string',
                    description: 'foo',
                  },
                },
                required: ['foo'],
              },
            },
            type: 'function',
          },
        ],
        tool_choice: {
          function: {
            name: 'myFunction',
          },
          type: 'function',
        },
      });
    });

    it('propagates the abort signal when provided', () => {
      const abortController = new AbortController();

      openAIAdapter
        .chatComplete({
          logger,
          executor: executorMock,
          messages: [{ role: MessageRole.User, content: 'question' }],
          abortSignal: abortController.signal,
        })
        .subscribe(noop);

      expect(executorMock.invoke).toHaveBeenCalledTimes(1);
      expect(executorMock.invoke).toHaveBeenCalledWith({
        subAction: 'stream',
        subActionParams: expect.objectContaining({
          signal: abortController.signal,
        }),
      });
    });

    it('uses the right value for functionCalling=auto', () => {
      isNativeFunctionCallingSupportedMock.mockReturnValue(false);

      openAIAdapter
        .chatComplete({
          logger,
          executor: executorMock,
          messages: [{ role: MessageRole.User, content: 'question' }],
          tools: {
            foo: { description: 'my tool' },
          },
          toolChoice: ToolChoiceType.auto,
          functionCalling: 'auto',
        })
        .subscribe(noop);

      expect(executorMock.invoke).toHaveBeenCalledTimes(1);
      expect(getRequest().body.tools).toBeUndefined();
    });

    it('propagates the temperature parameter', () => {
      openAIAdapter
        .chatComplete({
          logger,
          executor: executorMock,
          messages: [{ role: MessageRole.User, content: 'question' }],
          temperature: 0.7,
        })
        .subscribe(noop);

      expect(executorMock.invoke).toHaveBeenCalledTimes(1);
      expect(getRequest().body.temperature).toBe(0.7);
    });

    it('forwards maxTokens as max_tokens', () => {
      openAIAdapter
        .chatComplete({
          logger,
          executor: executorMock,
          messages: [{ role: MessageRole.User, content: 'question' }],
          maxTokens: 16000,
        })
        .subscribe(noop);

      expect(getRequest().body.max_tokens).toBe(16000);
    });

    it('omits max_tokens when maxTokens is not set, so the provider default applies', () => {
      openAIAdapter
        .chatComplete({
          logger,
          executor: executorMock,
          messages: [{ role: MessageRole.User, content: 'question' }],
        })
        .subscribe(noop);

      expect(getRequest().body).not.toHaveProperty('max_tokens');
      expect(getRequest().body).not.toHaveProperty('max_completion_tokens');
    });

    it('sends max_completion_tokens for reasoning models that reject max_tokens', () => {
      openAIAdapter
        .chatComplete({
          logger,
          executor: executorMock,
          messages: [{ role: MessageRole.User, content: 'question' }],
          modelName: 'gpt-5',
          maxTokens: 16000,
        })
        .subscribe(noop);

      expect(getRequest().body.max_completion_tokens).toBe(16000);
      expect(getRequest().body).not.toHaveProperty('max_tokens');
    });

    it('omits a non-positive maxTokens value', () => {
      openAIAdapter
        .chatComplete({
          logger,
          executor: executorMock,
          messages: [{ role: MessageRole.User, content: 'question' }],
          maxTokens: -1,
        })
        .subscribe(noop);

      expect(getRequest().body).not.toHaveProperty('max_tokens');
      expect(getRequest().body).not.toHaveProperty('max_completion_tokens');
    });

    it('propagates the modelName parameter', () => {
      openAIAdapter
        .chatComplete({
          logger,
          executor: executorMock,
          messages: [{ role: MessageRole.User, content: 'question' }],
          modelName: 'gpt-4o',
        })
        .subscribe(noop);

      expect(executorMock.invoke).toHaveBeenCalledTimes(1);
      expect(getRequest().body.model).toBe('gpt-4o');
    });

    describe('reasoning effort', () => {
      const tools = {
        my_function: {
          description: 'my function',
          schema: { type: 'object' as const, properties: {} },
        },
      };
      const messages = [{ role: MessageRole.User as const, content: 'question' }];

      it('sends reasoning_effort none for gpt-5.6 models when native tools are present', () => {
        openAIAdapter
          .chatComplete({ ...defaultArgs, messages, tools, modelName: 'gpt-5.6-terra' })
          .subscribe(noop);

        expect(getRequest().body.reasoning_effort).toBe('none');
      });

      it('falls back to the connector default model', () => {
        executorMock.getConnector.mockReturnValue({
          ...connector,
          config: { defaultModel: 'gpt-6-luna' },
        });

        openAIAdapter.chatComplete({ ...defaultArgs, messages, tools }).subscribe(noop);

        expect(getRequest().body.reasoning_effort).toBe('none');
      });

      it('uses the model configured on an Azure connector', () => {
        executorMock.getConnector.mockReturnValue({
          ...connector,
          config: {
            apiProvider: 'Azure OpenAI',
            apiUrl:
              'https://my-resource.openai.azure.com/openai/deployments/production-chat/chat/completions?api-version=2026-06-01',
            defaultModel: 'gpt-6-luna',
          },
        });

        openAIAdapter.chatComplete({ ...defaultArgs, messages, tools }).subscribe(noop);

        expect(getRequest().body.reasoning_effort).toBe('none');
      });

      it('does not infer the model from the Azure deployment name', () => {
        executorMock.getConnector.mockReturnValue({
          ...connector,
          config: {
            apiProvider: 'Azure OpenAI',
            apiUrl:
              'https://my-resource.openai.azure.com/openai/deployments/gpt-6-luna-prod/chat/completions?api-version=2026-06-01',
          },
        });

        openAIAdapter.chatComplete({ ...defaultArgs, messages, tools }).subscribe(noop);

        expect(getRequest().body).not.toHaveProperty('reasoning_effort');
      });

      it('omits reasoning_effort for models that do not require it', () => {
        openAIAdapter
          .chatComplete({ ...defaultArgs, messages, tools, modelName: 'gpt-5.4' })
          .subscribe(noop);

        expect(getRequest().body).not.toHaveProperty('reasoning_effort');
      });

      it('omits reasoning_effort when no tools are present', () => {
        openAIAdapter
          .chatComplete({ ...defaultArgs, messages, modelName: 'gpt-5.6-terra' })
          .subscribe(noop);

        expect(getRequest().body).not.toHaveProperty('reasoning_effort');
      });

      it('omits reasoning_effort with simulated function calling', () => {
        openAIAdapter
          .chatComplete({
            ...defaultArgs,
            messages,
            tools,
            modelName: 'gpt-5.6-terra',
            functionCalling: 'simulated',
          })
          .subscribe(noop);

        expect(getRequest().body).not.toHaveProperty('reasoning_effort');
      });

      it('sends none and logs when the caller requested reasoning on a model that requires none', () => {
        const requested: ChatCompletionReasoning[] = [{ effort: 'high' }, { enabled: true }];

        for (const reasoning of requested) {
          logger.debug.mockClear();
          executorMock.invoke.mockClear();

          openAIAdapter
            .chatComplete({
              ...defaultArgs,
              messages,
              tools,
              modelName: 'gpt-5.6-terra',
              reasoning,
            })
            .subscribe(noop);

          expect(getRequest().body.reasoning_effort).toBe('none');
          expect(logger.debug).toHaveBeenCalledWith(
            expect.stringContaining('Overriding the requested reasoning')
          );
        }
      });

      it('does not log when the caller did not ask for reasoning', () => {
        logger.debug.mockClear();

        openAIAdapter
          .chatComplete({
            ...defaultArgs,
            messages,
            tools,
            modelName: 'gpt-5.6-terra',
            reasoning: { effort: 'none' },
          })
          .subscribe(noop);

        expect(getRequest().body.reasoning_effort).toBe('none');
        expect(logger.debug).not.toHaveBeenCalled();
      });

      it('does not forward the caller reasoning for other models', () => {
        openAIAdapter
          .chatComplete({
            ...defaultArgs,
            messages,
            tools,
            modelName: 'gpt-4o',
            reasoning: { effort: 'high', summary: 'auto' },
          })
          .subscribe(noop);

        expect(getRequest().body).not.toHaveProperty('reasoning_effort');
        expect(getRequest().body).not.toHaveProperty('reasoning');
      });
    });
  });

  describe('streaming mode', () => {
    it('sets streaming to true', () => {
      openAIAdapter
        .chatComplete({
          ...defaultArgs,
          stream: true,
          messages: [
            {
              role: MessageRole.User,
              content: 'question',
            },
          ],
        })
        .subscribe(noop);

      expect(getRequest().stream).toBe(true);
      expect(getRequest().body.stream).toBe(true);
    });

    describe('when handling the response', () => {
      it('throws an error if the connector response is in error', async () => {
        executorMock.invoke.mockImplementation(async () => {
          return {
            actionId: 'actionId',
            status: 'error',
            serviceMessage: 'something went wrong',
            data: undefined,
          };
        });

        await expect(
          lastValueFrom(
            openAIAdapter
              .chatComplete({
                ...defaultArgs,
                stream: true,
                messages: [{ role: MessageRole.User, content: 'Hello' }],
              })
              .pipe(toArray())
          )
        ).rejects.toThrowErrorMatchingInlineSnapshot(
          `"Error calling connector: something went wrong"`
        );
      });

      it('emits chunk events', async () => {
        const source$ = of(
          createOpenAIChunk({
            delta: {
              content: 'First',
            },
          }),
          createOpenAIChunk({
            delta: {
              content: ', second',
            },
          })
        );

        executorMock.invoke.mockImplementation(async () => {
          return {
            actionId: '',
            status: 'ok',
            data: observableIntoEventSourceStream(source$, logger),
          };
        });

        const response$ = openAIAdapter.chatComplete({
          ...defaultArgs,
          stream: true,
          messages: [
            {
              role: MessageRole.User,
              content: 'Hello',
            },
          ],
        });

        const allChunks = await lastValueFrom(
          response$.pipe(filter(isChatCompletionChunkEvent), toArray())
        );

        expect(allChunks).toEqual([
          {
            content: 'First',
            tool_calls: [],
            type: ChatCompletionEventType.ChatCompletionChunk,
          },
          {
            content: ', second',
            tool_calls: [],
            type: ChatCompletionEventType.ChatCompletionChunk,
          },
        ]);
      });

      it('emits chunk events with tool calls', async () => {
        const source$ = of(
          createOpenAIChunk({
            delta: {
              content: 'First',
            },
          }),
          createOpenAIChunk({
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id: '0',
                  function: {
                    name: 'my_function',
                    arguments: '{}',
                  },
                },
              ],
            },
          })
        );

        executorMock.invoke.mockImplementation(async () => {
          return {
            actionId: '',
            status: 'ok',
            data: observableIntoEventSourceStream(source$, logger),
          };
        });

        const response$ = openAIAdapter.chatComplete({
          ...defaultArgs,
          stream: true,
          messages: [
            {
              role: MessageRole.User,
              content: 'Hello',
            },
          ],
        });

        const allChunks = await lastValueFrom(
          response$.pipe(filter(isChatCompletionChunkEvent), toArray())
        );

        expect(allChunks).toEqual([
          {
            content: 'First',
            tool_calls: [],
            type: ChatCompletionEventType.ChatCompletionChunk,
          },
          {
            content: '',
            tool_calls: [
              {
                function: {
                  name: 'my_function',
                  arguments: '{}',
                },
                index: 0,
                toolCallId: '0',
              },
            ],
            type: ChatCompletionEventType.ChatCompletionChunk,
          },
        ]);
      });

      it('emits token count events', async () => {
        const source$ = of(
          createOpenAIChunk({
            delta: {
              content: 'chunk',
            },
          }),
          createOpenAIChunk({
            usage: {
              prompt_tokens: 50,
              completion_tokens: 100,
              total_tokens: 150,
            },
          })
        );

        executorMock.invoke.mockImplementation(async () => {
          return {
            actionId: '',
            status: 'ok',
            data: observableIntoEventSourceStream(source$, logger),
          };
        });

        const response$ = openAIAdapter.chatComplete({
          ...defaultArgs,
          stream: true,
          messages: [
            {
              role: MessageRole.User,
              content: 'Hello',
            },
          ],
        });

        const allChunks = await lastValueFrom(response$.pipe(toArray()));

        expect(allChunks).toEqual([
          {
            type: ChatCompletionEventType.ChatCompletionChunk,
            content: 'chunk',
            tool_calls: [],
          },
          {
            type: ChatCompletionEventType.ChatCompletionTokenCount,
            tokens: {
              prompt: 50,
              completion: 100,
              total: 150,
            },
            model: 'gpt-4o', // Model from createOpenAIChunk helper
          },
        ]);
      });

      it('emits token count event when not provided by the response', async () => {
        const source$ = of(
          createOpenAIChunk({
            delta: {
              content: 'chunk',
            },
          })
        );

        executorMock.invoke.mockImplementation(async () => {
          return {
            actionId: '',
            status: 'ok',
            data: observableIntoEventSourceStream(source$, logger),
          };
        });

        const response$ = openAIAdapter.chatComplete({
          ...defaultArgs,
          stream: true,
          messages: [
            {
              role: MessageRole.User,
              content: 'Hello',
            },
          ],
        });

        const allChunks = await lastValueFrom(response$.pipe(toArray()));

        expect(allChunks).toHaveLength(2);
        expect(allChunks[0]).toEqual({
          type: ChatCompletionEventType.ChatCompletionChunk,
          content: 'chunk',
          tool_calls: [],
        });
        expect(allChunks[1]).toMatchObject({
          type: ChatCompletionEventType.ChatCompletionTokenCount,
          tokens: {
            completion: expect.any(Number),
            prompt: expect.any(Number),
            total: expect.any(Number),
          },
        });
        // Model field is optional - only present if request.model is set
        // Since no modelName is provided, model should be undefined/not present
      });
    });
  });

  describe('non-streaming mode', () => {
    it('sets streaming to false', () => {
      openAIAdapter
        .chatComplete({
          ...defaultArgs,
          stream: false,
          messages: [
            {
              role: MessageRole.User,
              content: 'question',
            },
          ],
        })
        .subscribe(noop);

      expect(getRequest().stream).toBe(false);
      expect(getRequest().body.stream).toBe(false);
    });

    describe('when handling the response', () => {
      it('throws an error if the connector response is in error', async () => {
        executorMock.invoke.mockImplementation(async () => {
          return {
            actionId: 'actionId',
            status: 'error',
            serviceMessage: 'something went wrong',
            data: undefined,
          };
        });

        await expect(
          lastValueFrom(
            openAIAdapter
              .chatComplete({
                ...defaultArgs,
                stream: false,
                messages: [{ role: MessageRole.User, content: 'Hello' }],
              })
              .pipe(toArray())
          )
        ).rejects.toThrowErrorMatchingInlineSnapshot(
          `"Error calling connector: something went wrong"`
        );
      });

      it('emits a chunk event with the response', async () => {
        const source = createOpenAIResponse({ content: 'Hello' });

        executorMock.invoke.mockImplementation(async () => {
          return {
            actionId: '',
            status: 'ok',
            data: source,
          };
        });

        const response$ = openAIAdapter.chatComplete({
          ...defaultArgs,
          stream: false,
          messages: [
            {
              role: MessageRole.User,
              content: 'Hello',
            },
          ],
        });

        const allChunks = await lastValueFrom(
          response$.pipe(filter(isChatCompletionChunkEvent), toArray())
        );

        expect(allChunks).toEqual([
          {
            content: 'Hello',
            tool_calls: [],
            type: ChatCompletionEventType.ChatCompletionChunk,
          },
        ]);
      });

      it('emits chunk events with tool calls', async () => {
        const source = createOpenAIResponse({
          content: 'Hello',
          tool_calls: [
            {
              id: '0',
              function: {
                name: 'my_function',
                arguments: '{}',
              },
              type: 'function',
            },
          ],
        });

        executorMock.invoke.mockImplementation(async () => {
          return {
            actionId: '',
            status: 'ok',
            data: source,
          };
        });

        const response$ = openAIAdapter.chatComplete({
          ...defaultArgs,
          stream: false,
          messages: [
            {
              role: MessageRole.User,
              content: 'Hello',
            },
          ],
        });

        const allChunks = await lastValueFrom(
          response$.pipe(filter(isChatCompletionChunkEvent), toArray())
        );

        expect(allChunks).toEqual([
          {
            content: 'Hello',
            tool_calls: [
              {
                function: {
                  name: 'my_function',
                  arguments: '{}',
                },
                index: 0,
                toolCallId: '0',
              },
            ],
            type: ChatCompletionEventType.ChatCompletionChunk,
          },
        ]);
      });

      it('emits token count events', async () => {
        const source = createOpenAIResponse({
          content: 'response',
          usage: {
            prompt_tokens: 50,
            completion_tokens: 100,
            total_tokens: 150,
          },
        });

        executorMock.invoke.mockImplementation(async () => {
          return {
            actionId: '',
            status: 'ok',
            data: source,
          };
        });

        const response$ = openAIAdapter.chatComplete({
          ...defaultArgs,
          stream: false,
          messages: [
            {
              role: MessageRole.User,
              content: 'Hello',
            },
          ],
        });

        const allChunks = await lastValueFrom(response$.pipe(toArray()));

        expect(allChunks).toEqual([
          {
            type: ChatCompletionEventType.ChatCompletionChunk,
            content: 'response',
            tool_calls: [],
          },
          {
            type: ChatCompletionEventType.ChatCompletionTokenCount,
            tokens: {
              prompt: 50,
              completion: 100,
              total: 150,
            },
            model: 'gpt-4o',
          },
        ]);
      });

      it('emits token count event when not provided by the response', async () => {
        const source = createOpenAIResponse({
          content: 'response',
        });

        executorMock.invoke.mockImplementation(async () => {
          return {
            actionId: '',
            status: 'ok',
            data: source,
          };
        });

        const response$ = openAIAdapter.chatComplete({
          ...defaultArgs,
          stream: false,
          messages: [
            {
              role: MessageRole.User,
              content: 'Hello',
            },
          ],
        });

        const allChunks = await lastValueFrom(response$.pipe(toArray()));

        expect(allChunks).toHaveLength(2);
        expect(allChunks[0]).toEqual({
          type: ChatCompletionEventType.ChatCompletionChunk,
          content: 'response',
          tool_calls: [],
        });
        expect(allChunks[1]).toMatchObject({
          type: ChatCompletionEventType.ChatCompletionTokenCount,
          tokens: {
            completion: expect.any(Number),
            prompt: expect.any(Number),
            total: expect.any(Number),
          },
        });
      });
    });
  });

  describe('forced tool choice', () => {
    const tools = { set_title: { description: 'set the title' } };

    const mockConnectorModel = (defaultModel: string) => {
      executorMock.getConnector.mockReturnValue({
        ...connector,
        config: { defaultModel },
      });
    };

    it('sends `auto` instead of a named function for a Claude model that rejects forced tool choice', () => {
      mockConnectorModel('claude-sonnet-5-5');

      openAIAdapter
        .chatComplete({
          executor: executorMock,
          logger,
          messages: [{ role: MessageRole.User, content: 'question' }],
          tools,
          toolChoice: { function: 'set_title' },
        })
        .subscribe(noop);

      expect(getRequest().body.tool_choice).toBe('auto');
    });

    it('keeps the named function for a Claude model that accepts forced tool choice', () => {
      mockConnectorModel('claude-sonnet-4-6');

      openAIAdapter
        .chatComplete({
          executor: executorMock,
          logger,
          messages: [{ role: MessageRole.User, content: 'question' }],
          tools,
          toolChoice: { function: 'set_title' },
        })
        .subscribe(noop);

      expect(getRequest().body.tool_choice).toEqual({
        type: 'function',
        function: { name: 'set_title' },
      });
    });

    it('keeps the named function for a non-Claude model', () => {
      mockConnectorModel('gpt-5');

      openAIAdapter
        .chatComplete({
          executor: executorMock,
          logger,
          messages: [{ role: MessageRole.User, content: 'question' }],
          tools,
          toolChoice: { function: 'set_title' },
        })
        .subscribe(noop);

      expect(getRequest().body.tool_choice).toEqual({
        type: 'function',
        function: { name: 'set_title' },
      });
    });
  });
});
