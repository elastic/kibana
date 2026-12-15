/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import { createTraceAccessor } from '../trace_accessor';
import {
  extractEvidence,
  extractSelectedEvidence,
  getRecommendedInstrumentationProfile,
  hasResolvedEvidence,
  hasRootSpan,
  normalizeEvidence,
} from './evidence_service';
import { getInstrumentationProfile } from './resolve_instrumentation';

describe('normalizeEvidence', () => {
  const traceId = '0af7651916cd43dd8448eb211c80319c';
  const EMPTY_ROUND = {
    input: { message: '' },
    response: { message: '' },
    steps: [],
  };

  const createEsClient = () => {
    const searchMock = jest.fn();
    const esClient = {
      search: searchMock,
    } as unknown as ElasticsearchClient;
    return { esClient, searchMock };
  };

  it('returns normalization and probe statuses from one search pass', async () => {
    const mapping = getInstrumentationProfile('elastic-inference');
    const { esClient, searchMock } = createEsClient();
    const traceAccessor = createTraceAccessor({ traceId, esClient });
    searchMock
      .mockResolvedValueOnce({
        hits: {
          hits: [
            {
              _source: {
                attributes: {
                  'gen_ai.input.messages': [
                    { role: 'user', parts: [{ type: 'text', content: 'hello' }] },
                  ],
                },
              },
            },
          ],
        },
      })
      .mockResolvedValueOnce({ hits: { hits: [{ _source: {} }] } })
      .mockResolvedValueOnce({ hits: { hits: [] } });

    await expect(extractEvidence(traceAccessor, mapping)).resolves.toEqual({
      round: {
        input: { message: 'hello' },
        response: { message: '' },
        steps: [],
      },
      evidence: {
        user_query: expect.objectContaining({ status: 'found' }),
        agent_response: expect.objectContaining({ status: 'content_redacted' }),
        tool_calls: expect.objectContaining({ status: 'not_found' }),
      },
    });
    expect(searchMock).toHaveBeenCalledTimes(3);
    expect(searchMock).toHaveBeenCalledWith(
      expect.objectContaining({
        sort: [
          { '@timestamp': { order: 'asc' } },
          { span_id: { order: 'asc', unmapped_type: 'keyword' } },
        ],
      })
    );
    expect(searchMock).toHaveBeenCalledWith(
      expect.objectContaining({
        sort: [
          { '@timestamp': { order: 'desc' } },
          { span_id: { order: 'desc', unmapped_type: 'keyword' } },
        ],
      })
    );
  });

  it('uses hit identity to order equal-timestamp documents without span IDs', async () => {
    const mapping = getInstrumentationProfile('otel-genai-events');
    const { esClient, searchMock } = createEsClient();
    const traceAccessor = createTraceAccessor({ traceId, esClient });
    const timestamp = '2026-07-14T09:24:14.340Z';
    const sort = [1784021054340, null];

    searchMock
      .mockResolvedValueOnce({
        hits: {
          hits: [
            {
              _id: 'message-b',
              _index: 'logs-generic.otel-default',
              sort,
              _source: { '@timestamp': timestamp, body: { structured: { content: 'second' } } },
            },
            {
              _id: 'message-a',
              _index: 'logs-generic.otel-default',
              sort,
              _source: { '@timestamp': timestamp, body: { structured: { content: 'first' } } },
            },
          ],
        },
      })
      .mockResolvedValueOnce({
        hits: {
          hits: [
            {
              _id: 'response-a',
              _index: 'logs-generic.otel-default',
              sort,
              _source: {
                '@timestamp': timestamp,
                body: { structured: { message: { content: 'earlier identity' } } },
              },
            },
            {
              _id: 'response-b',
              _index: 'logs-generic.otel-default',
              sort,
              _source: {
                '@timestamp': timestamp,
                body: { structured: { message: { content: 'later identity' } } },
              },
            },
          ],
        },
      })
      .mockResolvedValueOnce({
        hits: {
          hits: [
            {
              _id: 'tool-b',
              _index: 'traces-generic.otel-default',
              sort,
              _source: {
                '@timestamp': timestamp,
                attributes: {
                  'gen_ai.tool.call.id': 'call-b',
                  'gen_ai.tool.name': 'tool-b',
                },
              },
            },
            {
              _id: 'tool-a',
              _index: 'traces-generic.otel-default',
              sort,
              _source: {
                '@timestamp': timestamp,
                attributes: {
                  'gen_ai.tool.call.id': 'call-a',
                  'gen_ai.tool.name': 'tool-a',
                },
              },
            },
          ],
        },
      });

    await expect(normalizeEvidence(traceAccessor, mapping)).resolves.toEqual({
      input: { message: 'first' },
      response: { message: 'later identity' },
      steps: [
        { tool_call_id: 'call-a', tool_id: 'tool-a' },
        { tool_call_id: 'call-b', tool_id: 'tool-b' },
      ],
    });
  });

  it('expands beyond the initial candidate page before ordering equal-timestamp messages', async () => {
    const mapping = getInstrumentationProfile('otel-genai-events');
    const { esClient, searchMock } = createEsClient();
    const traceAccessor = createTraceAccessor({ traceId, esClient });
    const timestamp = '2026-07-14T09:24:14.340Z';
    const sort = [1784021054340, null];

    const createCandidates = (kind: 'user' | 'response') =>
      Array.from({ length: 25 }, (_, index) => {
        const suffix = String(index).padStart(2, '0');
        return {
          _id: `${kind}-${suffix}`,
          _index: 'logs-generic.otel-default',
          sort,
          _source: {
            '@timestamp': timestamp,
            body: {
              structured:
                kind === 'user'
                  ? { content: `question-${suffix}` }
                  : { message: { content: `answer-${suffix}` } },
            },
          },
        };
      });

    searchMock.mockImplementation(
      ({
        index,
        query,
        size,
      }: {
        index: string;
        query: { bool: { filter: unknown[] } };
        size: number;
      }) => {
        if (index === 'traces-*') {
          return Promise.resolve({ hits: { total: { value: 0, relation: 'eq' }, hits: [] } });
        }

        const eventName = query.bool.filter
          .map((filter) => (filter as { term?: Record<string, string> }).term?.event_name)
          .find(Boolean);
        const candidates = createCandidates(
          eventName === 'gen_ai.user.message' ? 'user' : 'response'
        );
        const hits = size === 20 ? candidates.slice(2, 22).reverse() : candidates.reverse();
        return Promise.resolve({
          hits: { total: { value: candidates.length, relation: 'eq' }, hits },
        });
      }
    );

    await expect(normalizeEvidence(traceAccessor, mapping)).resolves.toEqual({
      input: { message: 'question-00' },
      response: { message: 'answer-24' },
      steps: [],
    });

    const expandedMessageSearches = searchMock.mock.calls.filter(
      ([request]) => request.index === 'logs-*' && request.size === 200
    );
    expect(expandedMessageSearches).toHaveLength(2);
    expect(expandedMessageSearches.map(([request]) => request.track_total_hits)).toEqual([
      false,
      false,
    ]);
    expect(searchMock).toHaveBeenCalledWith(expect.objectContaining({ track_total_hits: 21 }));
  });

  it('keeps resolving evidence when more than 200 message candidates exist', async () => {
    const mapping = getInstrumentationProfile('otel-genai-events');
    const { esClient, searchMock } = createEsClient();
    const traceAccessor = createTraceAccessor({ traceId, esClient });

    searchMock.mockImplementation(
      ({
        index,
        query,
        size,
      }: {
        index: string;
        query: { bool: { filter: unknown[] } };
        size: number;
      }) => {
        if (index === 'traces-*') {
          return Promise.resolve({ hits: { total: { value: 0, relation: 'eq' }, hits: [] } });
        }

        const eventName = query.bool.filter
          .map((filter) => (filter as { term?: Record<string, string> }).term?.event_name)
          .find(Boolean);
        const isUserMessage = eventName === 'gen_ai.user.message';
        const candidates = Array.from({ length: 201 }, (_, candidateIndex) => ({
          _id: `${isUserMessage ? 'user' : 'response'}-${candidateIndex}`,
          _index: 'logs-generic.otel-default',
          sort: [candidateIndex, null],
          _source: {
            '@timestamp': new Date(candidateIndex).toISOString(),
            body: {
              structured: isUserMessage
                ? { content: `question-${candidateIndex}` }
                : { message: { content: `answer-${candidateIndex}` } },
            },
          },
        }));
        const orderedCandidates = isUserMessage ? candidates : candidates.reverse();
        return Promise.resolve({
          hits: {
            total: { value: 21, relation: 'gte' },
            hits: orderedCandidates.slice(0, size),
          },
        });
      }
    );

    await expect(normalizeEvidence(traceAccessor, mapping)).resolves.toEqual({
      input: { message: 'question-0' },
      response: { message: 'answer-200' },
      steps: [],
    });

    expect(
      searchMock.mock.calls.filter(
        ([request]) => request.index === 'logs-*' && request.size === 200
      )
    ).toHaveLength(2);
  });

  it('uses the shared evidence gate and profile recommendation rules', () => {
    expect(hasResolvedEvidence({ ...EMPTY_ROUND, input: { message: 'hello' } })).toBe(true);
    expect(hasResolvedEvidence({ ...EMPTY_ROUND, response: { message: 'world' } })).toBe(true);
    expect(hasResolvedEvidence({ ...EMPTY_ROUND, steps: [{ tool_id: 'search' }] })).toBe(true);
    expect(hasResolvedEvidence(EMPTY_ROUND)).toBe(false);

    expect(
      getRecommendedInstrumentationProfile([
        {
          profile: 'otel-genai-events',
          evidence: {
            user_query: { status: 'found' },
            agent_response: { status: 'not_found' },
            tool_calls: { status: 'found' },
          },
        },
        {
          profile: 'elastic-inference',
          evidence: {
            user_query: { status: 'found' },
            agent_response: { status: 'found' },
            tool_calls: { status: 'not_found' },
          },
        },
      ])
    ).toBe('elastic-inference');
  });

  it('returns the recommended auto-detected round without a normalization re-query', async () => {
    const { esClient, searchMock } = createEsClient();
    const traceAccessor = createTraceAccessor({ traceId, esClient });
    searchMock.mockImplementation(({ index }: { index: string }) =>
      Promise.resolve(
        index === 'traces-*'
          ? {
              hits: {
                hits: [
                  {
                    _source: {
                      attributes: {
                        'gen_ai.input.messages': [
                          { role: 'user', parts: [{ type: 'text', content: 'hello' }] },
                        ],
                        'gen_ai.output.messages': [
                          { role: 'assistant', parts: [{ type: 'text', content: 'world' }] },
                        ],
                      },
                    },
                  },
                ],
              },
            }
          : { hits: { hits: [] } }
      )
    );

    const selection = await extractSelectedEvidence(traceAccessor);

    expect(selection.selected).toEqual(
      expect.objectContaining({
        profile: 'elastic-inference',
        round: expect.objectContaining({
          input: { message: 'hello' },
          response: { message: 'world' },
        }),
      })
    );
    expect(searchMock).toHaveBeenCalledTimes(11);
    const executeToolSearches = searchMock.mock.calls.filter(([request]) =>
      request.query.bool.filter.some(
        (filter: Record<string, unknown>) =>
          (filter.term as Record<string, unknown> | undefined)?.[
            'attributes.gen_ai.operation.name'
          ] === 'execute_tool'
      )
    );
    expect(executeToolSearches).toHaveLength(1);
  });

  it('normalizes elastic-inference docs stored with dotted attribute keys', async () => {
    const mapping = getInstrumentationProfile('elastic-inference');
    const { esClient, searchMock } = createEsClient();
    const traceAccessor = createTraceAccessor({ traceId, esClient });

    // Mirrors the real `_source` shape returned by ES: a nested `attributes`
    // object whose keys are dotted (partially flattened OTLP attributes).
    searchMock
      .mockResolvedValueOnce({
        hits: {
          hits: [
            {
              _source: {
                '@timestamp': '2026-06-26T10:00:00.000Z',
                attributes: {
                  'gen_ai.input.messages': JSON.stringify([
                    {
                      role: 'user',
                      parts: [{ type: 'text', content: 'What is the payment status?' }],
                    },
                  ]),
                },
              },
            },
          ],
        },
      })
      .mockResolvedValueOnce({
        hits: {
          hits: [
            {
              _source: {
                '@timestamp': '2026-06-26T10:00:01.000Z',
                attributes: {
                  'gen_ai.output.messages': JSON.stringify([
                    {
                      role: 'assistant',
                      parts: [{ type: 'text', content: 'Payment service is healthy.' }],
                    },
                  ]),
                },
              },
            },
          ],
        },
      })
      .mockResolvedValueOnce({
        hits: {
          hits: [
            {
              _source: {
                '@timestamp': '2026-06-26T10:00:00.500Z',
                attributes: {
                  'gen_ai.tool.call.id': 'call-1',
                  'gen_ai.tool.name': 'health_check',
                  'gen_ai.tool.call.arguments': '{"service":"payments"}',
                  'gen_ai.tool.call.result': '{"status":"healthy"}',
                },
              },
            },
          ],
        },
      });

    await expect(normalizeEvidence(traceAccessor, mapping)).resolves.toEqual({
      input: { message: 'What is the payment status?' },
      response: { message: 'Payment service is healthy.' },
      steps: [
        {
          tool_call_id: 'call-1',
          tool_id: 'health_check',
          arguments: { service: 'payments' },
          result: { status: 'healthy' },
        },
      ],
    });
  });

  it('does not add exists filter for message content fields', async () => {
    const mapping = getInstrumentationProfile('elastic-inference');
    const { esClient, searchMock } = createEsClient();
    const traceAccessor = createTraceAccessor({ traceId, esClient });

    searchMock.mockResolvedValue({
      hits: {
        hits: [],
      },
    });

    await normalizeEvidence(traceAccessor, mapping);

    const userSearchRequest = searchMock.mock.calls[0][0];
    const filters =
      (userSearchRequest.query as { bool?: { filter?: unknown[] } })?.bool?.filter ?? [];
    expect(filters).not.toEqual(
      expect.arrayContaining([{ exists: { field: mapping.user_query.contentField } }])
    );
    expect(filters).toEqual(
      expect.arrayContaining([{ term: { 'attributes.elastic.inference.span.kind': 'LLM' } }])
    );
    expect(userSearchRequest.size).toBe(20);
  });

  it('skips empty first genai_messages hit and returns later hit with content', async () => {
    const mapping = getInstrumentationProfile('elastic-inference');
    const { esClient, searchMock } = createEsClient();
    const traceAccessor = createTraceAccessor({ traceId, esClient });

    searchMock
      .mockResolvedValueOnce({
        hits: {
          hits: [
            {
              _source: {
                '@timestamp': '2026-06-26T10:00:00.000Z',
              },
            },
            {
              _source: {
                '@timestamp': '2026-06-26T10:00:01.000Z',
                attributes: {
                  'gen_ai.input.messages': JSON.stringify([
                    {
                      role: 'user',
                      parts: [{ type: 'text', content: 'non-redacted user query' }],
                    },
                  ]),
                },
              },
            },
          ],
        },
      })
      .mockResolvedValueOnce({
        hits: {
          hits: [],
        },
      })
      .mockResolvedValueOnce({
        hits: {
          hits: [],
        },
      });

    await expect(normalizeEvidence(traceAccessor, mapping)).resolves.toEqual({
      input: { message: 'non-redacted user query' },
      response: { message: '' },
      steps: [],
    });
  });

  it('joins multiple genai text parts and ignores non-text parts', async () => {
    const mapping = getInstrumentationProfile('elastic-inference');
    const { esClient, searchMock } = createEsClient();
    const traceAccessor = createTraceAccessor({ traceId, esClient });

    searchMock
      .mockResolvedValueOnce({
        hits: {
          hits: [
            {
              _source: {
                '@timestamp': '2026-06-26T10:00:00.000Z',
                attributes: {
                  'gen_ai.input.messages': JSON.stringify([
                    {
                      role: 'user',
                      parts: [
                        { type: 'text', content: 'First question part.' },
                        { type: 'text', content: 'Second question part.' },
                      ],
                    },
                  ]),
                },
              },
            },
          ],
        },
      })
      .mockResolvedValueOnce({
        hits: {
          hits: [
            {
              _source: {
                '@timestamp': '2026-06-26T10:00:01.000Z',
                attributes: {
                  'gen_ai.output.messages': JSON.stringify([
                    {
                      role: 'assistant',
                      parts: [
                        { type: 'text', content: 'Here is the answer.' },
                        {
                          type: 'tool_call',
                          content: '{"name":"lookup","arguments":{}}',
                        },
                        { type: 'text', content: 'And a follow-up.' },
                        { type: 'reasoning', content: 'internal thought' },
                      ],
                    },
                  ]),
                },
              },
            },
          ],
        },
      })
      .mockResolvedValueOnce({
        hits: {
          hits: [],
        },
      });

    await expect(normalizeEvidence(traceAccessor, mapping)).resolves.toEqual({
      input: { message: 'First question part.\n\nSecond question part.' },
      response: { message: 'Here is the answer.\n\nAnd a follow-up.' },
      steps: [],
    });
  });

  it('reads long otel-genai-events user content from _source without exists filter', async () => {
    const mapping = getInstrumentationProfile('otel-genai-events');
    const { esClient, searchMock } = createEsClient();
    const traceAccessor = createTraceAccessor({ traceId, esClient });
    const longUserPrompt = `${'passage '.repeat(800)}Question: What is our work from home policy?`;

    searchMock
      .mockResolvedValueOnce({
        hits: {
          hits: [
            {
              _source: {
                '@timestamp': '2026-07-14T09:24:14.340Z',
                body: { structured: { content: longUserPrompt } },
              },
            },
          ],
        },
      })
      .mockResolvedValueOnce({
        hits: {
          hits: [
            {
              _source: {
                '@timestamp': '2026-07-14T09:24:18.985Z',
                body: {
                  structured: {
                    message: { content: 'Eligible employees may work remotely with approval.' },
                  },
                },
              },
            },
          ],
        },
      })
      .mockResolvedValueOnce({
        hits: {
          hits: [],
        },
      });

    await expect(normalizeEvidence(traceAccessor, mapping)).resolves.toEqual({
      input: { message: longUserPrompt },
      response: { message: 'Eligible employees may work remotely with approval.' },
      steps: [],
    });

    const userSearchRequest = searchMock.mock.calls[0][0];
    const filters =
      (userSearchRequest.query as { bool?: { filter?: unknown[] } })?.bool?.filter ?? [];
    expect(filters).toEqual([
      { term: { trace_id: traceId } },
      { term: { event_name: 'gen_ai.user.message' } },
    ]);
  });

  it('resolves fields regardless of flattened, nested, or dotted-key document shape', async () => {
    const mapping = getInstrumentationProfile('otel-genai-events');
    const { esClient, searchMock } = createEsClient();
    const traceAccessor = createTraceAccessor({ traceId, esClient });

    searchMock
      // fully flattened root key
      .mockResolvedValueOnce({
        hits: {
          hits: [
            {
              _source: {
                '@timestamp': '2026-06-26T10:00:00.000Z',
                'body.structured.content': 'flattened question',
              },
            },
          ],
        },
      })
      // fully nested objects
      .mockResolvedValueOnce({
        hits: {
          hits: [
            {
              _source: {
                '@timestamp': '2026-06-26T10:00:01.000Z',
                body: { structured: { message: { content: 'nested answer' } } },
              },
            },
          ],
        },
      })
      // dotted key nested under attributes
      .mockResolvedValueOnce({
        hits: {
          hits: [
            {
              _source: {
                '@timestamp': '2026-06-26T10:00:00.500Z',
                attributes: {
                  'gen_ai.tool.call.id': 'call-1',
                  'gen_ai.tool.name': 'health_check',
                },
              },
            },
          ],
        },
      });

    await expect(normalizeEvidence(traceAccessor, mapping)).resolves.toEqual({
      input: { message: 'flattened question' },
      response: { message: 'nested answer' },
      steps: [{ tool_call_id: 'call-1', tool_id: 'health_check' }],
    });
  });

  it('normalizes otel-genai-attributes chat span messages', async () => {
    const mapping = getInstrumentationProfile('otel-genai-attributes');
    const { esClient, searchMock } = createEsClient();
    const traceAccessor = createTraceAccessor({ traceId, esClient });

    searchMock
      .mockResolvedValueOnce({
        hits: {
          hits: [
            {
              _source: {
                '@timestamp': '2026-06-26T10:00:00.000Z',
                attributes: {
                  'gen_ai.input.messages': JSON.stringify([
                    {
                      role: 'system',
                      parts: [{ type: 'text', content: 'system context' }],
                    },
                    {
                      role: 'user',
                      parts: [{ type: 'text', content: 'How many failed payments today?' }],
                    },
                  ]),
                },
              },
            },
          ],
        },
      })
      .mockResolvedValueOnce({
        hits: {
          hits: [
            {
              _source: {
                '@timestamp': '2026-06-26T10:00:01.000Z',
                attributes: {
                  'gen_ai.output.messages': [
                    {
                      role: 'assistant',
                      parts: [{ type: 'text', content: 'There were 12 failed payments today.' }],
                    },
                  ],
                },
              },
            },
          ],
        },
      })
      .mockResolvedValueOnce({
        hits: {
          hits: [
            {
              _source: {
                '@timestamp': '2026-06-26T10:00:00.500Z',
                attributes: {
                  'gen_ai.tool.call.id': 'call-2',
                  'gen_ai.tool.name': 'payments_summary',
                  'gen_ai.tool.call.arguments': '{"window":"24h"}',
                  'gen_ai.tool.call.result': '{"failed_count":12}',
                },
              },
            },
          ],
        },
      });

    await expect(normalizeEvidence(traceAccessor, mapping)).resolves.toEqual({
      input: { message: 'How many failed payments today?' },
      response: { message: 'There were 12 failed payments today.' },
      steps: [
        {
          tool_call_id: 'call-2',
          tool_id: 'payments_summary',
          arguments: { window: '24h' },
          result: { failed_count: 12 },
        },
      ],
    });
  });

  it('parses anthropic message content arrays and joins text blocks', async () => {
    const mapping = {
      ...getInstrumentationProfile('elastic-inference'),
      agent_response: {
        ...getInstrumentationProfile('elastic-inference').agent_response,
        contentField: 'attributes.body',
        parse: 'anthropic_message' as const,
      },
    };
    const { esClient, searchMock } = createEsClient();
    const traceAccessor = createTraceAccessor({ traceId, esClient });

    searchMock
      .mockResolvedValueOnce({
        hits: { hits: [] },
      })
      .mockResolvedValueOnce({
        hits: {
          hits: [
            {
              _source: {
                '@timestamp': '2026-07-14T12:00:01.000Z',
                attributes: {
                  body: JSON.stringify({
                    role: 'assistant',
                    content: [
                      { type: 'text', text: 'First block' },
                      { type: 'tool_use', id: 'toolu_123', name: 'Shell' },
                      { type: 'text', text: 'Second block' },
                    ],
                  }),
                },
              },
            },
          ],
        },
      })
      .mockResolvedValueOnce({
        hits: { hits: [] },
      });

    await expect(normalizeEvidence(traceAccessor, mapping)).resolves.toEqual({
      input: { message: '' },
      response: { message: 'First block\n\nSecond block' },
      steps: [],
    });
  });

  it('parses anthropic message content-as-string', async () => {
    const mapping = {
      ...getInstrumentationProfile('elastic-inference'),
      agent_response: {
        ...getInstrumentationProfile('elastic-inference').agent_response,
        contentField: 'attributes.body',
        parse: 'anthropic_message' as const,
      },
    };
    const { esClient, searchMock } = createEsClient();
    const traceAccessor = createTraceAccessor({ traceId, esClient });

    searchMock
      .mockResolvedValueOnce({
        hits: { hits: [] },
      })
      .mockResolvedValueOnce({
        hits: {
          hits: [
            {
              _source: {
                '@timestamp': '2026-07-14T12:00:01.000Z',
                attributes: {
                  body: JSON.stringify({
                    role: 'assistant',
                    content: 'Plain response',
                  }),
                },
              },
            },
          ],
        },
      })
      .mockResolvedValueOnce({
        hits: { hits: [] },
      });

    await expect(normalizeEvidence(traceAccessor, mapping)).resolves.toEqual({
      input: { message: '' },
      response: { message: 'Plain response' },
      steps: [],
    });
  });

  it('returns empty response for anthropic tool_use-only and invalid JSON documents', async () => {
    const mapping = {
      ...getInstrumentationProfile('elastic-inference'),
      agent_response: {
        ...getInstrumentationProfile('elastic-inference').agent_response,
        contentField: 'attributes.body',
        parse: 'anthropic_message' as const,
      },
    };
    const { esClient, searchMock } = createEsClient();
    const traceAccessor = createTraceAccessor({ traceId, esClient });

    searchMock
      .mockResolvedValueOnce({
        hits: { hits: [] },
      })
      .mockResolvedValueOnce({
        hits: {
          hits: [
            {
              _source: {
                '@timestamp': '2026-07-14T12:00:02.000Z',
                attributes: {
                  body: '{not-valid-json',
                },
              },
            },
            {
              _source: {
                '@timestamp': '2026-07-14T12:00:01.000Z',
                attributes: {
                  body: JSON.stringify({
                    role: 'assistant',
                    content: [{ type: 'tool_use', id: 'toolu_123', name: 'Shell' }],
                  }),
                },
              },
            },
          ],
        },
      })
      .mockResolvedValueOnce({
        hits: { hits: [] },
      });

    await expect(normalizeEvidence(traceAccessor, mapping)).resolves.toEqual({
      input: { message: '' },
      response: { message: '' },
      steps: [],
    });
  });

  it('strips prefixed tool payloads and parses JSON when prefixed_json is enabled', async () => {
    const mapping = {
      ...getInstrumentationProfile('elastic-inference'),
      tool_calls: {
        ...getInstrumentationProfile('elastic-inference').tool_calls,
        parse: 'prefixed_json' as const,
      },
    };
    const { esClient, searchMock } = createEsClient();
    const traceAccessor = createTraceAccessor({ traceId, esClient });

    searchMock
      .mockResolvedValueOnce({
        hits: { hits: [] },
      })
      .mockResolvedValueOnce({
        hits: { hits: [] },
      })
      .mockResolvedValueOnce({
        hits: {
          hits: [
            {
              _source: {
                '@timestamp': '2026-07-14T12:00:01.000Z',
                attributes: {
                  'gen_ai.tool.call.id': 'call-1',
                  'gen_ai.tool.name': 'shell',
                  'gen_ai.tool.call.arguments': '[TOOL INPUT: Shell]\n{"command":"ls"}',
                  'gen_ai.tool.call.result': '[TOOL RESULT: Shell]\nplain output',
                },
              },
            },
            {
              _source: {
                '@timestamp': '2026-07-14T12:00:02.000Z',
                attributes: {
                  'gen_ai.tool.call.id': 'call-2',
                  'gen_ai.tool.name': 'shell',
                  'gen_ai.tool.call.arguments': '{"command":"pwd"}',
                  'gen_ai.tool.call.result': '{"cwd":"/tmp"}',
                },
              },
            },
          ],
        },
      });

    await expect(normalizeEvidence(traceAccessor, mapping)).resolves.toEqual({
      input: { message: '' },
      response: { message: '' },
      steps: [
        {
          tool_call_id: 'call-1',
          tool_id: 'shell',
          arguments: { command: 'ls' },
          result: 'plain output',
        },
        {
          tool_call_id: 'call-2',
          tool_id: 'shell',
          arguments: { command: 'pwd' },
          result: { cwd: '/tmp' },
        },
      ],
    });
  });

  it('keeps prefixed payloads unchanged when parse mode is not set', async () => {
    const mapping = getInstrumentationProfile('elastic-inference');
    const { esClient, searchMock } = createEsClient();
    const traceAccessor = createTraceAccessor({ traceId, esClient });

    searchMock
      .mockResolvedValueOnce({
        hits: { hits: [] },
      })
      .mockResolvedValueOnce({
        hits: { hits: [] },
      })
      .mockResolvedValueOnce({
        hits: {
          hits: [
            {
              _source: {
                '@timestamp': '2026-07-14T12:00:01.000Z',
                attributes: {
                  'gen_ai.tool.call.id': 'call-1',
                  'gen_ai.tool.name': 'shell',
                  'gen_ai.tool.call.arguments': '[TOOL INPUT: Shell]\n{"command":"ls"}',
                  'gen_ai.tool.call.result': '[TOOL RESULT: Shell]\n{"ok":true}',
                },
              },
            },
          ],
        },
      });

    await expect(normalizeEvidence(traceAccessor, mapping)).resolves.toEqual({
      input: { message: '' },
      response: { message: '' },
      steps: [
        {
          tool_call_id: 'call-1',
          tool_id: 'shell',
          arguments: '[TOOL INPUT: Shell]\n{"command":"ls"}',
          result: '[TOOL RESULT: Shell]\n{"ok":true}',
        },
      ],
    });
  });
});

describe('hasRootSpan', () => {
  const traceId = '0af7651916cd43dd8448eb211c80319c';

  const createEsClient = () => {
    const searchMock = jest.fn();
    const esClient = {
      search: searchMock,
    } as unknown as ElasticsearchClient;
    return { esClient, searchMock };
  };

  it('queries traces for a parent-less span scoped to the trace', async () => {
    const { esClient, searchMock } = createEsClient();
    const traceAccessor = createTraceAccessor({ traceId, esClient });
    searchMock.mockResolvedValue({ hits: { hits: [{ _source: { '@timestamp': 'now' } }] } });

    await expect(hasRootSpan(traceAccessor)).resolves.toBe(true);

    const request = searchMock.mock.calls[0][0];
    const bool = (request.query as { bool?: { filter?: unknown[]; must_not?: unknown[] } }).bool;
    expect(bool?.filter).toEqual(expect.arrayContaining([{ term: { 'trace.id': traceId } }]));
    expect(bool?.must_not).toEqual([{ exists: { field: 'parent_span_id' } }]);
  });

  it('returns false when no parent-less span is indexed yet', async () => {
    const { esClient, searchMock } = createEsClient();
    const traceAccessor = createTraceAccessor({ traceId, esClient });
    searchMock.mockResolvedValue({ hits: { hits: [] } });

    await expect(hasRootSpan(traceAccessor)).resolves.toBe(false);
  });
});

describe('the current question of a follow-up turn', () => {
  const traceId = '0af7651916cd43dd8448eb211c80319c';
  const genAiMessages = [
    { role: 'system', parts: [{ type: 'text', content: 'You are helpful.' }] },
    { role: 'user', parts: [{ type: 'text', content: 'What is Elasticsearch?' }] },
    { role: 'assistant', parts: [{ type: 'text', content: 'A search engine.' }] },
    { role: 'user', parts: [{ type: 'text', content: 'Who makes it?' }] },
  ];

  const readQuestion = async (
    profile: Parameters<typeof getInstrumentationProfile>[0],
    userDocuments: Array<Record<string, unknown>>
  ) => {
    const searchMock = jest
      .fn()
      .mockResolvedValueOnce({ hits: { hits: userDocuments.map((_source) => ({ _source })) } })
      .mockResolvedValueOnce({ hits: { hits: [] } })
      .mockResolvedValueOnce({ hits: { hits: [] } });
    const traceAccessor = createTraceAccessor({
      traceId,
      esClient: { search: searchMock } as unknown as ElasticsearchClient,
    });
    const { round } = await extractEvidence(traceAccessor, getInstrumentationProfile(profile));
    return round.input.message;
  };

  it.each(['elastic-inference', 'otel-genai-attributes'] as const)(
    'reads the last user message of the first model call (%s)',
    async (profile) => {
      expect(
        await readQuestion(profile, [
          { span_id: 'llm-1', attributes: { 'gen_ai.input.messages': genAiMessages } },
          {
            span_id: 'llm-2',
            attributes: {
              'gen_ai.input.messages': [
                ...genAiMessages,
                { role: 'tool', parts: [{ type: 'text', content: 'tool output' }] },
              ],
            },
          },
        ])
      ).toBe('Who makes it?');
    }
  );

  it('reads the last user message event of the first model call (otel-genai-events)', async () => {
    const event = (spanId: string, content: string) => ({
      span_id: spanId,
      body: { structured: { content } },
    });

    expect(
      await readQuestion('otel-genai-events', [
        event('llm-1', 'What is Elasticsearch?'),
        event('llm-1', 'Who makes it?'),
        event('llm-2', 'What is Elasticsearch?'),
        event('llm-2', 'Who makes it?'),
      ])
    ).toBe('Who makes it?');
  });

  it('reads the prompt of the turn (claude-code)', async () => {
    expect(
      await readQuestion('claude-code', [
        { span_id: 'interaction-2', attributes: { prompt: 'Now add tests.' } },
      ])
    ).toBe('Now add tests.');
  });

  it('keeps reading the only question of a single-turn trace', async () => {
    expect(
      await readQuestion('elastic-inference', [
        {
          span_id: 'llm-1',
          attributes: { 'gen_ai.input.messages': genAiMessages.slice(0, 2) },
        },
      ])
    ).toBe('What is Elasticsearch?');
  });
});
