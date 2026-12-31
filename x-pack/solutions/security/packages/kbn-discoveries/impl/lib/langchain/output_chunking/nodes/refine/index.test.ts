/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AttackDiscovery } from '@kbn/elastic-assistant-common';
import type { ActionsClientLlm } from '@kbn/langchain/server';
import type { ZodType } from '@kbn/zod/v4';
import { loggerMock } from '@kbn/logging-mocks';
import { FakeLLM } from '@langchain/core/utils/testing';
import { ModelRefusalError } from '@kbn/langchain/server';
import { trace } from '@opentelemetry/api';

import {
  getParsedAttackDiscoveriesMock,
  getRawAttackDiscoveriesMock,
} from '../../../../../__mocks__/raw_attack_discoveries';
import {
  mockAnonymizedAlerts,
  mockAnonymizedAlertsReplacements,
} from '../../../../../__mocks__/mock_anonymized_alerts';
import {
  ATTACK_DISCOVERY_CONTINUE,
  ATTACK_DISCOVERY_DEFAULT,
  ATTACK_DISCOVERY_REFINE,
} from '../../../../../__mocks__/mock_prompts';
import { getAttackDiscoveriesGenerationSchema } from '../../../../../attack_discovery/graphs/default_attack_discovery_graph/schemas';
import type { AttackDiscoveryGraphState } from '../../../../types';
import { getChainWithFormatInstructions } from '../helpers/get_chain_with_format_instructions';
import {
  getRefineNode,
  REFINE_REFUSAL_FALLBACK_ATTRIBUTE,
  REFINE_RETRIES_EXHAUSTED_FALLBACK_ATTRIBUTE,
} from '.';

const attackDiscoveryTimestamp = '2024-10-11T17:55:59.702Z';
const prompts = {
  detailsMarkdown: '',
  entitySummaryMarkdown: '',
  mitreAttackTactics: '',
  summaryMarkdown: '',
  title: '',
  insights: '',
};
export const mockUnrefinedAttackDiscoveries: AttackDiscovery[] = [
  {
    title: 'unrefinedTitle1',
    alertIds: ['unrefinedAlertId1', 'unrefinedAlertId2', 'unrefinedAlertId3'],
    timestamp: '2024-10-10T22:59:52.749Z',
    detailsMarkdown: 'unrefinedDetailsMarkdown1',
    summaryMarkdown: 'unrefinedSummaryMarkdown1 - entity A',
    mitreAttackTactics: ['Input Capture'],
    entitySummaryMarkdown: 'entitySummaryMarkdown1',
  },
  {
    title: 'unrefinedTitle2',
    alertIds: ['unrefinedAlertId3', 'unrefinedAlertId4', 'unrefinedAlertId5'],
    timestamp: '2024-10-10T22:59:52.749Z',
    detailsMarkdown: 'unrefinedDetailsMarkdown2',
    summaryMarkdown: 'unrefinedSummaryMarkdown2 - also entity A',
    mitreAttackTactics: ['Credential Access'],
    entitySummaryMarkdown: 'entitySummaryMarkdown2',
  },
];

jest.mock('../helpers/get_chain_with_format_instructions', () => {
  const mockInvoke = jest.fn().mockResolvedValue('');

  return {
    getChainWithFormatInstructions: jest.fn().mockReturnValue({
      chain: {
        invoke: mockInvoke,
      },
      formatInstructions: ['mock format instructions'],
      llmType: 'openai',
      mockInvoke, // <-- added for testing
    }),
  };
});

const mockLogger = loggerMock.create();
let mockLlm: ActionsClientLlm;

const initialGraphState: AttackDiscoveryGraphState = {
  insights: null,
  prompt: ATTACK_DISCOVERY_DEFAULT,
  anonymizedDocuments: [...mockAnonymizedAlerts],
  combinedGenerations: 'gen1',
  combinedRefinements: '',
  continuePrompt: ATTACK_DISCOVERY_CONTINUE,
  errors: [],
  generationAttempts: 1,
  generations: ['gen1'],
  hallucinationFailures: 0,
  maxGenerationAttempts: 10,
  maxHallucinationFailures: 5,
  maxRepeatedGenerations: 3,
  refinements: [],
  refinePrompt: ATTACK_DISCOVERY_REFINE,
  replacements: {
    ...mockAnonymizedAlertsReplacements,
  },
  unrefinedResults: [...mockUnrefinedAttackDiscoveries],
};

describe('getRefineNode', () => {
  let mockResponseIsHallucinated: jest.Mock;
  let generationSchema: ZodType<{ insights: AttackDiscovery[] }>;

  beforeEach(() => {
    jest.clearAllMocks();

    jest.useFakeTimers();
    jest.setSystemTime(new Date(attackDiscoveryTimestamp));

    mockLlm = new FakeLLM({
      response: '',
    }) as unknown as ActionsClientLlm;
    mockResponseIsHallucinated = jest.fn().mockReturnValue(false);
    generationSchema = getAttackDiscoveriesGenerationSchema(prompts);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('returns a function', () => {
    const refineNode = getRefineNode({
      llm: mockLlm,
      logger: mockLogger,
      responseIsHallucinated: mockResponseIsHallucinated,
      generationSchema,
    });

    expect(typeof refineNode).toBe('function');
  });

  it('invokes the chain with the unrefinedResults from state and format instructions', async () => {
    const mockInvoke = getChainWithFormatInstructions({ llm: mockLlm, generationSchema }).chain
      .invoke as jest.Mock;

    const refineNode = getRefineNode({
      llm: mockLlm,
      logger: mockLogger,
      responseIsHallucinated: mockResponseIsHallucinated,
      generationSchema,
    });

    await refineNode(initialGraphState);

    expect(mockInvoke).toHaveBeenCalledWith({
      format_instructions: ['mock format instructions'],
      query: `${initialGraphState.prompt}

${ATTACK_DISCOVERY_REFINE}

\"\"\"
\`\`\`json
{
  "insights": ${JSON.stringify(initialGraphState.unrefinedResults, null, 2)}
}
\`\`\`
\"\"\"

`,
    });
  });

  it('removes the surrounding json from the response', async () => {
    const response =
      'You asked for some JSON, here it is:\n```json\n{"key": "value"}\n```\nI hope that works for you.';

    const mockLlmWithResponse = new FakeLLM({ response }) as unknown as ActionsClientLlm;
    const mockInvoke = getChainWithFormatInstructions({
      llm: mockLlmWithResponse,
      generationSchema,
    }).chain.invoke as jest.Mock;

    mockInvoke.mockResolvedValue(response);

    const refineNode = getRefineNode({
      llm: mockLlm,
      logger: mockLogger,
      responseIsHallucinated: mockResponseIsHallucinated,
      generationSchema,
    });

    const state = await refineNode(initialGraphState);

    expect(state).toEqual({
      ...initialGraphState,
      combinedRefinements: '{"key": "value"}',
      errors: [
        'refine node is unable to parse (fake) response from attempt 1; (this may be an incomplete response from the model): [\n  {\n    "expected": "array",\n    "code": "invalid_type",\n    "path": [\n      "insights"\n    ],\n    "message": "Invalid input: expected array, received undefined"\n  }\n]',
      ],
      generationAttempts: 2,
      refinements: ['{"key": "value"}'],
    });
  });

  it('logs the raw response at debug when the response cannot be parsed', async () => {
    const rawResponse = '<html>502 Bad Gateway returned by an intermediary proxy</html>';
    const localLogger = loggerMock.create();

    const mockLlmWithResponse = new FakeLLM({
      response: rawResponse,
    }) as unknown as ActionsClientLlm;
    const mockInvoke = getChainWithFormatInstructions({
      llm: mockLlmWithResponse,
      generationSchema,
    }).chain.invoke as jest.Mock;

    mockInvoke.mockResolvedValue(rawResponse);

    const refineNode = getRefineNode({
      llm: mockLlmWithResponse,
      logger: localLogger,
      responseIsHallucinated: mockResponseIsHallucinated,
      generationSchema,
    });

    await refineNode(initialGraphState);

    const debugMessages = (localLogger.debug as jest.Mock).mock.calls.map(([arg]) =>
      typeof arg === 'function' ? (arg as () => string)() : String(arg)
    );

    expect(debugMessages.some((message) => message.includes(rawResponse))).toBe(true);
  });

  it('handles hallucinations', async () => {
    const hallucinatedResponse =
      'tactics like **Credential Access**, **Command and Control**, and **Persistence**.",\n      "entitySummaryMarkdown": "Malware detected on host **{{ host.name hostNameValue }}**';

    const mockLlmWithHallucination = new FakeLLM({
      response: hallucinatedResponse,
    }) as unknown as ActionsClientLlm;
    const mockInvoke = getChainWithFormatInstructions({
      llm: mockLlmWithHallucination,
      generationSchema,
    }).chain.invoke as jest.Mock;

    mockInvoke.mockResolvedValue(hallucinatedResponse);

    const refineNode = getRefineNode({
      llm: mockLlmWithHallucination,
      logger: mockLogger,
      responseIsHallucinated: mockResponseIsHallucinated.mockReturnValueOnce(true),
      generationSchema,
    });

    const withPreviousGenerations = {
      ...initialGraphState,
      combinedRefinements: '{"key": "value"}',
      refinements: ['{"key": "value"}'],
    };

    const state = await refineNode(withPreviousGenerations);

    expect(state).toEqual({
      ...withPreviousGenerations,
      combinedRefinements: '', // <-- reset
      generationAttempts: 2, // <-- incremented
      refinements: [], // <-- reset
      hallucinationFailures: 1, // <-- incremented
    });
  });

  it('discards previous refinements and starts over when the maxRepeatedGenerations limit is reached', async () => {
    const repeatedResponse = '{"key": "value"}';

    const mockLlmWithRepeatedGenerations = new FakeLLM({
      response: repeatedResponse,
    }) as unknown as ActionsClientLlm;
    const mockInvoke = getChainWithFormatInstructions({
      llm: mockLlmWithRepeatedGenerations,
      generationSchema,
    }).chain.invoke as jest.Mock;

    mockInvoke.mockResolvedValue(repeatedResponse);

    const refineNode = getRefineNode({
      llm: mockLlmWithRepeatedGenerations,
      logger: mockLogger,
      responseIsHallucinated: mockResponseIsHallucinated,
      generationSchema,
    });

    const withPreviousGenerations = {
      ...initialGraphState,
      combinedRefinements: '{"key": "value"}{"key": "value"}',
      generationAttempts: 3,
      refinements: ['{"key": "value"}', '{"key": "value"}'],
    };

    const state = await refineNode(withPreviousGenerations);

    expect(state).toEqual({
      ...withPreviousGenerations,
      combinedRefinements: '',
      generationAttempts: 4, // <-- incremented
      refinements: [],
    });
  });

  it('combines the response with the previous refinements', async () => {
    const response = 'refine1';

    const mockLlmWithResponse = new FakeLLM({
      response,
    }) as unknown as ActionsClientLlm;
    const mockInvoke = getChainWithFormatInstructions({
      llm: mockLlmWithResponse,
      generationSchema,
    }).chain.invoke as jest.Mock;

    mockInvoke.mockResolvedValue(response);

    const refineNode = getRefineNode({
      llm: mockLlmWithResponse,
      logger: mockLogger,
      responseIsHallucinated: mockResponseIsHallucinated,
      generationSchema,
    });

    const withPreviousGenerations = {
      ...initialGraphState,
      combinedRefinements: 'refine0',
      generationAttempts: 2,
      refinements: ['refine0'],
    };

    const state = await refineNode(withPreviousGenerations);

    expect(state).toEqual({
      ...withPreviousGenerations,
      combinedRefinements: 'refine0refine1',
      errors: [
        'refine node is unable to parse (fake) response from attempt 2; (this may be an incomplete response from the model): SyntaxError: Unexpected token \'r\', "refine0refine1" is not valid JSON',
      ],
      generationAttempts: 3,
      refinements: ['refine0', 'refine1'],
    });
  });

  it('returns refined results when combined responses pass validation', async () => {
    // split the response into two parts to simulate a valid response
    const splitIndex = 100; // arbitrary index
    const firstResponse = getRawAttackDiscoveriesMock().slice(0, splitIndex);
    const secondResponse = getRawAttackDiscoveriesMock().slice(splitIndex);

    const mockLlmWithResponse = new FakeLLM({
      response: secondResponse,
    }) as unknown as ActionsClientLlm;
    const mockInvoke = getChainWithFormatInstructions({
      llm: mockLlmWithResponse,
      generationSchema,
    }).chain.invoke as jest.Mock;

    mockInvoke.mockResolvedValue(secondResponse);

    const refineNode = getRefineNode({
      llm: mockLlmWithResponse,
      logger: mockLogger,
      responseIsHallucinated: mockResponseIsHallucinated,
      generationSchema,
    });

    const withPreviousGenerations = {
      ...initialGraphState,
      combinedRefinements: firstResponse,
      generationAttempts: 2,
      refinements: [firstResponse],
    };

    const state = await refineNode(withPreviousGenerations);

    expect(state).toEqual({
      ...withPreviousGenerations,
      insights: getParsedAttackDiscoveriesMock(attackDiscoveryTimestamp),
      combinedRefinements: firstResponse.concat(secondResponse),
      generationAttempts: 3,
      refinements: [firstResponse, secondResponse],
    });
  });

  it('uses the unrefined results when the max number of retries has already been reached', async () => {
    const response = 'this will not pass JSON parsing';

    const mockLlmWithResponse = new FakeLLM({
      response,
    }) as unknown as ActionsClientLlm;
    const mockInvoke = getChainWithFormatInstructions({
      llm: mockLlmWithResponse,
      generationSchema,
    }).chain.invoke as jest.Mock;

    mockInvoke.mockResolvedValue(response);

    const refineNode = getRefineNode({
      llm: mockLlmWithResponse,
      logger: mockLogger,
      responseIsHallucinated: mockResponseIsHallucinated,
      generationSchema,
    });

    const withPreviousGenerations = {
      ...initialGraphState,
      combinedRefinements: 'refine1',
      generationAttempts: 9,
      refinements: ['refine1'],
    };

    const state = await refineNode(withPreviousGenerations);

    expect(state).toEqual({
      ...withPreviousGenerations,
      insights: state.unrefinedResults, // <-- the unrefined results are returned
      combinedRefinements: 'refine1this will not pass JSON parsing',
      errors: [
        'refine node is unable to parse (fake) response from attempt 9; (this may be an incomplete response from the model): SyntaxError: Unexpected token \'r\', "refine1thi"... is not valid JSON',
      ],
      generationAttempts: 10,
      refinements: ['refine1', response],
    });
  });

  it('stops on a model refusal, even with unrefined results, instead of retrying', async () => {
    const mockInvoke = getChainWithFormatInstructions({ llm: mockLlm, generationSchema }).chain
      .invoke as jest.Mock;
    mockInvoke.mockRejectedValueOnce(
      new ModelRefusalError({
        connectorId: 'mock-connector',
        partialContentLength: 0,
        refusal:
          'The response was stopped by the provider content filter (finish_reason: content_filter).',
      })
    );

    const refineNode = getRefineNode({
      llm: mockLlm,
      logger: mockLogger,
      responseIsHallucinated: mockResponseIsHallucinated,
      generationSchema,
    });

    await expect(refineNode(initialGraphState)).rejects.toThrow(
      'content filter (finish_reason: content_filter)'
    );
    expect(mockInvoke).toHaveBeenCalledTimes(1);
  });

  describe("with onRefusal: 'useUnrefined'", () => {
    const refusal = new ModelRefusalError({
      connectorId: 'mock-connector',
      partialContentLength: 0,
      refusal:
        'The response was stopped by the provider content filter (finish_reason: content_filter).',
    });

    const getNode = () =>
      getRefineNode({
        llm: mockLlm,
        logger: mockLogger,
        onRefusal: 'useUnrefined',
        responseIsHallucinated: mockResponseIsHallucinated,
        generationSchema,
      });

    const getMockInvoke = () =>
      getChainWithFormatInstructions({ llm: mockLlm, generationSchema }).chain.invoke as jest.Mock;

    let getActiveSpanSpy: jest.SpyInstance | undefined;

    afterEach(() => {
      // restores only this spy: jest.restoreAllMocks() would also reset the jest.fn() module mocks above
      getActiveSpanSpy?.mockRestore();
      getActiveSpanSpy = undefined;
    });

    it('returns the unrefined results on a refusal, without retrying', async () => {
      getMockInvoke().mockRejectedValueOnce(refusal);

      const result = await getNode()(initialGraphState);

      expect(result.insights).toEqual(mockUnrefinedAttackDiscoveries);
      expect(getMockInvoke()).toHaveBeenCalledTimes(1);
    });

    it('records the fallback in the errors and leaves the attempt count and refinements unchanged', async () => {
      getMockInvoke().mockRejectedValueOnce(refusal);

      const result = await getNode()(initialGraphState);

      expect(result.errors).toEqual([
        'refine node received a model refusal on attempt 1 (connector: mock-connector); using the unrefined results from the generate call',
      ]);
      expect(result.generationAttempts).toBe(initialGraphState.generationAttempts);
      expect(result.refinements).toEqual(initialGraphState.refinements);
    });

    it('logs a warning that names the connector, and keeps the refusal text at debug level', async () => {
      getMockInvoke().mockRejectedValueOnce(refusal);

      await getNode()(initialGraphState);

      expect(mockLogger.warn).toHaveBeenCalledWith(expect.stringContaining('mock-connector'));
      expect(mockLogger.warn).not.toHaveBeenCalledWith(expect.stringContaining('content_filter'));
    });

    it('sets the fallback attribute on the active span', async () => {
      const mockSetAttribute = jest.fn();
      getActiveSpanSpy = jest
        .spyOn(trace, 'getActiveSpan')
        .mockReturnValueOnce({ setAttribute: mockSetAttribute } as never);
      getMockInvoke().mockRejectedValueOnce(refusal);

      await getNode()(initialGraphState);

      expect(mockSetAttribute).toHaveBeenCalledWith(REFINE_REFUSAL_FALLBACK_ATTRIBUTE, true);
    });

    it('still throws on a refusal when there are no unrefined results to fall back to', async () => {
      getMockInvoke().mockRejectedValueOnce(refusal);

      await expect(getNode()({ ...initialGraphState, unrefinedResults: null })).rejects.toThrow(
        'content filter (finish_reason: content_filter)'
      );
    });

    it('keeps the usual retry handling for an error that is not a refusal', async () => {
      getMockInvoke().mockRejectedValueOnce(new Error('connection reset'));

      const result = await getNode()(initialGraphState);

      expect(result.insights).toBeNull();
      expect(result.generationAttempts).toBe(initialGraphState.generationAttempts + 1);
      expect(result.errors[0]).toContain('connection reset');
    });

    it('does not treat an abort as a refusal', async () => {
      const abortError = new Error('This operation was aborted');
      abortError.name = 'AbortError';
      getMockInvoke().mockRejectedValueOnce(abortError);

      const result = await getNode()(initialGraphState);

      expect(result.insights).toBeNull();
      expect(result.errors[0]).toContain('This operation was aborted');
      expect(mockLogger.warn).not.toHaveBeenCalled();
    });
  });

  describe("with onRetriesExhausted: 'useUnrefined'", () => {
    const unparsable = 'this will not pass JSON parsing';

    const getNode = () =>
      getRefineNode({
        llm: mockLlm,
        logger: mockLogger,
        onRetriesExhausted: 'useUnrefined',
        responseIsHallucinated: mockResponseIsHallucinated,
        generationSchema,
      });

    const getMockInvoke = () =>
      getChainWithFormatInstructions({ llm: mockLlm, generationSchema }).chain.invoke as jest.Mock;

    it('returns the unrefined results without counting the failed call when parsing fails on the last allowed attempt', async () => {
      getMockInvoke().mockResolvedValueOnce(unparsable);
      const withLastAttempt = { ...initialGraphState, generationAttempts: 9 };

      const state = await getNode()(withLastAttempt);

      expect(state.insights).toEqual(withLastAttempt.unrefinedResults);
      expect(state.generationAttempts).toBe(9); // <-- not incremented, so it stays below the limit
      expect(state.hallucinationFailures).toBe(0);
      expect(state.errors).toEqual([
        expect.stringContaining('unable to parse'), // <-- the failed call is still recorded
        expect.stringContaining('the generation attempt limit (10) was reached'), // <-- and so is the fallback
      ]);
    });

    it('returns the unrefined results without counting the failed call when a hallucination reaches the limit', async () => {
      getMockInvoke().mockResolvedValueOnce(unparsable);
      mockResponseIsHallucinated.mockReturnValueOnce(true);
      const withLastHallucination = { ...initialGraphState, hallucinationFailures: 4 };

      const state = await getNode()(withLastHallucination);

      expect(state.insights).toEqual(withLastHallucination.unrefinedResults);
      expect(state.hallucinationFailures).toBe(4); // <-- not incremented, so it stays below the limit
      expect(state.generationAttempts).toBe(1);
      expect(state.combinedRefinements).toBe('');
      expect(state.errors).toEqual([
        expect.stringContaining('the hallucination limit (5) was reached'),
      ]);
    });

    it('returns the unrefined results without counting the failed call when a hallucination uses the last allowed attempt', async () => {
      getMockInvoke().mockResolvedValueOnce(unparsable);
      mockResponseIsHallucinated.mockReturnValueOnce(true);
      const withLastAttempt = { ...initialGraphState, generationAttempts: 9 };

      const state = await getNode()(withLastAttempt);

      expect(state.insights).toEqual(withLastAttempt.unrefinedResults);
      expect(state.generationAttempts).toBe(9);
      expect(state.hallucinationFailures).toBe(0);
      expect(state.errors).toEqual([
        expect.stringContaining('the generation attempt limit (10) was reached'),
      ]);
    });

    it('returns the unrefined results without counting the failed call when repeated responses use the last allowed attempt', async () => {
      const repeatedResponse = '{"key": "value"}';
      getMockInvoke().mockResolvedValueOnce(repeatedResponse);
      const withRepeatedRefinements = {
        ...initialGraphState,
        combinedRefinements: repeatedResponse.repeat(2),
        generationAttempts: 9,
        refinements: [repeatedResponse, repeatedResponse],
      };

      const state = await getNode()(withRepeatedRefinements);

      expect(state.insights).toEqual(withRepeatedRefinements.unrefinedResults);
      expect(state.generationAttempts).toBe(9);
      expect(state.refinements).toEqual([]); // <-- the repeated refinements were discarded
      expect(state.errors).toEqual([
        expect.stringContaining('the generation attempt limit (10) was reached'),
      ]);
    });

    it('logs a warning that names the limit when it falls back', async () => {
      getMockInvoke().mockResolvedValueOnce(unparsable);

      await getNode()({ ...initialGraphState, generationAttempts: 9 });

      expect(mockLogger.warn).toHaveBeenCalledWith(
        expect.stringContaining(
          'using the unrefined results from the generate call on attempt 9, because the generation attempt limit (10) was reached'
        )
      );
    });

    it('sets the fallback attribute on the active span', async () => {
      const mockSetAttribute = jest.fn();
      const getActiveSpanSpy = jest
        .spyOn(trace, 'getActiveSpan')
        .mockReturnValueOnce({ setAttribute: mockSetAttribute } as never);
      getMockInvoke().mockResolvedValueOnce(unparsable);

      await getNode()({ ...initialGraphState, generationAttempts: 9 });

      expect(mockSetAttribute).toHaveBeenCalledWith(
        REFINE_RETRIES_EXHAUSTED_FALLBACK_ATTRIBUTE,
        true
      );
      getActiveSpanSpy.mockRestore(); // restores only this spy: jest.restoreAllMocks() would also reset the jest.fn() module mocks above
    });

    it('keeps retrying while the limits are not reached', async () => {
      getMockInvoke().mockResolvedValueOnce(unparsable);

      const state = await getNode()(initialGraphState);

      expect(state.insights).toBeNull();
      expect(state.generationAttempts).toBe(2); // <-- incremented
      expect(state.errors).toEqual([expect.stringContaining('unable to parse')]);
      expect(mockLogger.warn).not.toHaveBeenCalled();
    });

    it('does not fall back when the generate call produced no results', async () => {
      getMockInvoke().mockResolvedValueOnce(unparsable);

      const state = await getNode()({
        ...initialGraphState,
        generationAttempts: 9,
        unrefinedResults: [],
      });

      expect(state.insights).toEqual([]); // <-- nothing to return, as before
      expect(state.generationAttempts).toBe(10); // <-- counted, so the caller fails the run
      expect(state.errors).toEqual([expect.stringContaining('unable to parse')]);
    });

    it('returns the refined results as usual when the refine call succeeds on the last allowed attempt', async () => {
      getMockInvoke().mockResolvedValueOnce(getRawAttackDiscoveriesMock());

      const state = await getNode()({ ...initialGraphState, generationAttempts: 9 });

      expect(state.insights).toEqual(getParsedAttackDiscoveriesMock(attackDiscoveryTimestamp));
      expect(state.errors).toEqual([]);
    });
  });
});
