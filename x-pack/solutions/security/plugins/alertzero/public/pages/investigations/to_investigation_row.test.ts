/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InvestigationSummary } from '@kbn/agentic-investigations-plugin/common';
import {
  getProposalCategoryLabel,
  toCloseModalInvestigation,
  toInvestigationRow,
  toPendingProposals,
  toQueueStatus,
} from './to_investigation_row';

const createInvestigation = (
  overrides: Partial<InvestigationSummary> = {}
): InvestigationSummary => ({
  id: 'conv-1',
  title: 'Suspicious PowerShell on host-7',
  title_pending: false,
  created_at: '2026-06-01T10:00:00.000Z',
  updated_at: '2026-06-02T10:00:00.000Z',
  agent_id: 'agent-1',
  metadata: { status: 'open' },
  in_progress: false,
  subjects: [],
  ...overrides,
});

describe('toQueueStatus', () => {
  it('reads an open investigation a worker is running as in progress', () => {
    expect(toQueueStatus({ metadata: { status: 'open' }, in_progress: true })).toBe('in_progress');
  });

  it('reads an open investigation nobody is running as open', () => {
    expect(toQueueStatus({ metadata: { status: 'open' }, in_progress: false })).toBe('open');
  });

  it('reads closed as closed whatever the in-progress flag says', () => {
    expect(toQueueStatus({ metadata: { status: 'closed' }, in_progress: true })).toBe('closed');
  });
});

describe('toPendingProposals', () => {
  it('orders the known categories by urgency, then the rest by name', () => {
    expect(
      toPendingProposals({ configure: 1, zeta: 2, respond: 3, alpha_beta: 1, investigate: 4 })
    ).toEqual([
      { category: 'respond', label: 'Respond', count: 3 },
      { category: 'investigate', label: 'Investigate', count: 4 },
      { category: 'configure', label: 'Configure', count: 1 },
      { category: 'alpha_beta', label: 'Alpha beta', count: 1 },
      { category: 'zeta', label: 'Zeta', count: 2 },
    ]);
  });

  it('leaves out categories with nothing pending', () => {
    expect(toPendingProposals({ respond: 0, configure: 1 })).toEqual([
      { category: 'configure', label: 'Configure', count: 1 },
    ]);
  });

  it('is empty without a breakdown', () => {
    expect(toPendingProposals(undefined)).toEqual([]);
  });
});

describe('getProposalCategoryLabel', () => {
  it('does not read inherited object keys as known categories', () => {
    expect(getProposalCategoryLabel('constructor')).toBe('Constructor');
  });
});

describe('toInvestigationRow', () => {
  it('maps the list fields to the row', () => {
    const row = toInvestigationRow(
      createInvestigation({
        metadata: {
          status: 'open',
          severity: 'high',
          summary: '**Encoded** command ran\non `host-7`',
          assignees: ['u_1', 'u_2'],
        },
        pending_proposal_count: 2,
        pending_proposals_by_category: { configure: 1, respond: 1 },
      })
    );

    expect(row).toEqual({
      id: 'conv-1',
      agentId: 'agent-1',
      title: 'Suspicious PowerShell on host-7',
      description: 'Encoded command ran on host-7',
      status: 'open',
      metadataStatus: 'open',
      severity: 'high',
      pendingProposals: [
        { category: 'respond', label: 'Respond', count: 1 },
        { category: 'configure', label: 'Configure', count: 1 },
      ],
      pendingProposalCount: 2,
      createdAt: '2026-06-01T10:00:00.000Z',
      updatedAt: '2026-06-02T10:00:00.000Z',
      assignees: ['u_1', 'u_2'],
      entities: [],
      runStatus: undefined,
      isAwaitingFirstResult: false,
    });
  });

  it('marks an open investigation a worker is running for as investigating', () => {
    expect(toInvestigationRow(createInvestigation({ in_progress: true })).runStatus).toBe(
      'investigating'
    );
    expect(
      toInvestigationRow(createInvestigation({ in_progress: false })).runStatus
    ).toBeUndefined();
  });

  it.each(['failed', 'incomplete'] as const)('carries a run that ended %s', (runStatus) => {
    expect(toInvestigationRow(createInvestigation({ run_status: runStatus })).runStatus).toBe(
      runStatus
    );
  });

  it('reads a running investigation as investigating, whatever an earlier run ended as', () => {
    expect(
      toInvestigationRow(createInvestigation({ in_progress: true, run_status: 'failed' })).runStatus
    ).toBe('investigating');
  });

  it('has no run status for a closed investigation', () => {
    expect(
      toInvestigationRow(
        createInvestigation({
          metadata: { status: 'closed' },
          in_progress: true,
          run_status: 'failed',
        })
      ).runStatus
    ).toBeUndefined();
  });

  it('lists the impacted entities by name, or id without one, each once', () => {
    const row = toInvestigationRow(
      createInvestigation({
        impact: {
          created_at: '2026-06-01T10:00:00.000Z',
          entities: [
            { id: 'e-1', name: 'host-7' },
            { id: 'e-2' },
            { id: 'e-3', name: ' host-7 ' },
            { id: 'e-4', name: '  ' },
          ],
        },
      })
    );

    expect(row.entities).toEqual(['host-7', 'e-2', 'e-4']);
  });

  it('has no entities without an impact', () => {
    expect(toInvestigationRow(createInvestigation()).entities).toEqual([]);
  });

  it('has no description without a summary', () => {
    expect(toInvestigationRow(createInvestigation()).description).toBeUndefined();
    expect(
      toInvestigationRow(createInvestigation({ metadata: { status: 'open', summary: '  ' } }))
        .description
    ).toBeUndefined();
  });

  it.each([
    ['running with nothing yet', { in_progress: true, metadata: { status: 'open' } }, true],
    [
      'running with no proposals counted',
      { in_progress: true, pending_proposal_count: 0, metadata: { status: 'open' } },
      true,
    ],
    [
      'running with a summary',
      { in_progress: true, metadata: { status: 'open', summary: 'Found it' } },
      false,
    ],
    [
      'running with a pending proposal',
      { in_progress: true, pending_proposal_count: 1, metadata: { status: 'open' } },
      false,
    ],
    ['not running', { in_progress: false, metadata: { status: 'open' } }, false],
  ] as const)('awaits a first result when %s: %j -> %s', (_name, overrides, expected) => {
    expect(toInvestigationRow(createInvestigation(overrides)).isAwaitingFirstResult).toBe(expected);
  });

  it('keeps the stored status open for an in-progress investigation', () => {
    const row = toInvestigationRow(createInvestigation({ in_progress: true }));

    expect(row.status).toBe('in_progress');
    expect(row.metadataStatus).toBe('open');
  });

  it('has no description, severity, assignees or proposals when the API sends none', () => {
    const row = toInvestigationRow(createInvestigation());

    expect(row.description).toBeUndefined();
    expect(row.severity).toBeUndefined();
    expect(row.assignees).toEqual([]);
    expect(row.pendingProposals).toEqual([]);
    expect(row.pendingProposalCount).toBeUndefined();
  });

  it('falls back to the first subject summary while the title is pending', () => {
    const row = toInvestigationRow(
      createInvestigation({
        title: 'New conversation',
        title_pending: true,
        subjects: [
          { type: 'alert', id: 'a1', created_at: '2026-06-01T10:00:00.000Z' },
          {
            type: 'alert',
            id: 'a2',
            summary: 'Malware alert on host-7',
            created_at: '2026-06-01T10:00:00.000Z',
          },
        ],
      })
    );

    expect(row.title).toBe('Malware alert on host-7');
  });

  it('falls back to a placeholder when there is no title and no subject summary', () => {
    expect(toInvestigationRow(createInvestigation({ title: ' ', title_pending: true })).title).toBe(
      'Untitled investigation'
    );
  });
});

describe('toCloseModalInvestigation', () => {
  it('addresses the conversation the row is', () => {
    const investigation = toCloseModalInvestigation(
      toInvestigationRow(createInvestigation({ pending_proposal_count: 3 }))
    );

    expect(investigation).toMatchObject({
      id: 'conv-1',
      conversationId: 'conv-1',
      template_id: 'investigation',
      conversationStatus: 'open',
      pendingProposalCount: 3,
    });
  });
});
