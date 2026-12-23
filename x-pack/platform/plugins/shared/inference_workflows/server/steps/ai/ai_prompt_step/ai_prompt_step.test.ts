/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { AIMessage } from '@langchain/core/messages';
import { OutputParserException } from '@langchain/core/output_parsers';
import { INVALID_SPAN_CONTEXT, TraceFlags, trace } from '@opentelemetry/api';
import { ExecutionError } from '@kbn/workflows/server';
import type { CoreSetup, KibanaRequest } from '@kbn/core/server';
import type { InferenceServerStart } from '@kbn/inference-plugin/server';
import { InferenceConnectorType, type InferenceConnector } from '@kbn/inference-common';

jest.mock('../utils/resolve_connector_id', () => ({
  resolveConnectorId: jest.fn(),
}));

jest.mock('../../../../common/steps/ai', () => ({
  AiPromptStepCommonDefinition: {
    id: 'ai.prompt',
    inputSchema: {},
    outputSchema: {},
  },
  // The real helper, so the handler tests cover how blank connector fields are treated.
  normalizeOptionalConnectorParam: jest.requireActual('../../../../common/steps/ai/ai_prompt_step')
    .normalizeOptionalConnectorParam,
  AGGREGATE_BY_REQUIRES_PLUGIN_ID_MESSAGE: jest.requireActual(
    '../../../../common/steps/ai/ai_prompt_step'
  ).AGGREGATE_BY_REQUIRES_PLUGIN_ID_MESSAGE,
}));

jest.mock('@kbn/workflows-extensions/server', () => ({
  createServerStepDefinition: jest.fn((definition) => definition),
}));

import { AGGREGATE_BY_REQUIRES_PLUGIN_ID_MESSAGE } from '../../../../common/steps/ai';
import { aiPromptStepDefinition } from './step';
import type { StepHandlerContext } from '@kbn/workflows-extensions/server';

type ContextManager = StepHandlerContext<any>['contextManager'];
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import type { InferenceWorkflowsStartDeps } from '../../../types';
import { resolveConnectorId } from '../utils/resolve_connector_id';

const mockResolveConnectorId = resolveConnectorId as jest.MockedFunction<typeof resolveConnectorId>;
const mockCreateServerStepDefinition = createServerStepDefinition as jest.MockedFunction<
  typeof createServerStepDefinition
>;

describe('aiPromptStepDefinition', () => {
  let mockCoreSetup: jest.Mocked<CoreSetup<InferenceWorkflowsStartDeps>>;
  let mockInference: jest.Mocked<InferenceServerStart>;
  let mockSearchInferenceEndpoints: {
    features: { get: jest.Mock };
    endpoints: { getForFeature: jest.Mock };
  };
  let mockContextManager: jest.Mocked<ContextManager>;
  let mockContext: StepHandlerContext<any>;
  let mockChatModel: any;
  let mockRunnable: any;
  let mockAbortController: AbortController;

  beforeEach(() => {
    jest.clearAllMocks();

    mockAbortController = new AbortController();

    mockRunnable = {
      invoke: jest.fn(),
    };

    mockChatModel = {
      invoke: jest.fn(),
      withStructuredOutput: jest.fn().mockReturnValue(mockRunnable),
    };

    mockInference = {
      getChatModel: jest.fn().mockResolvedValue(mockChatModel),
    } as any;

    mockSearchInferenceEndpoints = {
      features: { get: jest.fn() },
      endpoints: { getForFeature: jest.fn() },
    };

    mockContextManager = {
      getFakeRequest: jest.fn().mockReturnValue({} as KibanaRequest),
      getContext: jest.fn(),
      getScopedEsClient: jest.fn(),
      renderInputTemplate: jest.fn(),
      callKibanaApi: jest.fn(),
    };

    mockContext = {
      config: {
        'connector-id': 'test-connector-id',
      },
      input: {
        prompt: 'Test prompt',
        temperature: 0.7,
      },
      rawInput: {
        prompt: 'Test prompt',
        temperature: 0.7,
      },
      contextManager: mockContextManager,
      logger: {
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
      },
      abortSignal: mockAbortController.signal,
      stepId: 'test-step-id',
      stepType: 'ai.prompt',
    };

    mockCoreSetup = {
      getStartServices: jest
        .fn()
        .mockResolvedValue([
          {},
          { inference: mockInference, searchInferenceEndpoints: mockSearchInferenceEndpoints },
        ]),
    } as any;

    mockResolveConnectorId.mockResolvedValue('resolved-connector-id');
    mockCreateServerStepDefinition.mockImplementation((def) => def);
  });

  describe('step definition creation', () => {
    it('should create a step definition with correct structure', () => {
      const stepDefinition = aiPromptStepDefinition(mockCoreSetup);

      expect(mockCreateServerStepDefinition).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'ai.prompt',
          inputSchema: {},
          outputSchema: {},
          handler: expect.any(Function),
        })
      );

      expect(stepDefinition).toBeDefined();
      expect(typeof stepDefinition.handler).toBe('function');
    });
  });

  describe('handler execution', () => {
    let stepDefinition: any;
    let handler: Function;

    beforeEach(() => {
      stepDefinition = aiPromptStepDefinition(mockCoreSetup);
      handler = stepDefinition.handler;
    });

    describe('with basic input (no output schema)', () => {
      it('should successfully execute AI prompt and return response', async () => {
        const mockResponse = {
          content: 'AI generated response',
          response_metadata: { model: 'gpt-3.5-turbo', usage: { tokens: 100 } },
        };

        mockChatModel.invoke.mockResolvedValue(mockResponse);
        mockContext.input.systemPrompt = 'You are a helpful assistant.';
        const result = await handler(mockContext);

        expect(mockCoreSetup.getStartServices).toHaveBeenCalledTimes(1);
        expect(mockResolveConnectorId).toHaveBeenCalledWith(
          'test-connector-id',
          mockInference,
          expect.any(Object),
          { featureId: 'ai_prompt', searchInferenceEndpoints: mockSearchInferenceEndpoints }
        );
        expect(mockInference.getChatModel).toHaveBeenCalledWith({
          connectorId: 'resolved-connector-id',
          request: expect.any(Object),
          chatModelOptions: {
            temperature: 0.7,
            maxRetries: 0,
          },
        });
        expect(mockChatModel.invoke).toHaveBeenCalledWith(
          [
            { role: 'system', content: 'You are a helpful assistant.' },
            { role: 'user', content: 'Test prompt' },
          ],
          { signal: mockAbortController.signal }
        );

        expect(result).toEqual({
          output: {
            content: 'AI generated response',
            metadata: { model: 'gpt-3.5-turbo', usage: { tokens: 100 } },
          },
        });
      });

      it('should handle missing temperature in input', async () => {
        const contextWithoutTemperature = {
          ...mockContext,
          input: {
            prompt: 'Test prompt',
            connectorId: 'test-connector-id',
          },
        };

        const mockResponse = {
          content: 'AI response',
          response_metadata: {},
        };

        mockChatModel.invoke.mockResolvedValue(mockResponse);

        await handler(contextWithoutTemperature);

        expect(mockInference.getChatModel).toHaveBeenCalledWith({
          connectorId: 'resolved-connector-id',
          request: expect.any(Object),
          chatModelOptions: {
            temperature: undefined,
            maxRetries: 0,
          },
        });
      });

      it('should handle missing connectorId in input', async () => {
        const contextWithoutConnectorId = {
          ...mockContext,
          config: {
            ...mockContext.config,
            'connector-id': undefined,
          },
          input: {
            prompt: 'Test prompt',
            temperature: 0.5,
          },
        };

        const mockResponse = {
          content: 'AI response',
          response_metadata: {},
        };

        mockChatModel.invoke.mockResolvedValue(mockResponse);

        await handler(contextWithoutConnectorId);

        expect(mockResolveConnectorId).toHaveBeenCalledWith(
          undefined,
          mockInference,
          expect.any(Object),
          { featureId: 'ai_prompt', searchInferenceEndpoints: mockSearchInferenceEndpoints }
        );
      });
    });

    describe('with structured output schema', () => {
      it('should use structured output when outputSchema is provided', async () => {
        const contextWithSchema = {
          ...mockContext,
          input: {
            ...mockContext.input,
            schema: {
              type: 'object',
              properties: {
                summary: { type: 'string' },
                sentiment: { type: 'string' },
              },
            },
          },
        };

        mockRunnable.invoke.mockResolvedValue({
          parsed: {
            summary: 'This is a summary',
            sentiment: 'positive',
          },
          raw: {
            response_metadata: { tokens_used: 150 },
          },
        });

        const result = await handler(contextWithSchema);

        expect(mockChatModel.withStructuredOutput).toHaveBeenCalledWith(
          {
            type: 'object',
            properties: {
              summary: { type: 'string' },
              sentiment: { type: 'string' },
            },
          },
          {
            name: 'extract_structured_response',
            includeRaw: true,
            method: 'jsonMode',
          }
        );

        expect(mockRunnable.invoke).toHaveBeenCalledWith(
          [{ role: 'user', content: 'Test prompt' }],
          { signal: mockAbortController.signal }
        );

        expect(result).toEqual({
          output: {
            content: {
              summary: 'This is a summary',
              sentiment: 'positive',
            },
            metadata: { tokens_used: 150 },
          },
        });

        expect(mockChatModel.invoke).not.toHaveBeenCalled();
      });

      it('should report the token usage and connector under metadata.usage', async () => {
        const contextWithSchema = {
          ...mockContext,
          input: { ...mockContext.input, schema: { type: 'object', properties: {} } },
        };
        mockRunnable.invoke.mockResolvedValue({
          parsed: {},
          raw: {
            response_metadata: { model: 'm' },
            usage_metadata: {
              input_tokens: 120,
              output_tokens: 30,
              input_token_details: { cache_read: 100 },
            },
          },
        });

        const result = await handler(contextWithSchema);

        expect(result.output.metadata).toEqual({
          model: 'm',
          usage: {
            inputTokens: 120,
            outputTokens: 30,
            cachedTokens: 100,
            connectorId: 'resolved-connector-id',
          },
        });
      });

      it('should report the token usage of a plain response too', async () => {
        mockChatModel.invoke.mockResolvedValue({
          content: 'AI generated response',
          response_metadata: {},
          usage_metadata: { input_tokens: 10, output_tokens: 5 },
        });

        const result = await handler(mockContext);

        expect(result.output.metadata).toEqual({
          usage: { inputTokens: 10, outputTokens: 5, connectorId: 'resolved-connector-id' },
        });
      });

      it('should handle array output schema by wrapping in response object', async () => {
        const contextWithArraySchema = {
          ...mockContext,
          input: {
            ...mockContext.input,
            schema: {
              type: 'array',
              items: { type: 'string' },
            },
          },
        };

        const mockStructuredResponse = {
          response: ['item1', 'item2', 'item3'],
        };

        mockRunnable.invoke.mockResolvedValue({
          parsed: mockStructuredResponse,
          raw: {
            response_metadata: { tokens_used: 150 },
          },
        });

        const result = await handler(contextWithArraySchema);

        expect(mockChatModel.withStructuredOutput).toHaveBeenCalledWith(
          {
            type: 'object',
            properties: {
              response: {
                type: 'array',
                items: { type: 'string' },
              },
            },
            required: ['response'],
          },
          {
            name: 'extract_structured_response',
            includeRaw: true,
            method: 'jsonMode',
          }
        );

        expect(result).toEqual({
          output: expect.objectContaining({
            content: ['item1', 'item2', 'item3'],
          }),
        });
      });

      it('sends an object schema with root additionalProperties as is', async () => {
        const schema = {
          type: 'object',
          properties: { verdict: { type: 'string' } },
          required: ['verdict'],
          additionalProperties: false,
        };
        mockRunnable.invoke.mockResolvedValue({ parsed: { verdict: 'benign' }, raw: {} });

        const result = await handler({ ...mockContext, input: { ...mockContext.input, schema } });

        expect(mockChatModel.withStructuredOutput).toHaveBeenCalledWith(schema, expect.any(Object));
        expect(result.output.content).toEqual({ verdict: 'benign' });
      });

      it.each([
        [
          'a root keyword the adapter drops',
          {
            type: 'object',
            properties: { a: { type: 'string' }, b: { type: 'string' } },
            anyOf: [{ required: ['a'] }, { required: ['b'] }],
          },
        ],
        ['no top-level type', { properties: { a: { type: 'string' } } }],
        ['a type list', { type: ['object', 'null'], properties: { a: { type: 'string' } } }],
        ['no properties', { type: 'object' }],
        [
          'additionalProperties without properties',
          { type: 'object', additionalProperties: { type: 'string' } },
        ],
      ])('wraps an object schema with %s, so none of it is dropped', async (_, schema) => {
        mockRunnable.invoke.mockResolvedValue({ parsed: { response: { a: 'x' } }, raw: {} });

        const result = await handler({ ...mockContext, input: { ...mockContext.input, schema } });

        expect(mockChatModel.withStructuredOutput).toHaveBeenCalledWith(
          { type: 'object', properties: { response: schema }, required: ['response'] },
          expect.any(Object)
        );
        expect(result.output.content).toEqual({ a: 'x' });
      });

      it.each([false, 0, '', null])(
        'returns falsy wrapped response %p without re-asking',
        async (response) => {
          const schema = { type: ['boolean', 'number', 'string', 'null'] };
          mockRunnable.invoke.mockResolvedValueOnce({ parsed: { response }, raw: {} });

          const result = await handler({ ...mockContext, input: { ...mockContext.input, schema } });

          expect(result.output.content).toBe(response);
          expect(mockRunnable.invoke).toHaveBeenCalledTimes(1);
        }
      );

      describe('when the model returns output that does not match the schema', () => {
        const contextWithSchema = () => ({
          ...mockContext,
          input: {
            ...mockContext.input,
            schema: { type: 'object', properties: { verdict: { type: 'string' } } },
          },
        });

        const good = { parsed: { verdict: 'tp' }, raw: new AIMessage({ content: '' }) };
        const goodWithUsage = {
          parsed: { verdict: 'tp' },
          raw: new AIMessage({
            content: '',
            usage_metadata: { input_tokens: 20, output_tokens: 7, total_tokens: 27 },
          }),
        };
        const lastTwoMessages = (call: number) => mockRunnable.invoke.mock.calls[call][0].slice(-2);

        it('re-asks once after a text-only reply, sending the reply back', async () => {
          mockRunnable.invoke
            .mockResolvedValueOnce({ parsed: null, raw: new AIMessage({ content: 'plain text' }) })
            .mockResolvedValueOnce(good);

          const result = await handler(contextWithSchema());

          expect(result.output.content).toEqual({ verdict: 'tp' });
          expect(mockRunnable.invoke).toHaveBeenCalledTimes(2);
          const [assistant, user] = lastTwoMessages(1);
          expect(assistant).toEqual({ role: 'assistant', content: 'plain text' });
          expect(user.content).toContain(
            'it called no tool; it replied with 10 characters of text'
          );
          expect(user.content).toContain('Call extract_structured_response exactly once');
          const firstMessages = mockRunnable.invoke.mock.calls[0][0];
          expect(mockRunnable.invoke.mock.calls[1][0].slice(0, firstMessages.length)).toEqual(
            firstMessages
          );
        });

        it('re-asks once after an OutputParserException, quoting the raw tool arguments', async () => {
          mockRunnable.invoke
            .mockRejectedValueOnce(
              new OutputParserException(
                'Failed to parse. Error: Failed parsing arguments',
                JSON.stringify([
                  {
                    toolCallId: 't1',
                    function: { name: 'extract_structured_response', arguments: '{"a":1}}' },
                  },
                ])
              )
            )
            .mockResolvedValueOnce(good);

          const result = await handler(contextWithSchema());

          expect(result.output.content).toEqual({ verdict: 'tp' });
          expect(lastTwoMessages(1)[0].content).toBe('{"a":1}}');
        });

        it('re-asks with an empty reply when the parser failed on an empty tool-call list', async () => {
          mockRunnable.invoke
            .mockRejectedValueOnce(new OutputParserException('Failed to parse', '[]'))
            .mockResolvedValueOnce(good);

          await handler(contextWithSchema());

          expect(lastTwoMessages(1)[0].content).toBe('(empty reply)');
        });

        it('names the tools a structured reply called instead', async () => {
          mockRunnable.invoke.mockResolvedValue({
            parsed: null,
            raw: new AIMessage({
              content: '',
              tool_calls: [{ name: 'other_tool', args: {}, id: 'c1' }],
            }),
          });

          const { error } = await handler(contextWithSchema());

          expect(error?.message).toContain(
            'it called other_tool instead of extract_structured_response'
          );
        });

        it('keeps the model output out of the error and the re-ask reason', async () => {
          const text = '{"secret":"alert data"}';
          mockRunnable.invoke.mockRejectedValue(
            new OutputParserException(`Failed to parse. Text: "${text}". Error: bad`, text)
          );

          const { error } = await handler(contextWithSchema());

          expect(error).toBeInstanceOf(ExecutionError);
          expect(error?.message).toContain(
            `Failed to parse. Text: "<${text.length} characters of model output>". Error: bad`
          );
          expect(error?.message).not.toContain('alert data');
          const [assistant, user] = lastTwoMessages(1);
          expect(assistant.content).toBe(text);
          expect(user.content).not.toContain('alert data');
        });

        it('fails with an InvalidModelResponse naming both attempts when the re-ask fails too', async () => {
          mockRunnable.invoke
            .mockResolvedValueOnce({ parsed: null, raw: new AIMessage({ content: 'first' }) })
            .mockRejectedValueOnce(new OutputParserException('second failure'));

          const { error } = await handler(contextWithSchema());

          expect(error).toBeInstanceOf(ExecutionError);
          expect((error as ExecutionError).type).toBe('InvalidModelResponse');
          expect(error?.message).toMatch(
            /after 2 attempts\.\nAttempt 1: .*replied with 5 characters of text\nAttempt 2: second failure/
          );
          expect(mockRunnable.invoke).toHaveBeenCalledTimes(2);
        });

        it('returns the failed attempts token usage with the error, for the engine to record', async () => {
          mockRunnable.invoke
            .mockResolvedValueOnce({
              parsed: null,
              raw: new AIMessage({
                content: 'x',
                usage_metadata: { input_tokens: 10, output_tokens: 5, total_tokens: 15 },
              }),
            })
            .mockRejectedValueOnce(new OutputParserException('second failure'));

          const { output, error } = await handler(contextWithSchema());

          expect(error).toBeInstanceOf(ExecutionError);
          expect(output).toEqual({
            content: null,
            metadata: {
              usage: { inputTokens: 10, outputTokens: 5, connectorId: 'resolved-connector-id' },
              structuredAttemptsWithoutUsage: 1,
            },
          });
        });

        it('returns the usage so far when the re-ask fails with another error', async () => {
          mockRunnable.invoke
            .mockResolvedValueOnce({
              parsed: null,
              raw: new AIMessage({
                content: 'x',
                usage_metadata: { input_tokens: 10, output_tokens: 5, total_tokens: 15 },
              }),
            })
            .mockRejectedValueOnce(new Error('connector unavailable'));

          const { output, error } = await handler(contextWithSchema());

          expect(error?.message).toBe('connector unavailable');
          expect(output.metadata.usage).toMatchObject({ inputTokens: 10, outputTokens: 5 });
        });

        it('adds the failed attempt token usage to the step usage', async () => {
          mockRunnable.invoke
            .mockResolvedValueOnce({
              parsed: null,
              raw: new AIMessage({
                content: 'x',
                usage_metadata: {
                  input_tokens: 10,
                  output_tokens: 5,
                  total_tokens: 15,
                  input_token_details: { cache_read: 4 },
                },
              }),
            })
            .mockResolvedValueOnce({
              parsed: { verdict: 'tp' },
              raw: new AIMessage({
                content: '',
                usage_metadata: {
                  input_tokens: 20,
                  output_tokens: 7,
                  total_tokens: 27,
                  input_token_details: { cache_read: 6 },
                },
              }),
            });

          const result = await handler(contextWithSchema());

          expect(result.output.metadata.usage).toMatchObject({
            inputTokens: 30,
            outputTokens: 12,
            cachedTokens: 10,
          });
          expect(result.output.metadata).not.toHaveProperty('structuredAttemptsWithoutUsage');
        });

        it('counts a failed attempt whose usage is unknown', async () => {
          mockRunnable.invoke
            .mockRejectedValueOnce(new OutputParserException('Failed to parse'))
            .mockResolvedValueOnce(goodWithUsage);

          const result = await handler(contextWithSchema());

          expect(result.output.metadata.structuredAttemptsWithoutUsage).toBe(1);
          expect(result.output.metadata.usage).toMatchObject({ inputTokens: 20, outputTokens: 7 });
        });

        it('keeps the first attempt usage when the re-ask reply has none', async () => {
          mockRunnable.invoke
            .mockResolvedValueOnce({
              parsed: null,
              raw: new AIMessage({
                content: 'x',
                usage_metadata: { input_tokens: 10, output_tokens: 5, total_tokens: 15 },
              }),
            })
            .mockResolvedValueOnce(good);

          const result = await handler(contextWithSchema());

          expect(result.output.metadata.usage).toMatchObject({ inputTokens: 10, outputTokens: 5 });
          expect(result.output.metadata.structuredAttemptsWithoutUsage).toBe(1);
        });

        it('does not count a first-try reply without usage', async () => {
          mockRunnable.invoke.mockResolvedValueOnce(good);

          const result = await handler(contextWithSchema());

          expect(result.output.metadata).not.toHaveProperty('structuredAttemptsWithoutUsage');
        });

        it('does not re-ask on errors that are not parser failures', async () => {
          mockRunnable.invoke.mockRejectedValueOnce(new Error('connector unavailable'));

          await expect(handler(contextWithSchema())).rejects.toThrow('connector unavailable');
          expect(mockRunnable.invoke).toHaveBeenCalledTimes(1);
        });

        it('re-asks with an empty reply when the model replied with whitespace only', async () => {
          mockRunnable.invoke
            .mockResolvedValueOnce({ parsed: null, raw: new AIMessage({ content: '   \n\t ' }) })
            .mockResolvedValueOnce(good);

          const result = await handler(contextWithSchema());

          expect(result.output.content).toEqual({ verdict: 'tp' });
          expect(lastTwoMessages(1)[0]).toEqual({ role: 'assistant', content: '(empty reply)' });
        });

        it('does not re-ask once aborted', async () => {
          mockAbortController.abort();
          mockRunnable.invoke.mockRejectedValue(new OutputParserException('bad'));

          await expect(handler(contextWithSchema())).rejects.toThrow('bad');
          expect(mockRunnable.invoke).toHaveBeenCalledTimes(1);
        });
      });
    });

    describe('telemetry attribution', () => {
      const validSpanContext = {
        traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
        spanId: '00f067aa0ba902b7',
        traceFlags: TraceFlags.SAMPLED,
      };
      const getChatModelOptions = () =>
        mockInference.getChatModel.mock.calls[0][0].chatModelOptions;

      beforeEach(() => {
        mockChatModel.invoke.mockResolvedValue({ content: 'ok' });
        mockContextManager.getContext.mockReturnValue({
          execution: { id: 'exec-1', isTestRun: false, startedAt: new Date(), url: '' },
          workflow: { id: 'wf-1', name: 'wf', enabled: true, spaceId: 'my-space' },
          kibanaUrl: '',
          consts: {},
          variables: {},
          steps: {},
        });
      });

      afterEach(() => {
        jest.restoreAllMocks();
      });

      it('sends no telemetry metadata without a plugin-id, so existing steps make the same call', async () => {
        await handler(mockContext);

        expect(getChatModelOptions()).not.toHaveProperty('telemetryMetadata');
        expect(mockContextManager.getContext).not.toHaveBeenCalled();
      });

      it('attributes the call to plugin-id and aggregate-by, which become feature_id / parent_feature_id in token usage', async () => {
        jest.spyOn(trace, 'getActiveSpan').mockReturnValue(trace.wrapSpanContext(validSpanContext));
        mockContext.config = {
          ...mockContext.config,
          'plugin-id': 'alertzero_alert_triage',
          'aggregate-by': 'alertzero_parent',
          'product-solution': 'security',
          'product-feature': 'alert_triage',
        };

        await handler(mockContext);

        expect(getChatModelOptions().telemetryMetadata).toEqual({
          pluginId: 'alertzero_alert_triage',
          aggregateBy: 'alertzero_parent',
          productSolution: 'security',
          productFeature: 'alert_triage',
          interactionId: 'exec-1',
          spaceId: 'my-space',
          traceId: validSpanContext.traceId,
        });
      });

      it('leaves out the all-zero trace id of the no-op span used when tracing is off', async () => {
        jest
          .spyOn(trace, 'getActiveSpan')
          .mockReturnValue(trace.wrapSpanContext(INVALID_SPAN_CONTEXT));
        mockContext.config = { ...mockContext.config, 'plugin-id': 'my_feature' };

        await handler(mockContext);

        expect(getChatModelOptions().telemetryMetadata).not.toHaveProperty('traceId');
      });

      it('sends the request context without optional fields that are blank or absent', async () => {
        jest.spyOn(trace, 'getActiveSpan').mockReturnValue(undefined);
        mockContext.config = {
          ...mockContext.config,
          'plugin-id': 'my_feature',
          'aggregate-by': '',
        };

        await handler(mockContext);

        expect(getChatModelOptions().telemetryMetadata).toEqual({
          pluginId: 'my_feature',
          interactionId: 'exec-1',
          spaceId: 'my-space',
        });
      });

      it('treats a blank plugin-id as unset, so a templated value that renders empty sends nothing', async () => {
        mockContext.config = { ...mockContext.config, 'plugin-id': '  ' };

        await handler(mockContext);

        expect(getChatModelOptions()).not.toHaveProperty('telemetryMetadata');
      });

      it('rejects aggregate-by without plugin-id before calling the model, since the engine skips schema refinements', async () => {
        mockContext.config = { ...mockContext.config, 'aggregate-by': 'alertzero_parent' };

        await expect(handler(mockContext)).rejects.toThrow(AGGREGATE_BY_REQUIRES_PLUGIN_ID_MESSAGE);
        expect(mockInference.getChatModel).not.toHaveBeenCalled();
      });
    });

    describe('max-step-size', () => {
      beforeEach(() => {
        mockChatModel.invoke.mockResolvedValue({ content: 'ok' });
      });

      it('passes max-step-size as the response length limit, so large replies are not cut at the 1 MB default', async () => {
        mockContext.config = { ...mockContext.config, 'max-step-size': '10mb' };

        await handler(mockContext);

        expect(mockInference.getChatModel.mock.calls[0][0].chatModelOptions.maxContentLength).toBe(
          10 * 1024 * 1024
        );
      });

      it.each([undefined, '', 'not-a-size'])(
        'keeps the default limit when max-step-size is %j',
        async (value) => {
          mockContext.config = { ...mockContext.config, 'max-step-size': value };

          await handler(mockContext);

          expect(mockInference.getChatModel.mock.calls[0][0].chatModelOptions).not.toHaveProperty(
            'maxContentLength'
          );
        }
      );
    });

    describe('error handling', () => {
      it('should propagate errors from resolveConnectorId', async () => {
        const error = new Error('Connector resolution failed');
        mockResolveConnectorId.mockRejectedValue(error);

        await expect(handler(mockContext)).rejects.toThrow('Connector resolution failed');
      });

      it('should propagate errors from getChatModel', async () => {
        const error = new Error('Chat model initialization failed');
        mockInference.getChatModel.mockRejectedValue(error);

        await expect(handler(mockContext)).rejects.toThrow('Chat model initialization failed');
      });

      it('should propagate errors from chat model invoke', async () => {
        const error = new Error('AI model invocation failed');
        mockChatModel.invoke.mockRejectedValue(error);

        await expect(handler(mockContext)).rejects.toThrow('AI model invocation failed');
      });

      it('should propagate errors from structured output invoke', async () => {
        const contextWithSchema = {
          ...mockContext,
          input: {
            ...mockContext.input,
            schema: { type: 'object', properties: {} },
          },
        };

        const error = new Error('Structured output invocation failed');
        mockRunnable.invoke.mockRejectedValue(error);

        await expect(handler(contextWithSchema)).rejects.toThrow(
          'Structured output invocation failed'
        );
      });

      it('should handle abortion via abortSignal', async () => {
        mockAbortController.abort();

        const error = new Error('Aborted');
        error.name = 'AbortError';
        mockChatModel.invoke.mockRejectedValue(error);

        await expect(handler(mockContext)).rejects.toThrow('Aborted');
      });
    });

    describe('reasoning-level validation', () => {
      const createConnector = (parts: Partial<InferenceConnector>): InferenceConnector => ({
        type: InferenceConnectorType.Inference,
        name: 'Claude Haiku',
        connectorId: '.anthropic-claude-haiku-chat_completion',
        config: {},
        capabilities: {},
        isInferenceEndpoint: true,
        isPreconfigured: true,
        isEis: true,
        ...parts,
      });

      const withReasoningLevel = (reasoningLevel: string) => ({
        ...mockContext,
        config: { ...mockContext.config, 'reasoning-level': reasoningLevel },
      });

      beforeEach(() => {
        mockChatModel.invoke.mockResolvedValue({ content: 'response', response_metadata: {} });
      });

      it('does not inspect the connector when no reasoning level is set', async () => {
        mockChatModel.getConnector = jest.fn();

        await handler(mockContext);

        expect(mockChatModel.getConnector).not.toHaveBeenCalled();
        expect(mockChatModel.invoke).toHaveBeenCalled();
      });

      it('invokes the model when the EIS endpoint supports the level', async () => {
        mockChatModel.getConnector = jest.fn().mockReturnValue(
          createConnector({
            metadata: { capabilities: { reasoning: { supported_effort_levels: ['high', 'low'] } } },
          })
        );

        await handler(withReasoningLevel('high'));

        expect(mockChatModel.invoke).toHaveBeenCalled();
      });

      it('invokes the model for non-EIS connectors', async () => {
        mockChatModel.getConnector = jest
          .fn()
          .mockReturnValue(createConnector({ type: InferenceConnectorType.OpenAI, isEis: false }));

        await handler(withReasoningLevel('xhigh'));

        expect(mockChatModel.invoke).toHaveBeenCalled();
      });

      it('rejects a level the EIS endpoint does not support, before invoking the model', async () => {
        mockChatModel.getConnector = jest.fn().mockReturnValue(
          createConnector({
            metadata: { capabilities: { reasoning: { supported_effort_levels: ['high', 'low'] } } },
          })
        );

        await expect(handler(withReasoningLevel('xhigh'))).rejects.toThrow(
          'Reasoning level "xhigh" is not supported by model "Claude Haiku" (.anthropic-claude-haiku-chat_completion). Supported levels: high, low.'
        );
        expect(mockChatModel.invoke).not.toHaveBeenCalled();
      });

      it('invokes the model when the EIS endpoint advertises no reasoning control', async () => {
        mockChatModel.getConnector = jest.fn().mockReturnValue(
          createConnector({
            metadata: { capabilities: { context_window: { max_input_tokens: 1000 } } },
          })
        );

        await handler(withReasoningLevel('low'));

        expect(mockChatModel.invoke).toHaveBeenCalled();
      });
    });

    describe('service integration', () => {
      it('should pass correct parameters to all services', async () => {
        const mockResponse = {
          content: 'Test response',
          response_metadata: {},
        };

        mockChatModel.invoke.mockResolvedValue(mockResponse);

        await handler(mockContext);

        expect(mockCoreSetup.getStartServices).toHaveBeenCalledTimes(1);
        expect(mockContextManager.getFakeRequest).toHaveBeenCalledTimes(2);
        expect(mockResolveConnectorId).toHaveBeenCalledWith(
          'test-connector-id',
          mockInference,
          expect.any(Object),
          { featureId: 'ai_prompt', searchInferenceEndpoints: mockSearchInferenceEndpoints }
        );
        expect(mockInference.getChatModel).toHaveBeenCalledWith({
          connectorId: 'resolved-connector-id',
          request: expect.any(Object),
          chatModelOptions: {
            temperature: 0.7,
            maxRetries: 0,
          },
        });
        expect(mockChatModel.invoke).toHaveBeenCalledWith(
          [{ role: 'user', content: 'Test prompt' }],
          { signal: mockAbortController.signal }
        );
      });

      it('should use the same fake request for connector resolution and chat model', async () => {
        const mockFakeRequest = { headers: {}, auth: {} } as KibanaRequest;
        mockContextManager.getFakeRequest.mockReturnValue(mockFakeRequest);

        const mockResponse = {
          content: 'Test response',
          response_metadata: {},
        };

        mockChatModel.invoke.mockResolvedValue(mockResponse);

        await handler(mockContext);

        expect(mockResolveConnectorId).toHaveBeenCalledWith(
          'test-connector-id',
          mockInference,
          mockFakeRequest,
          { featureId: 'ai_prompt', searchInferenceEndpoints: mockSearchInferenceEndpoints }
        );

        expect(mockInference.getChatModel).toHaveBeenCalledWith({
          connectorId: 'resolved-connector-id',
          request: mockFakeRequest,
          chatModelOptions: {
            temperature: 0.7,
            maxRetries: 0,
          },
        });
      });
    });

    describe('prompt templates', () => {
      it('sends the pinned template and skips the messages path when the connector requires one', async () => {
        const chatComplete = jest.fn().mockResolvedValue({
          content: '{"verdicts":[]}',
          tokens: { prompt: 3, completion: 4, total: 7 },
        });
        (mockInference as any).getClient = jest.fn().mockReturnValue({
          getConnectorById: jest.fn().mockResolvedValue({
            metadata: { capabilities: { templates: { policy: 'required' } } },
          }),
          chatComplete,
        });
        mockContext.input = {
          prompt: 'classify these alerts',
          schema: { type: 'object' },
          template_id: '.alert-triage',
          template_version: 1,
          template_variables: { alerts_text: 'classify these alerts' },
        };

        const result = await handler(mockContext);

        expect(chatComplete).toHaveBeenCalledWith(
          expect.objectContaining({
            connectorId: 'resolved-connector-id',
            template: {
              id: '.alert-triage',
              version: 1,
              variables: { alerts_text: 'classify these alerts' },
            },
          })
        );
        expect(mockInference.getChatModel).not.toHaveBeenCalled();
        expect(result.output.content).toEqual({ verdicts: [] });
      });

      describe('when the template reply does not fit the schema', () => {
        const runTemplate = async (
          content: string,
          schema: Record<string, unknown> = {
            type: 'object',
            properties: { verdict: { type: 'string' }, checks: { type: 'array' } },
            required: ['verdict', 'checks'],
          }
        ) => {
          (mockInference as any).getClient = jest.fn().mockReturnValue({
            getConnectorById: jest.fn().mockResolvedValue({
              metadata: { capabilities: { templates: { policy: 'required' } } },
            }),
            chatComplete: jest.fn().mockResolvedValue({
              content,
              tokens: { prompt: 3, completion: 4, total: 7 },
            }),
          });
          mockContext.input = {
            prompt: 'judge the attack',
            schema,
            template_id: '.attack-discovery-fp-tp',
            template_version: 1,
            template_variables: {},
          };
          return handler(mockContext);
        };

        it('fails with InvalidModelResponse naming the schema error, not the reply', async () => {
          const { output, error } = await runTemplate('{"verdict":"false_positive"}');

          expect(error).toBeInstanceOf(ExecutionError);
          expect((error as ExecutionError).type).toBe('InvalidModelResponse');
          expect(error?.message).toContain('checks');
          expect(error?.message).not.toContain('false_positive');
          expect(output).toEqual({
            content: null,
            metadata: {
              usage: { inputTokens: 3, outputTokens: 4, connectorId: 'resolved-connector-id' },
            },
          });
        });

        it('does not echo an unexpected reply key', async () => {
          const { error } = await runTemplate('{"verdict":"x","alice@example.com":1}', {
            type: 'object',
            properties: { verdict: { type: 'string' } },
            additionalProperties: false,
          });

          expect((error as ExecutionError).type).toBe('InvalidModelResponse');
          expect(error?.message).toBe(
            'The template reply does not match the schema. #/additionalProperties: additionalProperties'
          );
        });

        it('does not echo a dynamic map key', async () => {
          const { error } = await runTemplate('{"host-secret-01":"nope"}', {
            type: 'object',
            additionalProperties: { type: 'integer' },
          });

          expect(error?.message).toBe(
            'The template reply does not match the schema. #/additionalProperties: additionalProperties; #/additionalProperties/type: type'
          );
        });

        it('names a missing property inside a referenced definition', async () => {
          const { error } = await runTemplate('{"checks":[{"id_hint":"bob"}]}', {
            type: 'object',
            properties: { checks: { type: 'array', items: { $ref: '#/$defs/check' } } },
            $defs: { check: { type: 'object', required: ['id'] } },
          });

          expect(error?.message).toContain(
            '#/properties/checks/items/$ref: Instance does not have required property "id".'
          );
          expect(error?.message).not.toContain('bob');
          expect(error?.message).not.toContain('id_hint');
        });

        it('fails with InvalidModelResponse when the reply is not JSON', async () => {
          const { error } = await runTemplate('not json');

          expect((error as ExecutionError).type).toBe('InvalidModelResponse');
          expect(error?.message).toBe('The template reply is not JSON (8 characters).');
        });

        it('fails with InvalidModelResponse when the reply content is undefined', async () => {
          const { error } = await runTemplate(undefined as unknown as string);

          expect((error as ExecutionError).type).toBe('InvalidModelResponse');
          expect(error?.message).toBe('The template reply is not JSON (0 characters).');
        });
      });

      it('forwards connector telemetry on the template path', async () => {
        const chatComplete = jest.fn().mockResolvedValue({
          content: '{"verdicts":[]}',
          tokens: { prompt: 3, completion: 4, total: 7 },
        });
        (mockInference as any).getClient = jest.fn().mockReturnValue({
          getConnectorById: jest.fn().mockResolvedValue({
            metadata: { capabilities: { templates: { policy: 'required' } } },
          }),
          chatComplete,
        });
        mockContextManager.getContext.mockReturnValue({
          execution: { id: 'exec-1', isTestRun: false, startedAt: new Date(), url: '' },
          workflow: { id: 'wf-1', name: 'wf', enabled: true, spaceId: 'my-space' },
          kibanaUrl: '',
          consts: {},
          variables: {},
          steps: {},
        });
        mockContext.config = {
          'connector-id': 'test-connector-id',
          'plugin-id': 'security_alert_analysis',
          'aggregate-by': 'alertzero_parent',
        };
        mockContext.input = {
          prompt: 'classify these alerts',
          template_id: '.alert-triage',
          template_version: 1,
          template_variables: { alerts_text: 'alert blocks' },
        };

        await handler(mockContext);

        expect(chatComplete).toHaveBeenCalledWith(
          expect.objectContaining({
            metadata: {
              connectorTelemetry: expect.objectContaining({
                pluginId: 'security_alert_analysis',
                aggregateBy: 'alertzero_parent',
                interactionId: 'exec-1',
                spaceId: 'my-space',
              }),
            },
          })
        );
        expect(mockInference.getChatModel).not.toHaveBeenCalled();
      });

      it('keeps the messages path when the connector does not require a template', async () => {
        (mockInference as any).getClient = jest.fn().mockReturnValue({
          getConnectorById: jest.fn().mockResolvedValue({ metadata: {} }),
        });
        mockChatModel.invoke.mockResolvedValue({ content: 'ok', response_metadata: {} });

        await handler(mockContext);

        expect(mockInference.getChatModel).toHaveBeenCalled();
      });

      it('uses the first configured feature ahead of the next id in the list', async () => {
        mockSearchInferenceEndpoints.features.get.mockReturnValue({ taskType: 'chat_completion' });
        mockSearchInferenceEndpoints.endpoints.getForFeature.mockImplementation(
          async (featureId: string) => {
            if (featureId === 'alertzero_template_models') {
              return {
                endpoints: [{ connectorId: 'template-connector' }],
                soEntryFound: true,
              };
            }
            return { endpoints: [{ connectorId: 'tier-connector' }], soEntryFound: false };
          }
        );
        mockChatModel.invoke.mockResolvedValue({ content: 'ok', response_metadata: {} });
        const contextWithFeature = {
          ...mockContext,
          config: {
            'connector-id-by-feature': ['alertzero_template_models', 'alertzero_efficient'],
          },
        };

        await handler(contextWithFeature);

        expect(mockInference.getChatModel).toHaveBeenCalledWith(
          expect.objectContaining({ connectorId: 'template-connector' })
        );
        expect(mockSearchInferenceEndpoints.endpoints.getForFeature).toHaveBeenCalledWith(
          'alertzero_template_models',
          expect.anything(),
          { onlyReturnConfigured: true }
        );
        expect(mockSearchInferenceEndpoints.endpoints.getForFeature).not.toHaveBeenCalledWith(
          'alertzero_efficient',
          expect.anything(),
          expect.anything()
        );
      });
    });

    describe('connector-id-by-feature routing', () => {
      it('resolves the connector via the feature endpoint when connector-id-by-feature is set', async () => {
        const contextWithFeature = {
          ...mockContext,
          config: { 'connector-id-by-feature': 'context_engine_prompt' },
          input: { prompt: 'Test prompt', temperature: 0.5 },
        };

        mockSearchInferenceEndpoints.features.get.mockReturnValue({ taskType: 'chat_completion' });
        mockSearchInferenceEndpoints.endpoints.getForFeature.mockResolvedValue({
          endpoints: [{ connectorId: 'gemini-flash-connector' }],
        });
        mockChatModel.invoke.mockResolvedValue({ content: 'ok', response_metadata: {} });

        await handler(contextWithFeature);

        expect(mockSearchInferenceEndpoints.endpoints.getForFeature).toHaveBeenCalledWith(
          'context_engine_prompt',
          expect.any(Object),
          { onlyReturnConfigured: true }
        );
        expect(mockResolveConnectorId).not.toHaveBeenCalled();
        expect(mockInference.getChatModel).toHaveBeenCalledWith(
          expect.objectContaining({ connectorId: 'gemini-flash-connector' })
        );
      });

      it('runs on the recommended endpoint configured for the feature, not on the global default connector', async () => {
        const contextWithFeature = {
          ...mockContext,
          config: { 'connector-id-by-feature': 'context_engine_prompt' },
        };
        mockSearchInferenceEndpoints.features.get.mockReturnValue({ taskType: 'chat_completion' });
        // No saved-object override: the configured endpoint is the feature's recommended one.
        mockSearchInferenceEndpoints.endpoints.getForFeature.mockResolvedValue({
          endpoints: [{ connectorId: 'recommended-connector' }],
          warnings: [],
          soEntryFound: false,
        });
        // The inference plugin's standard feature resolution would put the global default first.
        const globalDefault = { connectorId: 'global-default-connector' } as InferenceConnector;
        mockInference.resolveFeatureConnector = jest.fn().mockResolvedValue(globalDefault);
        mockInference.getDefaultConnector = jest.fn().mockResolvedValue(globalDefault);
        mockChatModel.invoke.mockResolvedValue({ content: 'ok', response_metadata: {} });

        await handler(contextWithFeature);

        expect(mockInference.getChatModel).toHaveBeenCalledWith(
          expect.objectContaining({ connectorId: 'recommended-connector' })
        );
        expect(mockInference.getChatModel).not.toHaveBeenCalledWith(
          expect.objectContaining({ connectorId: 'global-default-connector' })
        );
        expect(mockInference.resolveFeatureConnector).not.toHaveBeenCalled();
        expect(mockInference.getDefaultConnector).not.toHaveBeenCalled();
        expect(mockResolveConnectorId).not.toHaveBeenCalled();
      });

      it('throws when both connector-id and connector-id-by-feature are specified', async () => {
        const contextWithBoth = {
          ...mockContext,
          config: {
            'connector-id': 'explicit-connector',
            'connector-id-by-feature': 'context_engine_prompt',
          },
        };
        mockSearchInferenceEndpoints.features.get.mockReturnValue({ taskType: 'chat_completion' });
        mockSearchInferenceEndpoints.endpoints.getForFeature.mockResolvedValue({
          endpoints: [{ connectorId: 'feature-connector' }],
        });

        await expect(handler(contextWithBoth)).rejects.toThrow(
          'Cannot specify both connector-id and connector-id-by-feature'
        );
        expect(mockResolveConnectorId).not.toHaveBeenCalled();
      });

      it.each(['', '   '])(
        'uses the feature when connector-id is blank (%j), as a templated value that is unset on this path renders',
        async (blank) => {
          const contextWithBlankConnector = {
            ...mockContext,
            config: { 'connector-id': blank, 'connector-id-by-feature': 'context_engine_prompt' },
          };
          mockSearchInferenceEndpoints.features.get.mockReturnValue({
            taskType: 'chat_completion',
          });
          mockSearchInferenceEndpoints.endpoints.getForFeature.mockResolvedValue({
            endpoints: [{ connectorId: 'gemini-flash-connector' }],
          });
          mockChatModel.invoke.mockResolvedValue({ content: 'ok', response_metadata: {} });

          await handler(contextWithBlankConnector);

          expect(mockResolveConnectorId).not.toHaveBeenCalled();
          expect(mockInference.getChatModel).toHaveBeenCalledWith(
            expect.objectContaining({ connectorId: 'gemini-flash-connector' })
          );
        }
      );

      it.each(['', '   '])(
        'uses connector-id when connector-id-by-feature is blank (%j)',
        async (blank) => {
          const contextWithBlankFeature = {
            ...mockContext,
            config: { 'connector-id': 'explicit-connector', 'connector-id-by-feature': blank },
          };
          mockChatModel.invoke.mockResolvedValue({ content: 'ok', response_metadata: {} });

          await handler(contextWithBlankFeature);

          expect(mockSearchInferenceEndpoints.endpoints.getForFeature).not.toHaveBeenCalled();
          expect(mockResolveConnectorId).toHaveBeenCalledWith(
            'explicit-connector',
            expect.anything(),
            expect.anything(),
            expect.anything()
          );
        }
      );

      it('falls through to the default connector when the feature resolves no endpoints', async () => {
        const contextWithFeature = {
          ...mockContext,
          config: { 'connector-id-by-feature': 'context_engine_prompt' },
        };

        mockSearchInferenceEndpoints.features.get.mockReturnValue({ taskType: 'chat_completion' });
        mockSearchInferenceEndpoints.endpoints.getForFeature.mockResolvedValue({ endpoints: [] });
        mockChatModel.invoke.mockResolvedValue({ content: 'ok', response_metadata: {} });

        await handler(contextWithFeature);

        expect(mockResolveConnectorId).toHaveBeenCalled();
        expect(mockInference.getChatModel).toHaveBeenCalledWith(
          expect.objectContaining({ connectorId: 'resolved-connector-id' })
        );
      });

      it('throws when the feature is registered with a non-chat-completion task type', async () => {
        const contextWithFeature = {
          ...mockContext,
          config: { 'connector-id-by-feature': 'context_engine_embed' },
        };

        mockSearchInferenceEndpoints.features.get.mockReturnValue({ taskType: 'text_embedding' });

        await expect(handler(contextWithFeature)).rejects.toThrow('not a chat completion feature');
        expect(mockSearchInferenceEndpoints.endpoints.getForFeature).not.toHaveBeenCalled();
      });

      it('skips an unregistered feature id and keeps the explicit connector', async () => {
        const contextWithFeature = {
          ...mockContext,
          config: {
            'connector-id': 'standalone-connector',
            'connector-id-by-feature': ['alertzero_template_models'],
          },
        };

        mockSearchInferenceEndpoints.features.get.mockReturnValue(undefined);
        mockChatModel.invoke.mockResolvedValue({ content: 'ok', response_metadata: {} });

        await handler(contextWithFeature);

        expect(mockSearchInferenceEndpoints.endpoints.getForFeature).not.toHaveBeenCalled();
        expect(mockResolveConnectorId).toHaveBeenCalledWith(
          'standalone-connector',
          expect.anything(),
          expect.anything(),
          expect.anything()
        );
        expect(mockInference.getChatModel).toHaveBeenCalledWith(
          expect.objectContaining({ connectorId: 'resolved-connector-id' })
        );
      });
    });

    describe('input validation and processing', () => {
      it('should handle various temperature values', async () => {
        const temperatures = [0, 0.1, 0.5, 0.9, 1.0];
        const mockResponse = { content: 'response', response_metadata: {} };
        mockChatModel.invoke.mockResolvedValue(mockResponse);

        for (const temperature of temperatures) {
          const contextWithTemperature = {
            ...mockContext,
            input: {
              ...mockContext.input,
              temperature,
            },
          };

          await handler(contextWithTemperature);

          expect(mockInference.getChatModel).toHaveBeenCalledWith(
            expect.objectContaining({
              chatModelOptions: expect.objectContaining({
                temperature,
                maxRetries: 0,
              }),
            })
          );
        }
      });

      it('should handle different prompt types', async () => {
        const prompts = [
          'Simple text prompt',
          'Multi\nline\nprompt',
          'Prompt with special characters: @#$%^&*()',
          '',
          'Very long prompt that exceeds normal length expectations and continues for a while to test edge cases',
        ];

        const mockResponse = { content: 'response', response_metadata: {} };
        mockChatModel.invoke.mockResolvedValue(mockResponse);

        for (const prompt of prompts) {
          const contextWithPrompt = {
            ...mockContext,
            input: {
              ...mockContext.input,
              prompt,
            },
          };

          await handler(contextWithPrompt);

          expect(mockChatModel.invoke).toHaveBeenCalledWith([{ role: 'user', content: prompt }], {
            signal: mockAbortController.signal,
          });
        }
      });
    });
  });
});
