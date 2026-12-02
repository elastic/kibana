/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, screen, within } from '@testing-library/react';
import type { Trail } from '@kbn/alertzero-common';
import {
  evidenceNode,
  forkedTrail,
  recordedInvestigationNode,
} from '../graph/__fixtures__/trail_fixtures';
import { renderWithProviders } from '../graph/__fixtures__/render_with_providers';
import { useTrailLinks } from '../graph/use_trail_links';
import { TrailSummaryPanel } from './trail_summary_panel';

jest.mock('../graph/use_trail_links');

const mockUseTrailLinks = useTrailLinks as jest.Mock;
const getNodeHref = jest.fn();
const getAlertsHref = jest.fn();

const withBatch = (
  trail: Trail,
  status: Trail['nodes'][number]['status'],
  unavailable: { unavailableReason?: string; unavailableDetail?: string } = {}
): Trail => ({
  ...trail,
  nodes: trail.nodes.map((node) =>
    node.type === 'triage_batch' ? { ...node, status, ...unavailable } : node
  ),
});

/** What the server builds for a batch that is not completed: no decision and no outcome nodes. */
const withoutGroups = (trail: Trail): Trail => ({
  ...trail,
  nodes: trail.nodes.filter(({ type }) => type !== 'triage_decision' && type !== 'outcome'),
});

beforeEach(() => {
  jest.clearAllMocks();
  getNodeHref.mockReturnValue(undefined);
  getAlertsHref.mockReturnValue(undefined);
  mockUseTrailLinks.mockReturnValue({ getNodeHref, getAlertsHref });
});

describe('TrailSummaryPanel', () => {
  it('renders one block per group of the trail', () => {
    renderWithProviders(<TrailSummaryPanel trail={forkedTrail()} />);

    expect(screen.getByTestId('trailSummary')).toBeInTheDocument();
    expect(screen.getByTestId('trailSummaryGroup-0')).toBeInTheDocument();
    expect(screen.getByTestId('trailSummaryGroup-1')).toBeInTheDocument();
    expect(screen.getByTestId('trailSummaryGroup-2')).toBeInTheDocument();
    expect(screen.queryByTestId('trailSummaryGroup-3')).not.toBeInTheDocument();
    expect(screen.getByTestId('trailSummaryDetails-2')).toBeInTheDocument();
  });

  it('leads with the group of the focus alert and marks it', () => {
    // a4 is the true positive, the last group of the graph.
    renderWithProviders(<TrailSummaryPanel trail={forkedTrail('a4')} />);

    const first = screen.getByTestId('trailSummaryGroup-0');
    expect(within(first).getByTestId('trailSummaryHeadline-0')).toHaveTextContent('True positive');
    expect(within(first).getByTestId('trailSummaryFocus-0')).toBeInTheDocument();
    expect(screen.queryByTestId('trailSummaryFocus-1')).not.toBeInTheDocument();
    expect(screen.queryByTestId('trailSummaryFocus-2')).not.toBeInTheDocument();
  });

  it('leads with the group of the proposal it was opened from, and marks no group', () => {
    // The server's focus alert (a4, the true positive) is only the lookup key of the trail.
    renderWithProviders(
      <TrailSummaryPanel trail={forkedTrail('a4')} openedFromProposalId="prop-1" />
    );

    const first = screen.getByTestId('trailSummaryGroup-0');
    expect(within(first).getByTestId('trailSummaryHeadline-0')).toHaveTextContent('False positive');
    expect(screen.queryByTestId(/^trailSummaryFocus-/)).not.toBeInTheDocument();
  });

  it('lets a pinned alert lead instead of the proposal it was opened from', () => {
    renderWithProviders(
      <TrailSummaryPanel
        trail={forkedTrail('a1')}
        pinnedAlertId="a4"
        openedFromProposalId="prop-1"
      />
    );

    const first = screen.getByTestId('trailSummaryGroup-0');
    expect(within(first).getByTestId('trailSummaryHeadline-0')).toHaveTextContent('True positive');
    expect(within(first).getByTestId('trailSummaryFocus-0')).toBeInTheDocument();
  });

  it('marks no group when no group lists the focus alert', () => {
    renderWithProviders(<TrailSummaryPanel trail={forkedTrail('not-in-any-group')} />);

    expect(screen.queryByTestId(/^trailSummaryFocus-/)).not.toBeInTheDocument();
  });

  it('says so when the run is in progress', () => {
    renderWithProviders(<TrailSummaryPanel trail={withBatch(forkedTrail(), 'in_progress')} />);

    expect(screen.getByTestId('trailSummaryInProgress')).toHaveTextContent(
      'This run is still in progress'
    );
    expect(screen.getByTestId('trailSummaryInProgress')).toHaveTextContent(
      'The groups below can change until the run completes.'
    );
    expect(screen.queryByTestId('trailSummaryFailed')).not.toBeInTheDocument();
  });

  it('does not point at groups that do not exist while the run is in progress', () => {
    renderWithProviders(
      <TrailSummaryPanel trail={withoutGroups(withBatch(forkedTrail(), 'in_progress'))} />
    );

    const callout = screen.getByTestId('trailSummaryInProgress');
    expect(callout).toHaveTextContent('Results appear when the run completes.');
    expect(callout).not.toHaveTextContent('groups below');
    expect(screen.queryByTestId('trailSummaryNoGroups')).not.toBeInTheDocument();
  });

  it('says so when the run failed', () => {
    renderWithProviders(<TrailSummaryPanel trail={withBatch(forkedTrail(), 'failed')} />);

    expect(screen.getByTestId('trailSummaryFailed')).toHaveTextContent('This run failed');
    expect(screen.getByTestId('trailSummaryFailed')).toHaveTextContent(
      'The groups below show what was recorded before the run stopped.'
    );
    expect(screen.queryByTestId('trailSummaryInProgress')).not.toBeInTheDocument();
  });

  it('does not point at groups that do not exist when the run failed', () => {
    renderWithProviders(
      <TrailSummaryPanel trail={withoutGroups(withBatch(forkedTrail(), 'failed'))} />
    );

    const callout = screen.getByTestId('trailSummaryFailed');
    expect(callout).toHaveTextContent('No results were recorded before the run stopped.');
    expect(callout).not.toHaveTextContent('groups below');
    expect(screen.queryByTestId('trailSummaryNoGroups')).not.toBeInTheDocument();
  });

  it('says a run that could not be read could not be read, with the reason of its batch', () => {
    renderWithProviders(
      <TrailSummaryPanel
        trail={withoutGroups(
          withBatch(forkedTrail(), 'unavailable', {
            unavailableReason: 'unrecognized_execution_status',
            unavailableDetail: 'weird',
          })
        )}
      />
    );

    const callout = screen.getByTestId('trailSummaryUnavailable');
    expect(callout).toHaveTextContent('This run could not be read');
    expect(callout).toHaveTextContent('Unrecognized execution status "weird"');
    expect(screen.queryByTestId('trailSummaryNoGroups')).not.toBeInTheDocument();
    expect(screen.queryByTestId('trailSummaryInProgress')).not.toBeInTheDocument();
    expect(screen.queryByTestId('trailSummaryFailed')).not.toBeInTheDocument();
  });

  it('shows the reason code of a batch as it is when this UI does not know it', () => {
    renderWithProviders(
      <TrailSummaryPanel
        trail={withoutGroups(
          withBatch(forkedTrail(), 'unavailable', { unavailableReason: 'a_code_from_the_future' })
        )}
      />
    );

    expect(screen.getByTestId('trailSummaryUnavailable')).toHaveTextContent(
      'a_code_from_the_future'
    );
  });

  it('reads a batch with a status this UI does not know as unavailable, showing the raw status', () => {
    renderWithProviders(
      <TrailSummaryPanel
        trail={withoutGroups(
          withBatch(forkedTrail(), 'a_status_from_the_future' as Trail['nodes'][number]['status'])
        )}
      />
    );

    const callout = screen.getByTestId('trailSummaryUnavailable');
    expect(callout).toHaveTextContent('This run could not be read');
    expect(callout).toHaveTextContent('Unrecognized execution status "a_status_from_the_future"');
    expect(screen.queryByTestId('trailSummaryNoGroups')).not.toBeInTheDocument();
  });

  it('says a skipped run was skipped, without claiming it recorded no groups', () => {
    renderWithProviders(
      <TrailSummaryPanel trail={withoutGroups(withBatch(forkedTrail(), 'skipped'))} />
    );

    expect(screen.getByTestId('trailSummarySkipped')).toHaveTextContent('This run was skipped.');
    expect(screen.queryByTestId('trailSummaryNoGroups')).not.toBeInTheDocument();
    expect(screen.queryByTestId('trailSummaryUnavailable')).not.toBeInTheDocument();
  });

  it('shows no run line for a run that completed', () => {
    renderWithProviders(<TrailSummaryPanel trail={forkedTrail()} />);

    expect(screen.queryByTestId('trailSummaryInProgress')).not.toBeInTheDocument();
    expect(screen.queryByTestId('trailSummaryFailed')).not.toBeInTheDocument();
    expect(screen.queryByTestId('trailSummaryUnavailable')).not.toBeInTheDocument();
    expect(screen.queryByTestId('trailSummarySkipped')).not.toBeInTheDocument();
  });

  it('says so when the trail has no groups', () => {
    const trail = forkedTrail();
    renderWithProviders(
      <TrailSummaryPanel
        trail={{
          ...trail,
          nodes: trail.nodes.filter(({ type }) => type !== 'triage_decision' && type !== 'outcome'),
        }}
      />
    );

    expect(screen.getByTestId('trailSummaryNoGroups')).toBeInTheDocument();
    expect(screen.queryByTestId('trailSummaryGroup-0')).not.toBeInTheDocument();
  });

  it('shows no rule or run link when no href is returned', () => {
    renderWithProviders(<TrailSummaryPanel trail={forkedTrail()} />);
    expect(screen.queryByTestId('trailSummaryRuleLink')).not.toBeInTheDocument();
    expect(screen.queryByTestId('trailSummaryRunLink')).not.toBeInTheDocument();
  });

  it('looks the rule and run nodes up in the trail for their links', () => {
    getNodeHref.mockImplementation(({ type }: { type: string }) =>
      type === 'detection_rule'
        ? '/app/security/rules/id/rule-1'
        : type === 'triage_batch'
          ? '/app/workflows/run'
          : undefined
    );
    renderWithProviders(<TrailSummaryPanel trail={forkedTrail()} />);

    expect(screen.getByTestId('trailSummaryRuleLink')).toHaveAttribute(
      'href',
      '/app/security/rules/id/rule-1'
    );
    expect(screen.getByTestId('trailSummaryRunLink')).toHaveAttribute('href', '/app/workflows/run');
  });

  it('passes each group the investigation node of its group', () => {
    getNodeHref.mockImplementation(({ type, details }: { type: string; details: object }) =>
      type === 'investigation'
        ? `/app/chat/${(details as { conversationId: string }).conversationId}`
        : undefined
    );
    renderWithProviders(<TrailSummaryPanel trail={forkedTrail()} />);

    expect(
      within(screen.getByTestId('trailSummaryGroup-0')).getByTestId(
        'trailSummaryInvestigationLink-0'
      )
    ).toHaveAttribute('href', '/app/chat/inv-1');
  });

  describe('the evidence of the run', () => {
    const withNode = (node: Trail['nodes'][number]): Trail => {
      const trail = forkedTrail();
      return { ...trail, nodes: [...trail.nodes, node] };
    };

    it('gives each group its own block, with the alerts of that group only', () => {
      renderWithProviders(<TrailSummaryPanel trail={withNode(evidenceNode())} />);

      [0, 1, 2].forEach((index) =>
        expect(screen.getByTestId(`trailSummaryEvidence-${index}`)).toBeInTheDocument()
      );
      // forkedTrail: group 0 is a1 and a2, groups 1 and 2 are a3 and a4, which the node does not hold.
      fireEvent.click(
        within(screen.getByTestId('trailSummaryEvidence-0')).getByRole('button', {
          name: 'Evidence considered',
        })
      );
      expect(screen.getAllByTestId(/^evidenceFactsAlert-/)).toHaveLength(2);
    });

    it('gives no group a block when the trail has no evidence node', () => {
      renderWithProviders(<TrailSummaryPanel trail={forkedTrail()} />);

      expect(screen.queryByTestId(/^trailSummaryEvidence/)).not.toBeInTheDocument();
    });

    it('says in each group that unavailable evidence is unavailable', () => {
      renderWithProviders(
        <TrailSummaryPanel
          trail={withNode(
            evidenceNode({
              status: 'unavailable',
              unavailableReason: 'evidence_not_recorded',
              details: { alerts: [], alertCount: 0 },
            })
          )}
        />
      );

      [0, 1, 2].forEach((index) =>
        expect(screen.getByTestId(`trailSummaryEvidenceUnavailable-${index}`)).toHaveTextContent(
          'No evidence is recorded for this run'
        )
      );
    });
  });

  describe('what the investigations recorded', () => {
    const withInvestigations = (replacements: Array<Trail['nodes'][number]>): Trail => {
      const trail = forkedTrail();
      return {
        ...trail,
        nodes: trail.nodes.map((node) => replacements.find(({ id }) => id === node.id) ?? node),
      };
    };
    const openBlock = (index: number) =>
      fireEvent.click(
        within(screen.getByTestId(`trailSummaryInvestigationRecorded-${index}`)).getByRole(
          'button',
          { name: 'What the investigation recorded' }
        )
      );

    it('gives each group the block of its own investigation', () => {
      renderWithProviders(
        <TrailSummaryPanel
          trail={withInvestigations([
            recordedInvestigationNode('inv-1'),
            recordedInvestigationNode('inv-2', { summary: 'The second one.', entities: [] }),
          ])}
        />
      );

      // forkedTrail: groups 0 and 1 record into inv-1, group 2 into inv-2.
      [0, 1, 2].forEach((index) =>
        expect(screen.getByTestId(`trailSummaryInvestigationRecorded-${index}`)).toBeInTheDocument()
      );
      openBlock(2);
      expect(screen.getByTestId('investigationFactsSummaryText')).toHaveTextContent(
        'The second one.'
      );
    });

    it('gives a group no block when its investigation recorded nothing', () => {
      renderWithProviders(
        <TrailSummaryPanel trail={withInvestigations([recordedInvestigationNode('inv-1')])} />
      );

      expect(screen.getByTestId('trailSummaryInvestigationRecorded-0')).toBeInTheDocument();
      expect(screen.getByTestId('trailSummaryInvestigationRecorded-1')).toBeInTheDocument();
      expect(screen.queryByTestId('trailSummaryInvestigationRecorded-2')).not.toBeInTheDocument();
    });

    it('gives no group a block when the trail recorded nothing', () => {
      renderWithProviders(<TrailSummaryPanel trail={forkedTrail()} />);

      expect(screen.queryByTestId(/^trailSummaryInvestigationRecorded/)).not.toBeInTheDocument();
    });

    it('gives no block for an investigation that is unavailable', () => {
      renderWithProviders(
        <TrailSummaryPanel
          trail={withInvestigations([
            recordedInvestigationNode(
              'inv-1',
              {},
              { status: 'unavailable', unavailableReason: 'investigation_unreadable' }
            ),
          ])}
        />
      );

      expect(screen.queryByTestId('trailSummaryInvestigationRecorded-0')).not.toBeInTheDocument();
    });

    it('links the block to the chat of the investigation', () => {
      getNodeHref.mockImplementation(({ type, details }: { type: string; details: object }) =>
        type === 'investigation'
          ? `/app/chat/${(details as { conversationId: string }).conversationId}`
          : undefined
      );
      renderWithProviders(
        <TrailSummaryPanel trail={withInvestigations([recordedInvestigationNode('inv-1')])} />
      );

      openBlock(0);

      expect(screen.getByTestId('investigationFactsChatLink')).toHaveAttribute(
        'href',
        '/app/chat/inv-1'
      );
    });
  });
});
