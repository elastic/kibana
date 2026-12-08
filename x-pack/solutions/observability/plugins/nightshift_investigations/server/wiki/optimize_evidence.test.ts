/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import type { BoundInferenceClient } from '@kbn/inference-common';
import {
  applyWikiEdits,
  buildRoundMessages,
  createLlmProposeWikiEdits,
  normalizeProposedEvidence,
} from './optimize';
import type { WikiPageStore } from './page_store';

const transcript = JSON.stringify([
  { content: 'result: {"html_url":"https://elastic.pagerduty.com/service-directory/PNWS05J"}' },
]);

describe('normalizeProposedEvidence', () => {
  it('keeps a link the transcript contains', () => {
    expect(
      normalizeProposedEvidence(
        [
          {
            source: 'elastic-pagerduty',
            label: 'PagerDuty service: checkout',
            url: 'https://elastic.pagerduty.com/service-directory/PNWS05J',
          },
        ],
        transcript
      )
    ).toEqual([
      {
        source: 'elastic-pagerduty',
        label: 'PagerDuty service: checkout',
        url: 'https://elastic.pagerduty.com/service-directory/PNWS05J',
      },
    ]);
  });

  it('drops a link the model made up but keeps the label', () => {
    expect(
      normalizeProposedEvidence(
        [
          {
            source: 'elastic-pagerduty',
            label: 'PagerDuty service',
            url: 'https://elastic.pagerduty.com/invented',
          },
        ],
        transcript
      )
    ).toEqual([{ source: 'elastic-pagerduty', label: 'PagerDuty service' }]);
  });

  it('drops an entry that only had a made-up link', () => {
    expect(
      normalizeProposedEvidence(
        [{ source: 'elastic-pagerduty', url: 'https://elastic.pagerduty.com/invented' }],
        transcript
      )
    ).toEqual([]);
  });

  it('keeps a label-only entry and ignores a value that is not a list', () => {
    expect(normalizeProposedEvidence([{ source: 'slack', label: 'A thread' }], transcript)).toEqual(
      [{ source: 'slack', label: 'A thread' }]
    );
    expect(normalizeProposedEvidence('x', transcript)).toEqual([]);
  });
});

describe('evidence from a whole round, from the transcript to the stored page', () => {
  const REAL_URL = 'https://elastic.pagerduty.com/service-directory/PNWS05J';

  const round = () =>
    buildRoundMessages({
      userMessage: 'Why did checkout page us?',
      assistantMessage: 'Checkout alerts route through PagerDuty service "checkout".',
      toolCalls: [
        {
          tool_id: 'platform.core.execute_connector',
          params: { connector_id: 'elastic-pagerduty', path: '/services/PNWS05J' },
          results: [
            {
              type: 'other',
              data: { service: { name: 'checkout', html_url: REAL_URL, status: 'active' } },
            },
          ],
        },
      ],
    });

  const store = (): WikiPageStore =>
    ({
      list: jest.fn().mockResolvedValue({
        pages: [],
        stats: { total: 0, established: 0, total_corroborations: 0 },
      }),
      get: jest.fn().mockResolvedValue(undefined),
      upsert: jest.fn().mockResolvedValue({}),
      create: jest.fn(),
      corroborate: jest.fn().mockResolvedValue({}),
      archive: jest.fn().mockResolvedValue({}),
      pruneDuplicates: jest.fn().mockResolvedValue(0),
      confirm: jest.fn(),
      withdrawConfirmation: jest.fn(),
    }) as unknown as WikiPageStore;

  const proposeAndApply = async (evidence: unknown) => {
    const output = jest.fn().mockResolvedValue({
      output: {
        edits: [
          {
            action: 'upsert',
            entity_type: 'service',
            slug: 'checkout',
            title: 'Checkout',
            description: 'Places orders.',
            content: '## Overview\nCheckout places orders and talks to payment.',
            evidence,
          },
        ],
      },
    });
    const { edits } = await createLlmProposeWikiEdits({
      inferenceClient: { output } as unknown as BoundInferenceClient,
    })({ messages: round(), roundKind: 'initial', catalog: [] });
    const target = store();
    await applyWikiEdits({
      store: target,
      edits,
      telemetry: { reportHydrated: jest.fn(), reportEditsApplied: jest.fn() },
      logger: loggerMock.create(),
    });
    return (target.upsert as jest.Mock).mock.calls[0][0] as { evidence?: unknown; content: string };
  };

  it('stores the link the round actually read, with the connector it came from', async () => {
    const written = await proposeAndApply([
      { source: 'elastic-pagerduty', label: 'PagerDuty service: checkout', url: REAL_URL },
    ]);

    expect(written.evidence).toEqual([
      { source: 'elastic-pagerduty', label: 'PagerDuty service: checkout', url: REAL_URL },
    ]);
    // Evidence is metadata: it never turns up in the page text.
    expect(written.content).not.toContain('pagerduty.com');
  });

  it('keeps a made-up link out of the stored page but keeps what was read', async () => {
    const written = await proposeAndApply([
      {
        source: 'elastic-pagerduty',
        label: 'PagerDuty service: checkout',
        url: 'https://elastic.pagerduty.com/service-directory/MADEUP',
      },
    ]);

    expect(written.evidence).toEqual([
      { source: 'elastic-pagerduty', label: 'PagerDuty service: checkout' },
    ]);
  });

  it('writes no evidence when the model proposes none', async () => {
    const written = await proposeAndApply(undefined);

    expect(written.evidence).toBeUndefined();
  });
});
