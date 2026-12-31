/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RunContextStackEntry } from '@kbn/agent-builder-server';
import type { SignalEntry, SignificantEvent } from '@kbn/significant-events-schema';
import {
  DISCOVERY_SEVERITY_APPLICATION_RULE,
  MAX_TEXT_LENGTH,
  SEVERITY_CONTRACT_RULE,
} from '@kbn/significant-events-schema';
import { loggingSystemMock } from '@kbn/core-logging-server/mocks';
import { httpServerMock } from '@kbn/core-http-server-internal/mocks';
import { setWorkflowEventChainContext } from '@kbn/workflows-extensions/server';
import type { SignificantEventsServer } from '../../../types';
import type { GetScopedClients } from '../../../routes/types';
import { assertSignificantEventsAccess } from '../../../routes/utils/assert_significant_events_access';
import { assertCanManageSignificantEvents } from '../../../routes/utils/assert_can_manage_significant_events';
import { SIGNIFICANT_EVENTS_DISCOVERY_AGENT_ID } from '../../agents/discovery/discovery';
import { createMockToolContext, invokeHandler, mockSourcesClient } from '../../utils/test_helpers';
import { BulkWriteError, MAX_BULK_WRITE_ITEMS } from '../bulk_write';
import { eventsWriteBulkHandler } from './handler';
import { createEventsWriteTool, eventsWriteItemSchema, eventsWriteSchema } from './tool';

jest.mock('../../../routes/utils/assert_significant_events_access', () => ({
  assertSignificantEventsAccess: jest.fn(),
}));

jest.mock('../../../routes/utils/assert_can_manage_significant_events', () => ({
  assertCanManageSignificantEvents: jest.fn(),
}));

jest.mock('./handler', () => ({
  eventsWriteBulkHandler: jest.fn(),
}));

// The tool takes source slugs; the handler receives the stored source ids.
const confirmingSignal: SignalEntry = {
  type: 'detection',
  source_id: 'logs.test',
  description: 'Found: error. Impact: requests failed.',
  verdict: 'confirms',
  evidence: { esql_query: 'FROM logs.test', result: 'found' },
  metadata: {
    rule_uuid: 'rule-input',
    detection_id: 'detection-input',
    change_point_type: 'spike',
    p_value: 0.01,
  },
};

const input: Partial<SignificantEvent> & { slugs: string[] } = {
  event_id: 'event-1',
  slugs: ['logs.test'],
  title: 'Test event',
  summary: 'Test summary',
  severity: 'medium',
  confidence: 0.8,
  signals: [confirmingSignal],
};

const getFeatures = jest.fn().mockResolvedValue({ hits: [] });

const createTool = (
  telemetry: { trackAgentToolEventsWrite: jest.Mock; trackAgentToolFailed?: jest.Mock },
  logger = loggingSystemMock.createLogger(),
  storedDetections: Array<
    SignalEntry['metadata'] & {
      workflow_execution_id?: string;
      '@timestamp'?: string;
      change_point_at?: string;
    }
  > = []
) => {
  const getScopedClients = jest.fn().mockResolvedValue({
    getEventSearchClient: jest.fn().mockReturnValue({}),
    getDetectionClient: jest
      .fn()
      .mockResolvedValue({ findByIds: jest.fn().mockResolvedValue({ hits: storedDetections }) }),
    getKnowledgeIndicatorClient: jest.fn().mockResolvedValue({ getFeatures }),
    getAlertEventsClient: jest.fn().mockResolvedValue(undefined),
    sourcesClient: mockSourcesClient(['logs.test', 'logs.batch', 'logs.web']),
    licensing: {},
  });
  return createEventsWriteTool({
    getScopedClients: getScopedClients as unknown as GetScopedClients,
    server: {} as SignificantEventsServer,
    logger,
    telemetry: telemetry as never,
  });
};

describe('events_write tool', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    getFeatures.mockResolvedValue({ hits: [] });
    (assertSignificantEventsAccess as jest.Mock).mockResolvedValue(undefined);
    (assertCanManageSignificantEvents as jest.Mock).mockResolvedValue(undefined);
  });

  it('enforces the batch bounds', () => {
    const missingItems = eventsWriteSchema.safeParse({});
    const emptyItems = eventsWriteSchema.safeParse({ items: [] });

    expect(missingItems.success).toBe(false);
    expect(emptyItems.success).toBe(false);
    if (!missingItems.success) {
      expect(missingItems.error.issues[0].message).toContain(
        'Pass items as a non-empty array of event objects.'
      );
    }
    if (!emptyItems.success) {
      expect(emptyItems.error.issues[0].message).toContain(
        'Pass items as a non-empty array of event objects.'
      );
    }
    expect(
      eventsWriteSchema.safeParse({
        items: Array.from({ length: MAX_BULK_WRITE_ITEMS + 1 }, () => input),
      }).success
    ).toBe(false);
  });

  it('exposes reopen_deactivated to the agent', () => {
    expect(
      eventsWriteSchema.safeParse({ items: [{ ...input, reopen_deactivated: true }] }).success
    ).toBe(true);
  });

  it('does not expose workflow provenance as model input', () => {
    const parsed = eventsWriteItemSchema.parse({
      ...input,
      workflow_execution_id: 'model-supplied',
    });

    expect(parsed).not.toHaveProperty('workflow_execution_id');
  });

  it('rejects input without an items array', () => {
    expect(eventsWriteSchema.safeParse(input).success).toBe(false);
  });

  it('rejects duplicate detection rules anywhere in a write', () => {
    const signal: SignalEntry = {
      type: 'detection',
      source_id: 'logs.test',
      description: 'Found: error. Impact: requests failed.',
      verdict: 'confirms',
      evidence: { esql_query: 'FROM logs.test', result: 'found' },
      metadata: {
        rule_uuid: 'rule-1',
        detection_id: 'detection-1',
        change_point_type: 'spike',
        p_value: 0.01,
      },
    };

    const duplicateAcrossItems = eventsWriteSchema.safeParse({
      items: [
        { ...input, signals: [signal] },
        { ...input, signals: [signal] },
      ],
    });
    const duplicateWithinItem = eventsWriteSchema.safeParse({
      items: [{ ...input, signals: [signal, signal] }],
    });

    expect(duplicateAcrossItems.success).toBe(false);
    if (!duplicateAcrossItems.success) {
      expect(duplicateAcrossItems.error.issues.at(-1)?.message).toContain(
        'Rule UUID rule-1 is in items 0 and 1'
      );
      expect(duplicateAcrossItems.error.issues.at(-1)?.message).toContain('merge those items');
    }
    expect(duplicateWithinItem.success).toBe(false);
    if (!duplicateWithinItem.success) {
      expect(duplicateWithinItem.error.issues.at(-1)?.message).toBe(
        'Rule UUID rule-1 appears twice in item 0. List each rule once per item, then call again with the complete request.'
      );
    }
  });

  describe('breaching signal invariant', () => {
    const signalWith = (verdict: string) => ({
      type: 'detection' as const,
      source_id: 'logs.test',
      description: 'Found: matching failure logs at similar pre/post rates. Impact: not new.',
      verdict,
      evidence: { esql_query: 'FROM logs.test', result: 'found' },
      metadata: {
        rule_uuid: 'rule-1',
        detection_id: 'detection-1',
        change_point_type: 'spike' as const,
        p_value: 0.01,
      },
    });
    const quiet = {
      type: 'detection' as const,
      source_id: 'logs.test',
      description: 'Rule X: no backed query KI matched this detection.',
      verdict: 'not_checked' as const,
      metadata: {
        rule_uuid: 'rule-2',
        detection_id: 'detection-2',
        change_point_type: 'spike' as const,
        p_value: 0.2,
      },
    };
    const { event_id: _omitted, ...newEventInput } = input;

    it('accepts a new event backed only by an off_topic row, rated low', () => {
      expect(
        eventsWriteSchema.safeParse({
          items: [
            {
              ...newEventInput,
              signals: [signalWith('off_topic')],
              severity: 'low',
              confidence: 0.2,
            },
          ],
        }).success
      ).toBe(true);
    });

    it.each([
      ['refuting evidence', [signalWith('refutes')]],
      ['a quiet not_checked rule', [quiet]],
      ['an inconclusive result', [signalWith('inconclusive')]],
      [
        'an inconclusive result with no rows',
        [
          {
            ...signalWith('inconclusive'),
            evidence: { esql_query: 'FROM logs.test', result: 'empty' },
          },
        ],
      ],
    ])('refuses a new event backed only by %s: nothing points to an error', (_label, signals) => {
      const result = eventsWriteSchema.safeParse({
        items: [{ ...newEventInput, signals, severity: 'low', confidence: 0.2 }],
      });

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues.map(({ message }) => message).join(' ')).toContain(
          'points to an error'
        );
      }
    });

    it('rejects a new event with no signals at all', () => {
      const result = eventsWriteSchema.safeParse({
        items: [{ ...newEventInput, signals: [] }],
      });

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues.at(-1)?.message).toContain('at least one signal');
      }
    });

    it.each([
      ['healthy (refutes)', [signalWith('refutes')]],
      ['inconclusive', [signalWith('inconclusive')]],
    ])('accepts a continuation carrying only %s evidence', (_label, signals) => {
      expect(eventsWriteSchema.safeParse({ items: [{ ...input, signals }] }).success).toBe(true);
    });

    it('rejects a continuation with no signals at all', () => {
      const result = eventsWriteSchema.safeParse({ items: [{ ...input, signals: [] }] });

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues.at(-1)?.message).toContain('at least one signal');
      }
    });

    it('accepts an item backed by a confirms signal, new or continuation', () => {
      expect(
        eventsWriteSchema.safeParse({
          items: [{ ...newEventInput, signals: [signalWith('confirms')] }],
        }).success
      ).toBe(true);
      expect(
        eventsWriteSchema.safeParse({ items: [{ ...input, signals: [signalWith('confirms')] }] })
          .success
      ).toBe(true);
    });

    it('accepts an item whose only grounded signal is off_topic (observed-error path)', () => {
      expect(
        eventsWriteSchema.safeParse({ items: [{ ...input, signals: [signalWith('off_topic')] }] })
          .success
      ).toBe(true);
    });

    it('rejects a status from the caller instead of dropping it, so an attempt to close fails loudly', () => {
      const result = eventsWriteSchema.safeParse({
        items: [{ ...input, status: 'inactive' }],
      });

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues.map(({ message }) => message).join(' ')).toContain(
          'status is not an input'
        );
      }
    });
  });

  it('rejects mixing confirms and not_checked on the same item', () => {
    const confirmsSignal: SignalEntry = {
      type: 'detection',
      source_id: 'logs.test',
      description: 'Found: matching failure logs at similar pre/post rates. Impact: not new.',
      verdict: 'confirms',
      evidence: { esql_query: 'FROM logs.test', result: 'found' },
      metadata: {
        rule_uuid: 'rule-1',
        detection_id: 'detection-1',
        change_point_type: 'spike',
        p_value: 0.01,
      },
    };
    const quiet: SignalEntry = {
      type: 'detection',
      source_id: 'logs.test',
      description: 'Rule Y: no backed query KI matched this detection.',
      verdict: 'not_checked',
      metadata: {
        rule_uuid: 'rule-2',
        detection_id: 'detection-2',
        change_point_type: 'spike',
        p_value: 0.2,
      },
    };
    const result = eventsWriteSchema.safeParse({
      items: [{ ...input, signals: [confirmsSignal, quiet] }],
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.at(-1)?.message).toContain('cannot include not_checked');
    }
  });

  it('names each not_checked signal to remove, by its position and rule', () => {
    const detection = (ruleUuid: string, verdict: 'confirms' | 'not_checked'): SignalEntry => ({
      type: 'detection',
      source_id: 'logs.test',
      description: 'description',
      verdict,
      ...(verdict === 'confirms'
        ? { evidence: { esql_query: 'FROM logs.test', result: 'found' as const } }
        : {}),
      metadata: {
        rule_uuid: ruleUuid,
        detection_id: `${ruleUuid}-d`,
        change_point_type: 'spike',
        p_value: 0.01,
      },
    });
    const result = eventsWriteSchema.safeParse({
      items: [
        {
          ...input,
          signals: [
            detection('rule-1', 'confirms'),
            detection('rule-2', 'not_checked'),
            detection('rule-3', 'confirms'),
            detection('rule-4', 'not_checked'),
          ],
        },
      ],
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      const notChecked = result.error.issues.filter(({ message }) =>
        message.includes('cannot include not_checked')
      );
      expect(notChecked.map(({ path }) => path)).toEqual([
        ['items', 0, 'signals', 1],
        ['items', 0, 'signals', 3],
      ]);
      expect(notChecked[0].message).toContain('rule rule-2');
      expect(notChecked[1].message).toContain('rule rule-4');
      expect(notChecked[1].message).toContain('written_rule_uuids');
    }
  });

  it('normalizes an empty event_id to an omitted event_id', () => {
    const result = eventsWriteSchema.parse({
      items: [{ ...input, event_id: '' }],
    });

    expect(result.items[0].event_id).toBeUndefined();
  });

  it.each<{
    label: string;
    stack: RunContextStackEntry[];
    expected: boolean;
  }>([
    {
      label: 'the discovery agent',
      stack: [{ type: 'agent', agentId: SIGNIFICANT_EVENTS_DISCOVERY_AGENT_ID }],
      expected: true,
    },
    {
      label: 'a different agent',
      stack: [{ type: 'agent', agentId: 'another-agent' }],
      expected: false,
    },
    { label: 'no agent', stack: [], expected: false },
  ])(
    'sets rejectUnknownEventIds from trusted run context for $label',
    async ({ stack, expected }) => {
      (eventsWriteBulkHandler as jest.Mock).mockResolvedValue([
        {
          index: 0,
          event_uuid: 'uuid-1',
          event_id: 'event-1',
          status: 'open',
          written: true,
        },
      ]);
      const context = createMockToolContext();
      context.runContext.stack = stack;

      await invokeHandler(
        createTool({ trackAgentToolEventsWrite: jest.fn() }) as never,
        { items: [input] },
        context
      );

      expect(eventsWriteBulkHandler).toHaveBeenCalledWith(
        expect.objectContaining({ rejectUnknownEventIds: expected })
      );
    }
  );

  it('enriches causal features from their Knowledge Indicators', async () => {
    getFeatures.mockImplementation((_sourceIds, options) => {
      const hits =
        'featureIds' in (options ?? {})
          ? [
              {
                id: 'checkout-api',
                uuid: 'uuid-checkout',
                source_id: 'logs.test',
                type: 'entity',
                subtype: 'service',
              },
            ]
          : [
              {
                id: 'other-api',
                uuid: 'other-feature-uuid',
                source_id: 'logs.test',
                type: 'technology',
                subtype: 'web_server',
              },
            ];
      return Promise.resolve({ hits });
    });
    (eventsWriteBulkHandler as jest.Mock).mockResolvedValue([
      {
        index: 0,
        event_uuid: 'uuid-1',
        event_id: 'event-1',
        status: 'open',
        written: true,
      },
    ]);

    await invokeHandler(
      createTool({ trackAgentToolEventsWrite: jest.fn() }) as never,
      {
        items: [
          {
            ...input,
            causal_features: [
              {
                feature_id: 'checkout-api',
                name: 'Checkout API',
                source_id: 'logs.test',
              },
              {
                feature_id: 'other-api',
                name: 'Other API',
                source_id: 'logs.test',
              },
            ],
            blast_radius: [
              {
                type: 'entity' as const,
                feature_id: 'checkout-api',
                name: 'Checkout API',
                source_id: 'logs.test',
              },
            ],
          },
        ],
      },
      createMockToolContext()
    );

    expect(getFeatures).toHaveBeenCalledWith(['logs.test'], {
      featureIds: ['checkout-api', 'other-api'],
      includeExcluded: true,
      includeExpired: true,
    });
    expect(eventsWriteBulkHandler).toHaveBeenCalledWith(
      expect.objectContaining({
        eventSearchClient: {},
        inputs: [
          expect.objectContaining({
            causal_features: [
              expect.objectContaining({
                feature_id: 'checkout-api',
                type: 'entity',
                subtype: 'service',
              }),
              expect.objectContaining({
                feature_id: 'other-api',
                type: 'technology',
                subtype: 'web_server',
              }),
            ],
            blast_radius: [
              expect.objectContaining({
                feature_id: 'checkout-api',
                type: 'entity',
                subtype: 'service',
              }),
            ],
          }),
        ],
      })
    );
    expect(assertCanManageSignificantEvents).toHaveBeenCalledWith(
      expect.objectContaining({ request: expect.anything() })
    );
  });

  it('disambiguates source-less causal features using the event sources', async () => {
    getFeatures.mockResolvedValue({
      hits: [
        {
          id: 'uuid-web',
          uuid: 'uuid-web',
          source_id: 'logs.web',
          type: 'entity',
          subtype: 'service',
        },
        {
          id: 'uuid-web',
          uuid: 'uuid-batch',
          source_id: 'logs.batch',
          type: 'technology',
          subtype: 'web_server',
        },
      ],
    });
    (eventsWriteBulkHandler as jest.Mock).mockResolvedValue([
      { index: 0, event_uuid: 'u', event_id: 'e', status: 'open', written: true },
    ]);

    await invokeHandler(
      createTool({ trackAgentToolEventsWrite: jest.fn() }) as never,
      {
        items: [
          {
            ...input,
            slugs: ['logs.batch'],
            causal_features: [{ feature_id: 'uuid-web', name: 'Ambiguous' }],
          },
        ],
      },
      createMockToolContext()
    );

    expect(eventsWriteBulkHandler).toHaveBeenCalledWith(
      expect.objectContaining({
        eventSearchClient: {},
        inputs: [
          expect.objectContaining({
            causal_features: [
              expect.objectContaining({ type: 'technology', subtype: 'web_server' }),
            ],
          }),
        ],
      })
    );
  });

  it('canonicalizes a uuid feature reference to the resolved feature id', async () => {
    getFeatures.mockResolvedValue({
      hits: [
        {
          id: 'checkout-api',
          uuid: 'uuid-checkout',
          source_id: 'logs.test',
          type: 'entity',
          subtype: 'service',
        },
      ],
    });
    (eventsWriteBulkHandler as jest.Mock).mockResolvedValue([
      { index: 0, event_uuid: 'u', event_id: 'e', status: 'open', written: true },
    ]);

    await invokeHandler(
      createTool({ trackAgentToolEventsWrite: jest.fn() }) as never,
      {
        items: [
          {
            ...input,
            causal_features: [
              { feature_id: 'uuid-checkout', name: 'Checkout API', source_id: 'logs.test' },
            ],
          },
        ],
      },
      createMockToolContext()
    );

    expect(eventsWriteBulkHandler).toHaveBeenCalledWith(
      expect.objectContaining({
        inputs: [
          expect.objectContaining({
            causal_features: [expect.objectContaining({ feature_id: 'checkout-api' })],
          }),
        ],
      })
    );
  });

  it('writes unenriched causal features when the lookup fails', async () => {
    getFeatures.mockRejectedValue(new Error('ki index unavailable'));
    (eventsWriteBulkHandler as jest.Mock).mockResolvedValue([
      { index: 0, event_uuid: 'u', event_id: 'e', status: 'open', written: true },
    ]);
    const causalFeatures = [{ feature_id: 'checkout-api', name: 'Checkout API' }];

    await invokeHandler(
      createTool({ trackAgentToolEventsWrite: jest.fn() }) as never,
      { items: [{ ...input, causal_features: causalFeatures }] },
      createMockToolContext()
    );

    expect(eventsWriteBulkHandler).toHaveBeenCalledWith(
      expect.objectContaining({
        eventSearchClient: {},
        inputs: [expect.objectContaining({ causal_features: causalFeatures })],
      })
    );
  });

  it('resolves a feature_id whose explicit source_id is another source, through the event sources', async () => {
    getFeatures.mockResolvedValue({
      hits: [
        {
          id: 'checkout-api',
          uuid: 'uuid-checkout',
          source_id: 'logs.batch',
          type: 'entity',
          subtype: 'service',
        },
      ],
    });
    (eventsWriteBulkHandler as jest.Mock).mockResolvedValue([
      { index: 0, event_uuid: 'u', event_id: 'e', status: 'open', written: true },
    ]);

    await invokeHandler(
      createTool({ trackAgentToolEventsWrite: jest.fn() }) as never,
      {
        items: [
          {
            ...input,
            slugs: ['logs.batch'],
            causal_features: [
              { feature_id: 'checkout-api', name: 'Checkout API', source_id: 'logs.copy' },
            ],
          },
        ],
      },
      createMockToolContext()
    );

    expect(eventsWriteBulkHandler).toHaveBeenCalledWith(
      expect.objectContaining({
        inputs: [
          expect.objectContaining({
            causal_features: [
              expect.objectContaining({ feature_id: 'checkout-api', type: 'entity' }),
            ],
          }),
        ],
      })
    );
  });

  it('accepts a blast radius entry without a source_id and writes it as sent', async () => {
    getFeatures.mockResolvedValue({ hits: [] });
    (eventsWriteBulkHandler as jest.Mock).mockResolvedValue([
      { index: 0, event_uuid: 'u', event_id: 'e', status: 'open', written: true },
    ]);
    const blastRadius = [{ type: 'entity' as const, feature_id: 'checkout-api', name: 'Checkout' }];

    expect(eventsWriteItemSchema.safeParse({ ...input, blast_radius: blastRadius }).success).toBe(
      true
    );
    await invokeHandler(
      createTool({ trackAgentToolEventsWrite: jest.fn() }) as never,
      { items: [{ ...input, blast_radius: blastRadius }] },
      createMockToolContext()
    );

    expect(eventsWriteBulkHandler).toHaveBeenCalledWith(
      expect.objectContaining({
        inputs: [expect.objectContaining({ blast_radius: blastRadius })],
      })
    );
  });

  it('refuses a feature_id that names no Knowledge Indicator of a source that has some', async () => {
    getFeatures.mockImplementation((_sourceIds, options) => {
      const known = {
        id: 'checkout-api',
        uuid: 'uuid-checkout',
        source_id: 'logs.test',
        type: 'entity',
        subtype: 'service',
      };
      return Promise.resolve({
        hits: options && ('featureIds' in options || 'id' in options) ? [] : [known],
      });
    });

    const result = await invokeHandler(
      createTool({ trackAgentToolEventsWrite: jest.fn() }) as never,
      {
        items: [
          {
            ...input,
            causal_features: [
              { feature_id: 'feature:checkout-api', name: 'Checkout API', source_id: 'logs.test' },
            ],
          },
        ],
      },
      createMockToolContext()
    );

    expect(eventsWriteBulkHandler).not.toHaveBeenCalled();
    expect(result).toEqual(
      expect.objectContaining({
        results: [
          expect.objectContaining({
            type: 'other',
            data: {
              results: [
                expect.objectContaining({
                  index: 0,
                  written: false,
                  reason: 'rejected_item',
                  error: expect.objectContaining({ type: 'unresolved_feature_reference' }),
                }),
              ],
            },
          }),
        ],
      })
    );
    expect(JSON.stringify(result)).toContain('feature:checkout-api');
    expect(JSON.stringify(result)).toContain('not a Knowledge Indicator id');
  });

  it('writes the other items when one item names an unresolved feature_id', async () => {
    getFeatures.mockImplementation((_sourceIds, options) => {
      const known = {
        id: 'checkout-api',
        uuid: 'uuid-checkout',
        source_id: 'logs.test',
        type: 'entity',
        subtype: 'service',
      };
      const lookedUp = Boolean(options && ('featureIds' in options || 'id' in options));
      return Promise.resolve({ hits: lookedUp ? [] : [known] });
    });
    (eventsWriteBulkHandler as jest.Mock).mockResolvedValue([
      { index: 0, event_id: 'event-2', status: 'active', written: true, severity: 'medium' },
    ]);
    const goodSignal: SignalEntry = {
      ...confirmingSignal,
      metadata: {
        ...confirmingSignal.metadata,
        rule_uuid: 'rule-good',
        detection_id: 'detection-good',
      },
    };

    const result = await invokeHandler(
      createTool({ trackAgentToolEventsWrite: jest.fn() }) as never,
      {
        items: [
          {
            ...input,
            causal_features: [
              { feature_id: 'feature:checkout-api', name: 'Checkout API', source_id: 'logs.test' },
            ],
          },
          { ...input, event_id: 'event-2', signals: [goodSignal] },
        ],
      },
      createMockToolContext()
    );

    expect(eventsWriteBulkHandler).toHaveBeenCalledTimes(1);
    const [{ inputs }] = (eventsWriteBulkHandler as jest.Mock).mock.calls[0];
    expect(inputs).toEqual([expect.objectContaining({ event_id: 'event-2' })]);
    expect(result).toEqual(
      expect.objectContaining({
        results: [
          expect.objectContaining({
            type: 'other',
            data: {
              results: [
                expect.objectContaining({ index: 0, written: false, reason: 'rejected_item' }),
                expect.objectContaining({ index: 1, written: true, event_id: 'event-2' }),
              ],
            },
          }),
        ],
      })
    );
  });

  it('returns aligned results and tracks each item', async () => {
    (eventsWriteBulkHandler as jest.Mock).mockResolvedValue([
      {
        index: 0,
        event_uuid: 'uuid-1',
        event_id: 'event-1',
        status: 'open',
        written: true,
      },
      {
        index: 1,
        event_id: 'event-2',
        status: 'closed',
        written: false,
        reason: 'bulk_error',
        error: { type: 'rejected', reason: 'busy', status: 429 },
      },
    ]);
    const telemetry = { trackAgentToolEventsWrite: jest.fn() };
    const result = await invokeHandler(
      createTool(telemetry) as never,
      { items: [input, { ...input, event_id: 'event-2', status: 'closed' }] },
      createMockToolContext()
    );

    expect(result).toEqual(
      expect.objectContaining({
        results: [expect.objectContaining({ type: 'other', data: { results: expect.any(Array) } })],
      })
    );
    expect(telemetry.trackAgentToolEventsWrite).toHaveBeenCalledTimes(2);
    expect(telemetry.trackAgentToolEventsWrite).toHaveBeenLastCalledWith(
      expect.objectContaining({ success: false, written: false, error_message: 'busy' }),
      expect.anything()
    );
  });

  it('stamps the invoking workflow run on the written items and the telemetry', async () => {
    (eventsWriteBulkHandler as jest.Mock).mockResolvedValue([
      { index: 0, event_id: 'event-1', status: 'active', written: true },
    ]);
    const telemetry = { trackAgentToolEventsWrite: jest.fn() };
    const context = createMockToolContext();
    setWorkflowEventChainContext(context.request, { depth: 0, sourceExecutionId: 'discovery-run' });

    await invokeHandler(createTool(telemetry) as never, { items: [input] }, context);

    expect(eventsWriteBulkHandler).toHaveBeenCalledWith(
      expect.objectContaining({
        inputs: [expect.objectContaining({ workflow_execution_id: 'discovery-run' })],
      })
    );
    expect(telemetry.trackAgentToolEventsWrite).toHaveBeenCalledWith(
      expect.objectContaining({ workflow_execution_id: 'discovery-run' }),
      expect.anything()
    );
  });

  it('reports the distinct detection runs behind the signals', async () => {
    (eventsWriteBulkHandler as jest.Mock).mockResolvedValue([
      { index: 0, event_id: 'event-1', status: 'active', written: true, severity: 'high' },
    ]);
    const telemetry = { trackAgentToolEventsWrite: jest.fn() };
    const detection = (rule: string, run?: string) => ({
      ...confirmingSignal.metadata,
      rule_uuid: rule,
      detection_id: `detection-${rule}`,
      ...(run ? { workflow_execution_id: run } : {}),
    });
    const signalFor = (rule: string): SignalEntry => ({
      ...confirmingSignal,
      metadata: {
        ...confirmingSignal.metadata,
        rule_uuid: rule,
        detection_id: `detection-${rule}`,
      },
    });

    await invokeHandler(
      createTool(telemetry, undefined, [
        detection('a', 'run-1'),
        detection('b', 'run-1'),
        detection('c', 'run-2'),
        detection('d'),
      ]) as never,
      { items: [{ ...input, signals: ['a', 'b', 'c', 'd'].map(signalFor) }] },
      createMockToolContext()
    );

    expect(telemetry.trackAgentToolEventsWrite).toHaveBeenCalledWith(
      expect.objectContaining({ detection_workflow_execution_ids: ['run-1', 'run-2'] }),
      expect.anything()
    );
  });

  describe('onset telemetry', () => {
    const storedDetection = {
      ...confirmingSignal.metadata,
      '@timestamp': '2026-11-26T10:07:00.000Z',
      change_point_at: '2026-11-26T10:02:00.000Z',
    };
    const write = async (result: Record<string, unknown>) => {
      (eventsWriteBulkHandler as jest.Mock).mockResolvedValue([
        { index: 0, event_id: 'event-1', status: 'active', written: true, ...result },
      ]);
      const telemetry = { trackAgentToolEventsWrite: jest.fn() };
      await invokeHandler(
        createTool(telemetry, undefined, [storedDetection]) as never,
        { items: [input] },
        createMockToolContext()
      );
      return telemetry.trackAgentToolEventsWrite.mock.calls[0][0];
    };

    it('reports the onset on the write that creates an event', async () => {
      expect(await write({ created: true, group_hash: 'hash-1' })).toEqual(
        expect.objectContaining({
          onset_at: '2026-11-26T10:02:00.000Z',
          onset_source: 'change_point',
          onset_change_point_type: 'spike',
          detected_at: '2026-11-26T10:07:00.000Z',
        })
      );
    });

    it('reports no onset on a continuation', async () => {
      expect(await write({ created: false })).not.toHaveProperty('onset_at');
    });
  });

  it('sends no status to the writer, which takes it from the lifecycle', async () => {
    (eventsWriteBulkHandler as jest.Mock).mockResolvedValue([
      { index: 0, event_id: 'event-1', status: 'active', written: true },
    ]);

    await invokeHandler(
      createTool({ trackAgentToolEventsWrite: jest.fn() }) as never,
      { items: [input] },
      createMockToolContext()
    );

    const [{ inputs }] = (eventsWriteBulkHandler as jest.Mock).mock.calls[0];
    expect(inputs).toHaveLength(1);
    expect(inputs[0]).toMatchObject({ event_id: 'event-1' });
    expect(inputs[0]).not.toHaveProperty('status');
  });

  it('does not replace successful results when telemetry throws', async () => {
    (eventsWriteBulkHandler as jest.Mock).mockResolvedValue([
      {
        index: 0,
        event_uuid: 'uuid-1',
        event_id: 'event-1',
        status: 'open',
        written: true,
      },
    ]);
    const telemetry = {
      trackAgentToolEventsWrite: jest.fn().mockImplementation(() => {
        throw new Error('telemetry unavailable');
      }),
    };

    const result = await invokeHandler(
      createTool(telemetry) as never,
      { items: [input] },
      createMockToolContext()
    );

    expect(result).toEqual(
      expect.objectContaining({ results: [expect.objectContaining({ type: 'other' })] })
    );
  });

  it('reports only persisted alert identities and the creation group_hash', async () => {
    const { event_id: _eventId, ...newItem } = input;
    (eventsWriteBulkHandler as jest.Mock).mockResolvedValue([
      {
        index: 0,
        event_id: 'event-1',
        status: 'active',
        written: true,
        created: true,
        group_hash: 'hash-1',
      },
      { index: 1, event_id: 'event-2', status: 'active', written: true, created: false },
      {
        index: 2,
        event_id: 'generated-2',
        written: false,
        reason: 'bulk_error',
        error: { type: 'rule_events_write_error', reason: 'busy' },
      },
      {
        index: 3,
        event_id: 'closed-event',
        existing_event_id: 'closed-event',
        written: false,
        reason: 'bulk_error',
        error: { type: 'rule_events_write_error', reason: 'busy' },
      },
    ]);
    const telemetry = { trackAgentToolEventsWrite: jest.fn() };
    const context = createMockToolContext();
    context.request = httpServerMock.createKibanaRequest({ spaceId: 'space-a' });

    await invokeHandler(
      createTool(telemetry) as never,
      { items: [input, { ...input, event_id: 'event-2' }, newItem, newItem] },
      context
    );

    const identity = { alert_source: 'elastic.significant_events', space_id: 'space-a' };
    const payloads = telemetry.trackAgentToolEventsWrite.mock.calls.map(([payload]) => payload);
    expect(payloads[0]).toMatchObject({
      ...identity,
      fingerprint: 'event-1',
      group_hash: 'hash-1',
    });
    expect(payloads[1]).toMatchObject({ ...identity, fingerprint: 'event-2' });
    expect(payloads[1]).not.toHaveProperty('group_hash');
    expect(payloads[2]).toMatchObject(identity);
    expect(payloads[2]).not.toHaveProperty('fingerprint');
    expect(payloads[2]).not.toHaveProperty('group_hash');
    expect(payloads[3]).toMatchObject({ ...identity, fingerprint: 'closed-event' });
    expect(payloads[3]).not.toHaveProperty('group_hash');
  });

  it('returns a classified validation error', async () => {
    (eventsWriteBulkHandler as jest.Mock).mockRejectedValue(
      new BulkWriteError('validation_error', 'duplicate event_id')
    );
    const result = await invokeHandler(
      createTool({ trackAgentToolEventsWrite: jest.fn() }) as never,
      { items: [input] },
      createMockToolContext()
    );

    expect(result).toEqual(
      expect.objectContaining({
        results: [
          expect.objectContaining({
            type: 'error',
            data: expect.objectContaining({ code: 'validation_error', retryable: false }),
          }),
        ],
      })
    );
  });
});

describe('events_write tool failure reporting', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (assertSignificantEventsAccess as jest.Mock).mockResolvedValue(undefined);
    (assertCanManageSignificantEvents as jest.Mock).mockResolvedValue(undefined);
  });

  it('reports an unresolved feature_id on that item and keeps the id out of the log and telemetry', async () => {
    getFeatures.mockImplementation((_sourceIds, options) =>
      Promise.resolve({
        hits:
          options && ('featureIds' in options || 'id' in options)
            ? []
            : [
                {
                  id: 'checkout-api',
                  uuid: 'uuid-checkout',
                  source_id: 'logs.test',
                  type: 'entity',
                  subtype: 'service',
                },
              ],
      })
    );
    const telemetry = { trackAgentToolEventsWrite: jest.fn(), trackAgentToolFailed: jest.fn() };
    const logger = loggingSystemMock.createLogger();
    const item = {
      ...input,
      blast_radius: [{ feature_id: 'topolvm-lvmvg-storage', name: 'TopoLVM' }],
    };

    const result = await invokeHandler(
      createTool(telemetry, logger) as never,
      { items: [item, { ...item, event_id: 'event-2' }] },
      createMockToolContext()
    );

    expect(JSON.stringify(result)).toContain('topolvm-lvmvg-storage');
    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.debug).toHaveBeenCalledWith(
      'events_write refused an item: unresolved_feature_reference'
    );
    expect(telemetry.trackAgentToolFailed).not.toHaveBeenCalled();
    expect(telemetry.trackAgentToolEventsWrite).toHaveBeenCalledTimes(2);
    expect(telemetry.trackAgentToolEventsWrite).toHaveBeenCalledWith(
      expect.objectContaining({
        success: false,
        written: false,
        error_message: 'unresolved_feature_reference',
      }),
      expect.anything()
    );
    expect(JSON.stringify(telemetry.trackAgentToolEventsWrite.mock.calls)).not.toContain(
      'topolvm-lvmvg-storage'
    );
    expect(JSON.stringify(logger.debug.mock.calls)).not.toContain('topolvm-lvmvg-storage');
  });
});

describe('eventsWriteItemSchema', () => {
  const validItem = {
    slugs: ['logs.test'],
    title: 'Test event',
    symptom_hypothesis: 'Requests are delayed because a dependency is timing out.',
    summary: 'P99 latency breached SLO',
    severity: 'medium',
    confidence: 0.82,
    assessment_note: 'Verified via execute_esql',
    causal_features: [],
    blast_radius: [],
    signals: [
      {
        type: 'detection',
        source_id: 'logs.test',
        description: 'x'.repeat(MAX_TEXT_LENGTH),
        verdict: 'confirms',
        evidence: { esql_query: 'FROM logs.test', result: 'found' },
        metadata: {
          detection_id: 'det-1',
          rule_uuid: 'rule-1',
          change_point_type: 'spike',
          p_value: 0.01,
        },
      },
    ],
  };

  it('describes severity with the shared contract and the discovery application rule', () => {
    const description = eventsWriteItemSchema.shape.severity.description;

    expect(description).toContain(SEVERITY_CONTRACT_RULE);
    expect(description).toContain(DISCOVERY_SEVERITY_APPLICATION_RULE);
  });

  it('accepts a valid item at the field length boundaries', () => {
    expect(eventsWriteItemSchema.safeParse(validItem).success).toBe(true);
  });

  it('accepts no status: the server derives it from the verdicts', () => {
    for (const status of ['active', 'inactive', 'recovering']) {
      expect(eventsWriteItemSchema.safeParse({ ...validItem, status }).success).toBe(false);
    }
  });

  it('requires the agent to propose a severity', () => {
    const { severity: _omitted, ...withoutSeverity } = validItem;

    expect(eventsWriteItemSchema.safeParse(withoutSeverity).success).toBe(false);
  });

  it.each(['critical', 'high', 'medium', 'low'])('accepts and keeps severity %s', (severity) => {
    const result = eventsWriteItemSchema.safeParse({ ...validItem, severity });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.severity).toBe(severity);
    }
  });

  it('rejects an unknown severity', () => {
    expect(eventsWriteItemSchema.safeParse({ ...validItem, severity: 'info' }).success).toBe(false);
  });

  it.each([
    [
      'signal description',
      {
        signals: [{ ...validItem.signals[0], description: 'x'.repeat(MAX_TEXT_LENGTH + 1) }],
      },
    ],
    ['symptom_hypothesis', { symptom_hypothesis: 'x'.repeat(MAX_TEXT_LENGTH + 1) }],
    ['summary', { summary: 'x'.repeat(MAX_TEXT_LENGTH + 1) }],
    ['assessment_note', { assessment_note: 'x'.repeat(MAX_TEXT_LENGTH + 1) }],
  ])('rejects %s exceeding the maximum text length', (_, overrides) => {
    expect(eventsWriteItemSchema.safeParse({ ...validItem, ...overrides }).success).toBe(false);
  });
});
