/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, screen, within } from '@testing-library/react';
import {
  alertRef,
  evidenceNode,
  investigationNode,
  recordedInvestigationNode,
} from '../graph/__fixtures__/trail_fixtures';
import { renderWithProviders } from '../graph/__fixtures__/render_with_providers';
import { useTrailLinks } from '../graph/use_trail_links';
import type { ExplanationGroup } from './trail_explanation';
import { TrailSummaryGroup } from './trail_summary_group';
import { SUMMARY_MEANING_TEXT } from './translations';

jest.mock('../graph/use_trail_links');

const mockUseTrailLinks = useTrailLinks as jest.Mock;
const getNodeHref = jest.fn();
const getAlertsHref = jest.fn();

const FUTURE = '2026-12-01T12:00:00.000Z';

const makeGroup = (overrides: Partial<ExplanationGroup> = {}): ExplanationGroup => ({
  groupId: 'g1',
  isFocus: false,
  verdict: 'false_positive',
  alertCount: 2,
  alerts: [
    alertRef('a1', 'false_positive', { confidence: 0.92 }),
    alertRef('a2', 'false_positive', { confidence: 0.95 }),
  ],
  confidenceMin: 0.92,
  confidenceMax: 0.95,
  floor: 0.5,
  reasons: ['Known admin tool', 'Matches a maintenance window'],
  rationale: 'Short rationale.',
  rationaleAlertId: 'a1',
  confidencesDiffer: false,
  mode: 'mint',
  meaning: { kind: 'awaiting_decision', expiresAt: FUTURE },
  proposal: {
    proposalStatus: 'pending',
    category: 'false_positive',
    expiresAt: FUTURE,
    action: 'close_alerts_as_false_positive',
    alertCount: 2,
  },
  investigation: { nodeId: 'investigation:inv-1', conversationId: 'inv-1', status: 'open' },
  evidenceAlertIds: ['a1', 'a2'],
  unavailable: [],
  notRecorded: [],
  ...overrides,
});

const renderGroup = (
  group: ExplanationGroup,
  props: Partial<React.ComponentProps<typeof TrailSummaryGroup>> = {}
) =>
  renderWithProviders(
    <TrailSummaryGroup
      group={group}
      index={0}
      floor={0.5}
      investigationNode={investigationNode('inv-1')}
      {...props}
    />
  );

const getGroup = () => screen.getByTestId('trailSummaryGroup-0');

beforeEach(() => {
  jest.clearAllMocks();
  getNodeHref.mockReturnValue(undefined);
  getAlertsHref.mockReturnValue(undefined);
  mockUseTrailLinks.mockReturnValue({ getNodeHref, getAlertsHref });
});

describe('TrailSummaryGroup', () => {
  describe('headline', () => {
    it('names the verdict, the confidence and the floor it is compared to', () => {
      renderGroup(makeGroup({ confidenceMin: 0.92, confidenceMax: 0.92 }));

      expect(screen.getByTestId('trailSummaryHeadline-0')).toHaveTextContent(
        'False positive at 0.92, above the 0.50 floor'
      );
    });

    it('shows the range when the confidences differ, compared by the lowest one', () => {
      renderGroup(makeGroup());

      expect(screen.getByTestId('trailSummaryHeadline-0')).toHaveTextContent(
        'False positive at 0.92–0.95, above the 0.50 floor'
      );
    });

    it('says below the floor when the lowest confidence is under it', () => {
      renderGroup(
        makeGroup({
          confidenceMin: 0.4,
          confidenceMax: 0.4,
          meaning: { kind: 'below_floor' },
          proposal: undefined,
        })
      );

      expect(screen.getByTestId('trailSummaryHeadline-0')).toHaveTextContent(
        'False positive at 0.40, below the 0.50 floor'
      );
    });

    it('shows no confidence when the group was not compared to a floor', () => {
      renderGroup(
        makeGroup({
          verdict: 'true_positive',
          floor: undefined,
          meaning: { kind: 'not_a_false_positive' },
          proposal: undefined,
        })
      );

      const headline = screen.getByTestId('trailSummaryHeadline-0');
      expect(headline).toHaveTextContent('True positive');
      expect(headline).not.toHaveTextContent(/\d/);
    });

    it('shows no confidence when the group has none', () => {
      renderGroup(makeGroup({ confidenceMin: undefined, confidenceMax: undefined }));

      const headline = screen.getByTestId('trailSummaryHeadline-0');
      expect(headline).toHaveTextContent('False positive');
      expect(headline).not.toHaveTextContent(/\d/);
    });
  });

  describe('what it means', () => {
    it('reads a pending proposal as awaiting a decision, with its expiry and no decided wording', () => {
      renderGroup(makeGroup());

      const meaning = screen.getByTestId('trailSummaryMeaning-0');
      expect(meaning).toHaveTextContent('Awaiting a decision');
      expect(meaning).toHaveTextContent(/expires .*Dec.*2026/);
      expect(getGroup()).not.toHaveTextContent(/closed|dismissed|rejected/i);
    });

    it('names the confidence and the floor of a group below the floor, and shows no proposal', () => {
      renderGroup(
        makeGroup({
          confidenceMin: 0.4,
          confidenceMax: 0.4,
          meaning: { kind: 'below_floor' },
          proposal: undefined,
        })
      );

      const meaning = screen.getByTestId('trailSummaryMeaning-0');
      expect(meaning).toHaveTextContent('No proposal');
      expect(meaning).toHaveTextContent('0.40');
      expect(meaning).toHaveTextContent('0.50');
      expect(screen.queryByTestId('trailSummaryProposal-0')).not.toBeInTheDocument();
    });

    it('does not print half a comparison when the group has no floor', () => {
      renderGroup(
        makeGroup({ floor: undefined, meaning: { kind: 'below_floor' }, proposal: undefined })
      );

      expect(screen.getByTestId('trailSummaryMeaning-0')).not.toHaveTextContent(/\d/);
    });

    it('says a proposal past its expiry has no decision recorded', () => {
      renderGroup(makeGroup({ meaning: { kind: 'awaiting_expired', expiresAt: FUTURE } }));

      const meaning = screen.getByTestId('trailSummaryMeaning-0');
      expect(meaning).toHaveTextContent('past its expiry time');
      expect(meaning).not.toHaveTextContent('Awaiting a decision');
    });

    it.each([
      ['proposal_pending_creation', 'no proposal record exists yet'],
      ['executing', 'The proposed action is running.'],
      ['superseded', 'replaced by a newer revision'],
      ['not_a_false_positive', 'Not a false positive'],
      ['in_progress', 'has not reached a result'],
      ['closed_as_false_positive', 'closed as false positives'],
      ['dismissed', 'The proposal was dismissed'],
      ['rejected', 'The proposal was rejected'],
      ['expired', 'expired without a decision'],
      ['action_failed', 'The proposed action failed'],
      ['no_action', 'No action was taken'],
      ['triage_failed', 'Triage failed'],
    ])('words the %s kind', (kind, text) => {
      renderGroup(makeGroup({ meaning: { kind } }));

      expect(screen.getByTestId('trailSummaryMeaning-0')).toHaveTextContent(text);
    });

    it('words a close with the known action as the alerts being closed as false positives', () => {
      renderGroup(makeGroup({ meaning: { kind: 'closed_as_false_positive' } }));

      expect(screen.getByTestId('trailSummaryMeaning-0')).toHaveTextContent(
        'The alerts were closed as false positives.'
      );
    });

    it('words a close with an unknown action as the action completing, never as a close', () => {
      renderGroup(
        makeGroup({
          meaning: { kind: 'closed_as_false_positive' },
          proposal: {
            proposalStatus: 'completed',
            action: 'unknown',
            alertCount: 2,
          },
        })
      );

      const meaning = screen.getByTestId('trailSummaryMeaning-0');
      expect(meaning).toHaveTextContent('The proposed action completed.');
      expect(meaning).not.toHaveTextContent('closed as false positives');
    });

    it('words an unavailable result with the copy of its reason code', () => {
      renderGroup(
        makeGroup({
          meaning: { kind: 'unavailable', reason: 'proposals_unreadable' },
          proposal: undefined,
        })
      );

      expect(screen.getByTestId('trailSummaryMeaning-0')).toHaveTextContent(
        'The proposals could not be read'
      );
    });

    it('shows an unknown reason code as it is', () => {
      renderGroup(
        makeGroup({
          meaning: { kind: 'unavailable', reason: 'some_new_reason' },
          proposal: undefined,
        })
      );

      expect(screen.getByTestId('trailSummaryMeaning-0')).toHaveTextContent('some_new_reason');
    });

    it('shows the raw value of an unrecognized status next to the reason, as the graph does', () => {
      renderGroup(
        makeGroup({
          meaning: {
            kind: 'unavailable',
            reason: 'unrecognized_proposal_status',
            detail: 'foo',
          },
          proposal: undefined,
        })
      );

      expect(screen.getByTestId('trailSummaryMeaning-0')).toHaveTextContent(
        'Unrecognized proposal status "foo"'
      );
    });

    it('words an unrecognized status without its value when there is none', () => {
      renderGroup(
        makeGroup({
          meaning: { kind: 'unavailable', reason: 'unrecognized_proposal_status' },
          proposal: undefined,
        })
      );

      const meaning = screen.getByTestId('trailSummaryMeaning-0');
      expect(meaning).toHaveTextContent('Unrecognized proposal status.');
      expect(meaning).not.toHaveTextContent('"');
    });

    it('says so when an unavailable result has no reason', () => {
      renderGroup(makeGroup({ meaning: { kind: 'unavailable' }, proposal: undefined }));

      expect(screen.getByTestId('trailSummaryMeaning-0')).toHaveTextContent(
        'cannot be told from the recorded trail'
      );
    });

    it('shows an unknown kind, verdict and action as the raw value without throwing', () => {
      renderGroup(
        makeGroup({
          verdict: 'verdict_from_the_future',
          meaning: { kind: 'something_new' },
          proposal: {
            proposalStatus: 'pending',
            category: 'category_from_the_future',
            action: 'unknown',
            alertCount: 2,
          },
        })
      );

      expect(screen.getByTestId('trailSummaryMeaning-0')).toHaveTextContent('something_new');
      expect(screen.getByTestId('trailSummaryHeadline-0')).toHaveTextContent(
        'verdict_from_the_future'
      );
      expect(screen.getByTestId('trailSummaryProposal-0')).toHaveTextContent(
        'category_from_the_future'
      );
    });

    describe.each([['awaiting_decision'], ['awaiting_expired']])(
      'the mint and join line while the group is %s',
      (kind) => {
        it('says a new proposal is opened for a mint', () => {
          renderGroup(makeGroup({ mode: 'mint', meaning: { kind } }));

          expect(screen.getByTestId('trailSummaryMode-0')).toHaveTextContent(
            'A new proposal is opened for this group.'
          );
        });

        it('says the group joins an open proposal for a join', () => {
          renderGroup(makeGroup({ mode: 'join', meaning: { kind } }));

          expect(screen.getByTestId('trailSummaryMode-0')).toHaveTextContent(
            'This group joins a proposal that is already open.'
          );
        });
      }
    );

    it.each([
      ['executing'],
      ['superseded'],
      ['closed_as_false_positive'],
      ['dismissed'],
      ['rejected'],
      ['expired'],
      ['action_failed'],
      ['proposal_pending_creation'],
    ])('does not say how the proposal was opened once the group is %s', (kind) => {
      const { unmount } = renderGroup(makeGroup({ mode: 'mint', meaning: { kind } }));
      expect(screen.queryByTestId('trailSummaryMode-0')).not.toBeInTheDocument();
      expect(getGroup()).not.toHaveTextContent('A new proposal is opened for this group.');
      unmount();

      renderGroup(makeGroup({ mode: 'join', meaning: { kind } }));
      expect(screen.queryByTestId('trailSummaryMode-0')).not.toBeInTheDocument();
      expect(getGroup()).not.toHaveTextContent('This group joins a proposal that is already open.');
    });
  });

  describe('the proposal', () => {
    it('words the known action, the category and the number of alerts it covers', () => {
      renderGroup(
        makeGroup({
          proposal: {
            proposalStatus: 'pending',
            category: 'false_positive',
            action: 'close_alerts_as_false_positive',
            alertCount: 3,
          },
        })
      );

      const proposal = screen.getByTestId('trailSummaryProposal-0');
      expect(proposal).toHaveTextContent('close the alerts as false positives');
      expect(proposal).toHaveTextContent('false_positive');
      expect(proposal).toHaveTextContent('covers 3 alerts');
    });

    it('calls an action it does not know "an action"', () => {
      renderGroup(
        makeGroup({
          proposal: {
            proposalStatus: 'pending',
            category: 'false_positive',
            action: 'unknown',
            alertCount: 2,
          },
        })
      );

      const proposal = screen.getByTestId('trailSummaryProposal-0');
      expect(proposal).toHaveTextContent('Proposed action: an action.');
      expect(proposal).not.toHaveTextContent(/close/i);
    });

    it.each(Object.keys(SUMMARY_MEANING_TEXT))('never says who decided, in the %s text', (kind) => {
      renderGroup(makeGroup({ meaning: { kind } }));

      expect(getGroup()).not.toHaveTextContent(
        /\b(approved|analyst|user)\b|\b(approved|closed|decided|dismissed|rejected|reviewed) by\b/i
      );
    });
  });

  describe('why', () => {
    it('lists the reasons and the rationale', () => {
      renderGroup(makeGroup());

      expect(screen.getByTestId('trailSummaryReasons-0')).toHaveTextContent('Known admin tool');
      expect(screen.getByTestId('trailSummaryReasons-0')).toHaveTextContent(
        'Matches a maintenance window'
      );
      expect(screen.getByTestId('trailSummaryRationale-0')).toHaveTextContent('Short rationale.');
    });

    it('leaves the section out when there is nothing to say', () => {
      renderGroup(makeGroup({ reasons: [], rationale: undefined }));

      expect(screen.queryByTestId('trailSummaryWhy-0')).not.toBeInTheDocument();
    });

    it('lets a long rationale be expanded and collapsed', () => {
      renderGroup(makeGroup({ rationale: 'A long rationale. '.repeat(20) }));

      const toggle = screen.getByTestId('trailSummaryRationaleToggle-0');
      expect(toggle).toHaveTextContent('Show full rationale');
      fireEvent.click(toggle);
      expect(toggle).toHaveTextContent('Show less');
    });

    it('ties the rationale toggle to the rationale text it expands', () => {
      renderGroup(makeGroup({ rationale: 'A long rationale. '.repeat(20) }));

      const rationale = screen.getByTestId('trailSummaryRationale-0');
      expect(rationale.id).not.toBe('');
      expect(screen.getByTestId('trailSummaryRationaleToggle-0')).toHaveAttribute(
        'aria-controls',
        rationale.id
      );
    });

    it('names the alert the rationale belongs to when the group has several alerts', () => {
      renderGroup(makeGroup({ rationaleAlertId: 'abcdefgh1234567890' }));

      expect(screen.getByTestId('trailSummaryRationaleLabel-0')).toHaveTextContent(
        'Rationale for alert abcdefgh…'
      );
      expect(screen.getByTestId('trailSummaryWhy-0')).toHaveTextContent('Why');
    });

    it('keeps the plain Why for a group of one alert', () => {
      renderGroup(
        makeGroup({
          alertCount: 1,
          alerts: [alertRef('a1', 'false_positive', { confidence: 0.92 })],
        })
      );

      expect(screen.queryByTestId('trailSummaryRationaleLabel-0')).not.toBeInTheDocument();
      expect(screen.getByTestId('trailSummaryWhy-0')).toHaveTextContent('Why');
      expect(screen.getByTestId('trailSummaryRationale-0')).toHaveTextContent('Short rationale.');
    });

    it('offers no toggle for a short rationale', () => {
      renderGroup(makeGroup());

      expect(screen.queryByTestId('trailSummaryRationaleToggle-0')).not.toBeInTheDocument();
    });

    it('says when the alerts of the group have different confidences', () => {
      renderGroup(makeGroup({ confidencesDiffer: true }));

      expect(screen.getByTestId('trailSummaryConfidencesDiffer-0')).toHaveTextContent(
        'The alerts in this group have different confidences.'
      );
    });

    it('does not say so when the confidences are the same', () => {
      renderGroup(makeGroup({ confidencesDiffer: false }));

      expect(screen.queryByTestId('trailSummaryConfidencesDiffer-0')).not.toBeInTheDocument();
    });
  });

  describe('focus and alerts with no verdict', () => {
    it('marks the focus group', () => {
      renderGroup(makeGroup({ isFocus: true }));

      expect(within(getGroup()).getByTestId('trailSummaryFocus-0')).toHaveTextContent(
        'Focus alert'
      );
    });

    it('carries no marker otherwise', () => {
      renderGroup(makeGroup());

      expect(screen.queryByTestId('trailSummaryFocus-0')).not.toBeInTheDocument();
    });

    it('words a group of alerts that got no verdict, with no alert list', () => {
      renderGroup(
        makeGroup({
          verdict: 'no_verdict',
          alertCount: 3,
          alerts: [],
          confidenceMin: undefined,
          confidenceMax: undefined,
          floor: undefined,
          reasons: [],
          rationale: undefined,
          meaning: { kind: 'triage_failed' },
          proposal: undefined,
          investigation: undefined,
        })
      );

      expect(screen.getByTestId('trailSummaryHeadline-0')).toHaveTextContent('No verdict');
      expect(getGroup()).toHaveTextContent('3 alerts');
      expect(screen.getByTestId('trailSummaryMeaning-0')).toHaveTextContent('Triage failed');
      expect(screen.queryByTestId('trailSummaryAlertsLink-0')).not.toBeInTheDocument();
    });
  });

  describe('parts that could not be read', () => {
    const investigationUnreadable = {
      nodeId: 'investigation:inv-1',
      hop: 'investigation' as const,
      reason: 'investigation_not_found',
    };
    const proposalUnreadable = {
      nodeId: 'proposal:p1',
      hop: 'proposal' as const,
      reason: 'proposals_unreadable',
    };
    const unavailableMeaning = {
      meaning: { kind: 'unavailable', reason: 'proposals_unreadable' },
      proposal: undefined,
    };

    it('says so outside the details, next to a result it can still word', () => {
      renderGroup(makeGroup({ unavailable: [investigationUnreadable] }));

      const notice = screen.getByTestId('trailSummaryUnavailableNotice-0');
      expect(notice).toHaveTextContent('Some parts of this trail could not be read. See Details.');
      expect(screen.getByTestId('trailSummaryDetails-0')).not.toContainElement(notice);
      expect(screen.getByTestId('trailSummaryMeaning-0')).toHaveTextContent('Awaiting a decision');
    });

    it('says nothing when every part was read', () => {
      renderGroup(makeGroup({ unavailable: [] }));

      expect(screen.queryByTestId('trailSummaryUnavailableNotice-0')).not.toBeInTheDocument();
    });

    it('says nothing extra when the proposal is the only part that was not read, as the result names it', () => {
      renderGroup(makeGroup({ unavailable: [proposalUnreadable], ...unavailableMeaning }));

      expect(screen.queryByTestId('trailSummaryUnavailableNotice-0')).not.toBeInTheDocument();
    });

    it('says so when the proposal and the Investigation were both not read', () => {
      renderGroup(
        makeGroup({
          unavailable: [investigationUnreadable, proposalUnreadable],
          ...unavailableMeaning,
        })
      );

      expect(screen.getByTestId('trailSummaryUnavailableNotice-0')).toBeInTheDocument();
    });

    it('says so when the proposal was not read but the result does not name it', () => {
      renderGroup(
        makeGroup({
          unavailable: [proposalUnreadable],
          meaning: { kind: 'no_action' },
          proposal: undefined,
        })
      );

      expect(screen.getByTestId('trailSummaryUnavailableNotice-0')).toBeInTheDocument();
    });

    it('says nothing about parts the run never recorded', () => {
      renderGroup(
        makeGroup({
          notRecorded: [
            {
              nodeId: 'investigation:none:g1',
              hop: 'investigation',
              reason: 'no_investigation_recorded',
            },
          ],
        })
      );

      expect(screen.queryByTestId('trailSummaryUnavailableNotice-0')).not.toBeInTheDocument();
    });
  });

  describe('details', () => {
    const run = {
      autonomy: 'auto',
      startedAt: '2026-11-22T10:23:09.757Z',
      durationMs: 65_000,
      earlierAttempts: 2,
    };

    it('is collapsed by default', () => {
      renderGroup(makeGroup(), { run });

      const details = screen.getByTestId('trailSummaryDetails-0');
      expect(within(details).getByRole('button', { name: 'Details' })).toHaveAttribute(
        'aria-expanded',
        'false'
      );
    });

    it('holds the floor, autonomy, start time, duration, earlier attempts and unavailable hops', () => {
      renderGroup(
        makeGroup({
          unavailable: [
            {
              nodeId: 'investigation:inv-1',
              hop: 'investigation',
              reason: 'investigation_not_found',
            },
            { nodeId: 'review:r1', hop: 'review', reason: 'a_code_from_the_future' },
            {
              nodeId: 'proposal:p1',
              hop: 'proposal',
              reason: 'unrecognized_proposal_status',
              detail: 'foo',
            },
            { nodeId: 'review:r2', hop: 'review', reason: 'unrecognized_execution_status' },
          ],
        }),
        { run }
      );

      const details = screen.getByTestId('trailSummaryDetails-0');
      fireEvent.click(within(details).getByRole('button', { name: 'Details' }));

      expect(within(details).getByRole('button', { name: 'Details' })).toHaveAttribute(
        'aria-expanded',
        'true'
      );
      expect(screen.getByTestId('trailSummaryDetail-0-floor')).toHaveTextContent('0.50');
      expect(screen.getByTestId('trailSummaryDetail-0-autonomy')).toHaveTextContent('auto');
      expect(screen.getByTestId('trailSummaryDetail-0-started')).toHaveTextContent(/Nov.*2026/);
      expect(screen.getByTestId('trailSummaryDetail-0-duration')).toHaveTextContent('1 min 5 s');
      expect(screen.getByTestId('trailSummaryDetail-0-earlierAttempts')).toHaveTextContent('2');
      const unavailable = screen.getByTestId('trailSummaryUnavailable-0');
      expect(unavailable).toHaveTextContent(
        'The Investigation was not found or you cannot access it'
      );
      expect(unavailable).toHaveTextContent('a_code_from_the_future');
      expect(unavailable).toHaveTextContent('Unrecognized proposal status "foo"');
      expect(unavailable).toHaveTextContent('Unrecognized execution status');
      expect(unavailable).toHaveTextContent('Parts of the trail that could not be read');
      expect(screen.queryByTestId('trailSummaryNotRecorded-0')).not.toBeInTheDocument();
    });

    it('lists what was never recorded apart from what could not be read, each only when there is any', () => {
      const { unmount } = renderGroup(
        makeGroup({
          notRecorded: [
            {
              nodeId: 'investigation:none:g1',
              hop: 'investigation',
              reason: 'no_investigation_recorded',
            },
            { nodeId: 'proposal:none:g1', hop: 'proposal', reason: 'no_proposal_recorded' },
          ],
        })
      );
      fireEvent.click(screen.getByRole('button', { name: 'Details' }));

      const notRecorded = screen.getByTestId('trailSummaryNotRecorded-0');
      expect(notRecorded).toHaveTextContent('Not recorded for this group');
      expect(notRecorded).toHaveTextContent('No Investigation is recorded on the alerts');
      expect(notRecorded).toHaveTextContent('No proposal is recorded on the alerts');
      expect(notRecorded).not.toHaveTextContent('could not be read');
      expect(screen.queryByTestId('trailSummaryUnavailable-0')).not.toBeInTheDocument();
      unmount();

      renderGroup(
        makeGroup({
          unavailable: [
            {
              nodeId: 'investigation:inv-1',
              hop: 'investigation',
              reason: 'investigation_unreadable',
            },
          ],
        })
      );
      fireEvent.click(screen.getByRole('button', { name: 'Details' }));

      expect(screen.getByTestId('trailSummaryUnavailable-0')).toHaveTextContent(
        'Parts of the trail that could not be read'
      );
      expect(screen.queryByTestId('trailSummaryNotRecorded-0')).not.toBeInTheDocument();
    });

    it('groups the digits of the earlier attempts like a number', () => {
      renderGroup(makeGroup(), { run: { earlierAttempts: 1234 } });

      fireEvent.click(screen.getByRole('button', { name: 'Details' }));

      expect(screen.getByTestId('trailSummaryDetail-0-earlierAttempts')).toHaveTextContent('1,234');
    });

    describe('the alert rows', () => {
      const alertRowIds = /^trailSummaryAlert-a\d$/;
      const severalAlerts = makeGroup({
        alertCount: 3,
        alerts: [
          alertRef('a1', 'false_positive', { confidence: 0.92 }),
          alertRef('a2', 'false_positive', { confidence: 0.93 }),
          alertRef('a3', 'false_positive', { confidence: 0.94 }),
        ],
      });

      it('mounts none until the details are opened for the first time', () => {
        renderGroup(severalAlerts, { run });

        expect(screen.queryAllByTestId(alertRowIds)).toHaveLength(0);

        fireEvent.click(screen.getByRole('button', { name: 'Details' }));

        expect(screen.getAllByTestId(alertRowIds)).toHaveLength(3);
      });

      it('links each id to that alert on the Alerts page in a new tab', () => {
        getAlertsHref.mockImplementation((ids: string[]) => `/app/security/alerts?ids=${ids}`);
        renderGroup(severalAlerts, { run });

        fireEvent.click(screen.getByRole('button', { name: 'Details' }));

        const link = within(screen.getByTestId('trailSummaryAlert-a2')).getByTestId('trailAlertId');
        expect(link).toHaveAttribute('href', '/app/security/alerts?ids=a2');
        expect(link).toHaveAttribute('target', '_blank');
      });

      it('keeps them mounted when the details are closed again', () => {
        renderGroup(severalAlerts, { run });
        const button = screen.getByRole('button', { name: 'Details' });

        fireEvent.click(button);
        fireEvent.click(button);

        expect(button).toHaveAttribute('aria-expanded', 'false');
        expect(screen.getAllByTestId(alertRowIds)).toHaveLength(3);
      });
    });

    it('shows a dash for a run value it does not have', () => {
      renderGroup(makeGroup({ floor: undefined }), { floor: undefined, run: {} });

      fireEvent.click(screen.getByRole('button', { name: 'Details' }));

      expect(screen.getByTestId('trailSummaryDetail-0-autonomy')).toHaveTextContent('—');
      expect(screen.getByTestId('trailSummaryDetail-0-floor')).toHaveTextContent('—');
    });

    it('lists the alerts with their confidence next to the run floor', () => {
      renderGroup(makeGroup(), { run });

      fireEvent.click(screen.getByRole('button', { name: 'Details' }));

      expect(screen.getByTestId('trailSummaryAlert-a1')).toHaveTextContent('0.92');
      expect(screen.getByTestId('trailSummaryDetail-0-floor')).toHaveTextContent('0.50');
    });

    it('hides the alert confidences when no floor exists to compare them to', () => {
      renderGroup(makeGroup({ floor: undefined }), { floor: undefined, run });

      fireEvent.click(screen.getByRole('button', { name: 'Details' }));

      expect(screen.getByTestId('trailSummaryAlert-a1')).toBeInTheDocument();
      expect(screen.queryByTestId('trailAlertConfidence')).not.toBeInTheDocument();
    });
  });

  describe('links', () => {
    it('renders the alerts and investigation links when an href is returned', () => {
      getAlertsHref.mockReturnValue('/app/security/alerts?x=1');
      getNodeHref.mockReturnValue('/app/chat/inv-1');
      renderGroup(makeGroup());

      expect(screen.getByTestId('trailSummaryAlertsLink-0')).toHaveAttribute(
        'href',
        '/app/security/alerts?x=1'
      );
      expect(screen.getByTestId('trailSummaryInvestigationLink-0')).toHaveAttribute(
        'href',
        '/app/chat/inv-1'
      );
      expect(getAlertsHref).toHaveBeenCalledWith(['a1', 'a2']);
      expect(getNodeHref).toHaveBeenCalledWith(expect.objectContaining({ type: 'investigation' }));
    });

    it('renders no link when no href is returned', () => {
      renderGroup(makeGroup());

      expect(screen.queryByTestId('trailSummaryAlertsLink-0')).not.toBeInTheDocument();
      expect(screen.queryByTestId('trailSummaryInvestigationLink-0')).not.toBeInTheDocument();
    });

    it('renders no investigation link for a group with no investigation', () => {
      getNodeHref.mockReturnValue('/app/chat/inv-1');
      renderGroup(makeGroup({ investigation: undefined }), { investigationNode: undefined });

      expect(screen.queryByTestId('trailSummaryInvestigationLink-0')).not.toBeInTheDocument();
    });
  });

  describe('evidence considered', () => {
    const okEvidence = () => ({ status: 'ok' as const, details: evidenceNode().details });
    const unavailableEvidence = (reason: string, detail?: string) => ({
      status: 'unavailable' as const,
      reason,
      detail,
    });
    const getAccordionButton = () =>
      within(screen.getByTestId('trailSummaryEvidence-0')).getByRole('button', {
        name: 'Evidence considered',
      });

    it('is a collapsed accordion inside the Why area of the group', () => {
      renderGroup(makeGroup(), { evidence: okEvidence() });

      const area = screen.getByTestId('trailSummaryWhyArea-0');
      expect(within(area).getByTestId('trailSummaryWhy-0')).toBeInTheDocument();
      expect(within(area).getByTestId('trailSummaryEvidence-0')).toBeInTheDocument();
      expect(getAccordionButton()).toHaveAttribute('aria-expanded', 'false');
    });

    it('mounts the facts only after the first opening', () => {
      renderGroup(makeGroup(), { evidence: okEvidence() });

      expect(screen.queryByTestId('evidenceFacts')).not.toBeInTheDocument();
      expect(screen.queryByTestId('evidenceFactsAlert-a1')).not.toBeInTheDocument();

      fireEvent.click(getAccordionButton());

      expect(getAccordionButton()).toHaveAttribute('aria-expanded', 'true');
      expect(screen.getByTestId('evidenceFacts')).toBeInTheDocument();
      expect(screen.getByTestId('evidenceFactsRuleName')).toHaveTextContent('gcp processes');
    });

    it('keeps the facts mounted when it is closed again', () => {
      renderGroup(makeGroup(), { evidence: okEvidence() });

      fireEvent.click(getAccordionButton());
      fireEvent.click(getAccordionButton());

      expect(getAccordionButton()).toHaveAttribute('aria-expanded', 'false');
      expect(screen.getByTestId('evidenceFacts')).toBeInTheDocument();
    });

    it('links each alert id of the evidence to that alert on the Alerts page', () => {
      getAlertsHref.mockImplementation(
        (ids: string[]) => `/app/security/alerts?ids=${ids.join(',')}`
      );
      renderGroup(makeGroup(), { evidence: okEvidence() });

      fireEvent.click(getAccordionButton());

      const link = screen.getByTestId('evidenceFactsAlertId-a1');
      expect(link).toHaveAttribute('href', '/app/security/alerts?ids=a1');
      expect(link).toHaveAttribute('target', '_blank');
      expect(screen.getByTestId('evidenceFactsAlertId-a2')).toHaveAttribute(
        'href',
        '/app/security/alerts?ids=a2'
      );
      expect(getAlertsHref).toHaveBeenCalledWith(['a1']);
    });

    it('shows the alert ids of the evidence as plain text when no Alerts link can be built', () => {
      renderGroup(makeGroup(), { evidence: okEvidence() });

      fireEvent.click(getAccordionButton());

      expect(screen.getByTestId('evidenceFactsAlertId-a1').tagName).not.toBe('A');
      expect(screen.getByTestId('evidenceFactsAlertId-a1')).toHaveTextContent('a1');
    });

    it('picks only the alerts of the group from the node', () => {
      renderGroup(makeGroup({ evidenceAlertIds: ['a2'] }), { evidence: okEvidence() });

      fireEvent.click(getAccordionButton());

      expect(screen.queryByTestId('evidenceFactsAlert-a1')).not.toBeInTheDocument();
      expect(screen.getByTestId('evidenceFactsAlert-a2')).toBeInTheDocument();
    });

    it('is shown when the group has no reasons and no rationale', () => {
      renderGroup(makeGroup({ reasons: [], rationale: undefined }), { evidence: okEvidence() });

      expect(screen.queryByTestId('trailSummaryWhy-0')).not.toBeInTheDocument();
      expect(screen.getByTestId('trailSummaryEvidence-0')).toBeInTheDocument();
    });

    it('is left out when the trail has no evidence node', () => {
      renderGroup(makeGroup());

      expect(screen.queryByTestId('trailSummaryEvidence-0')).not.toBeInTheDocument();
      expect(screen.queryByTestId('trailSummaryEvidenceUnavailable-0')).not.toBeInTheDocument();
      expect(screen.queryByText('Evidence considered')).not.toBeInTheDocument();
    });

    it('says in one line that evidence that could not be read could not be read', () => {
      renderGroup(makeGroup(), { evidence: unavailableEvidence('evidence_unreadable') });

      const line = screen.getByTestId('trailSummaryEvidenceUnavailable-0');
      expect(line).toHaveTextContent('Evidence considered');
      expect(line).toHaveTextContent('The evidence could not be read');
      expect(screen.getByTestId('trailSummaryEvidenceWarning-0')).toBeInTheDocument();
      expect(screen.queryByTestId('trailSummaryEvidence-0')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Evidence considered' })).not.toBeInTheDocument();
    });

    it('words evidence that was not found as one that could not be read', () => {
      renderGroup(makeGroup(), { evidence: unavailableEvidence('evidence_not_found') });

      expect(screen.getByTestId('trailSummaryEvidenceUnavailable-0')).toHaveTextContent(
        'The evidence was not found or you cannot access it'
      );
      expect(screen.getByTestId('trailSummaryEvidenceWarning-0')).toBeInTheDocument();
    });

    it('words evidence that was never recorded neutrally, with no warning', () => {
      renderGroup(makeGroup(), { evidence: unavailableEvidence('evidence_not_recorded') });

      const line = screen.getByTestId('trailSummaryEvidenceUnavailable-0');
      expect(line).toHaveTextContent('No evidence is recorded for this run');
      expect(line).not.toHaveTextContent('could not be read');
      expect(screen.queryByTestId('trailSummaryEvidenceWarning-0')).not.toBeInTheDocument();
      expect(screen.queryByTestId('trailSummaryUnavailableNotice-0')).not.toBeInTheDocument();
    });

    it('shows a reason this UI does not know as it is, as one that could not be read', () => {
      renderGroup(makeGroup(), { evidence: unavailableEvidence('a_code_from_the_future') });

      expect(screen.getByTestId('trailSummaryEvidenceUnavailable-0')).toHaveTextContent(
        'a_code_from_the_future'
      );
      expect(screen.getByTestId('trailSummaryEvidenceWarning-0')).toBeInTheDocument();
    });

    it('does not claim the whole trail was unreadable because the evidence was', () => {
      renderGroup(makeGroup(), { evidence: unavailableEvidence('evidence_unreadable') });

      expect(screen.queryByTestId('trailSummaryUnavailableNotice-0')).not.toBeInTheDocument();
    });
  });

  describe('what the investigation recorded', () => {
    const recordedNode = () => recordedInvestigationNode('inv-1');
    const recordedGroup = (
      overrides: Partial<NonNullable<ExplanationGroup['investigation']>> = {}
    ) =>
      makeGroup({
        investigation: {
          nodeId: 'investigation:inv-1',
          conversationId: 'inv-1',
          status: 'open',
          summary: recordedNode().details.summary,
          updatedAt: '2026-11-30T15:29:39.384Z',
          entityCount: 2,
          eventCount: 4,
          ...overrides,
        },
      });
    const getButton = () =>
      within(screen.getByTestId('trailSummaryInvestigationRecorded-0')).getByRole('button', {
        name: 'What the investigation recorded',
      });

    it('is a collapsed accordion next to the investigation link', () => {
      getNodeHref.mockReturnValue('/app/chat/inv-1');
      renderGroup(recordedGroup(), { investigationNode: recordedNode() });

      expect(getButton()).toHaveAttribute('aria-expanded', 'false');
      expect(screen.getByTestId('trailSummaryInvestigationLink-0')).toBeInTheDocument();
    });

    it('mounts the facts only after the first opening, and keeps them when closed again', () => {
      renderGroup(recordedGroup(), { investigationNode: recordedNode() });
      expect(screen.queryByTestId('investigationFacts')).not.toBeInTheDocument();
      expect(screen.queryByTestId('investigationFactsSummaryText')).not.toBeInTheDocument();

      fireEvent.click(getButton());
      expect(screen.getByTestId('investigationFacts')).toBeInTheDocument();

      fireEvent.click(getButton());
      expect(getButton()).toHaveAttribute('aria-expanded', 'false');
      expect(screen.getByTestId('investigationFacts')).toBeInTheDocument();
    });

    it('shows the labelled summary, the entities, how many events and the chat link, but no event list', () => {
      getNodeHref.mockReturnValue('/app/chat/inv-1');
      renderGroup(recordedGroup(), { investigationNode: recordedNode() });

      fireEvent.click(getButton());

      expect(screen.getByTestId('investigationFactsSummaryLabel')).toHaveTextContent(
        'Written by a model and updated as notes are added'
      );
      expect(screen.getByTestId('investigationFactsSummaryText')).toHaveTextContent(
        'The `gcp processes` alerts matched a routine health check'
      );
      expect(screen.getByTestId('investigationFactsUpdatedAt')).toHaveTextContent(
        /Conversation last updated/
      );
      expect(screen.getAllByTestId('investigationFactsEntities')).toHaveLength(1);
      expect(
        within(screen.getByTestId('investigationFactsEntities')).getAllByRole('listitem')
      ).toHaveLength(2);
      expect(screen.getByTestId('investigationFactsEventCount')).toHaveTextContent('4 events');
      expect(screen.queryByTestId('investigationFactsActivity')).not.toBeInTheDocument();
      expect(screen.queryByTestId(/^investigationFactsEvent-/)).not.toBeInTheDocument();
      expect(screen.getByTestId('investigationFactsChatLink')).toHaveAttribute(
        'href',
        '/app/chat/inv-1'
      );
    });

    it('has no chat link in the block when the trail cannot build one', () => {
      renderGroup(recordedGroup(), { investigationNode: recordedNode() });

      fireEvent.click(getButton());

      expect(screen.queryByTestId('investigationFactsChatLink')).not.toBeInTheDocument();
    });

    it('is left out for a group with no investigation', () => {
      renderGroup(makeGroup({ investigation: undefined }), { investigationNode: undefined });

      expect(screen.queryByTestId('trailSummaryInvestigationRecorded-0')).not.toBeInTheDocument();
      expect(screen.queryByText('What the investigation recorded')).not.toBeInTheDocument();
    });

    it('is left out for an investigation that recorded nothing', () => {
      renderGroup(
        makeGroup({
          investigation: {
            nodeId: 'investigation:inv-1',
            conversationId: 'inv-1',
            status: 'open',
            entityCount: 0,
            eventCount: 0,
          },
        })
      );

      expect(screen.queryByTestId('trailSummaryInvestigationRecorded-0')).not.toBeInTheDocument();
      expect(
        screen.queryByTestId('trailSummaryInvestigationUnavailable-0')
      ).not.toBeInTheDocument();
      expect(screen.queryByText('What the investigation recorded')).not.toBeInTheDocument();
    });

    it.each<[string, Partial<NonNullable<ExplanationGroup['investigation']>>]>([
      ['a summary', { summary: 'Only a summary.', entityCount: undefined, eventCount: undefined }],
      ['entities', { summary: undefined, entityCount: 1, eventCount: undefined }],
      ['events', { summary: undefined, entityCount: undefined, eventCount: 1 }],
    ])('is shown for an investigation that recorded only %s', (_name, overrides) => {
      renderGroup(recordedGroup(overrides), { investigationNode: recordedNode() });

      expect(screen.getByTestId('trailSummaryInvestigationRecorded-0')).toBeInTheDocument();
    });

    describe('when the details could not be read in full', () => {
      it('says so as a warning, with the stored summary that was read, when the read failed', () => {
        renderGroup(
          recordedGroup({
            entityCount: undefined,
            eventCount: undefined,
            detailsUnavailableReason: 'investigation_details_unreadable',
          }),
          {
            investigationNode: investigationNode('inv-1', {
              summary: 'Stored summary.',
              detailsUnavailableReason: 'investigation_details_unreadable',
            }),
          }
        );

        fireEvent.click(getButton());

        expect(screen.getByTestId('investigationFactsSummaryText')).toHaveTextContent(
          'Stored summary.'
        );
        expect(screen.getByTestId('investigationFactsUnavailable')).toHaveTextContent(
          "The investigation's details could not be read."
        );
        expect(screen.getByTestId('investigationFactsUnavailableWarning')).toBeInTheDocument();
      });

      it('says so neutrally when only the first investigations of a trail were read', () => {
        renderGroup(
          recordedGroup({
            entityCount: undefined,
            eventCount: undefined,
            detailsUnavailableReason: 'investigation_details_not_loaded',
          }),
          {
            investigationNode: investigationNode('inv-1', {
              summary: 'Stored summary.',
              detailsUnavailableReason: 'investigation_details_not_loaded',
            }),
          }
        );

        fireEvent.click(getButton());

        expect(screen.getByTestId('investigationFactsUnavailable')).toHaveTextContent(
          'only the first investigations of a trail are read'
        );
        expect(
          screen.queryByTestId('investigationFactsUnavailableWarning')
        ).not.toBeInTheDocument();
      });

      it('shows the line on its own, not collapsed, when there is nothing else to show', () => {
        renderGroup(
          makeGroup({
            investigation: {
              nodeId: 'investigation:inv-1',
              conversationId: 'inv-1',
              status: 'open',
              detailsUnavailableReason: 'investigation_details_unreadable',
            },
          }),
          {
            investigationNode: investigationNode('inv-1', {
              detailsUnavailableReason: 'investigation_details_unreadable',
            }),
          }
        );

        const line = screen.getByTestId('trailSummaryInvestigationUnavailable-0');
        expect(line).toHaveTextContent("The investigation's details could not be read.");
        expect(screen.queryByTestId('trailSummaryInvestigationRecorded-0')).not.toBeInTheDocument();
      });

      it('words a details line that was not loaded neutrally when it stands alone', () => {
        renderGroup(
          makeGroup({
            investigation: {
              nodeId: 'investigation:inv-1',
              conversationId: 'inv-1',
              status: 'open',
              detailsUnavailableReason: 'investigation_details_not_loaded',
            },
          }),
          {
            investigationNode: investigationNode('inv-1', {
              detailsUnavailableReason: 'investigation_details_not_loaded',
            }),
          }
        );

        expect(screen.getByTestId('trailSummaryInvestigationUnavailable-0')).toBeInTheDocument();
        expect(
          screen.queryByTestId('investigationFactsUnavailableWarning')
        ).not.toBeInTheDocument();
      });

      it('does not raise the notice that a step of the group could not be read', () => {
        renderGroup(
          recordedGroup({ detailsUnavailableReason: 'investigation_details_unreadable' }),
          { investigationNode: recordedNode() }
        );

        expect(screen.queryByTestId('trailSummaryUnavailableNotice-0')).not.toBeInTheDocument();
      });
    });

    it('shows hostile text from the conversation literally', () => {
      const hostile = '<img src=x onerror=alert(1)> [click me](https://evil.example/phish)';
      const { container } = renderGroup(recordedGroup({ summary: hostile }), {
        investigationNode: investigationNode('inv-1', {
          summary: hostile,
          entities: [{ id: 'e1', name: hostile, type: 'host' }],
          activity: { eventCount: 1, events: [] },
        }),
      });

      fireEvent.click(getButton());

      expect(screen.getByTestId('investigationFactsSummaryText')).toHaveTextContent(hostile);
      expect(container.querySelector('img')).toBeNull();
      expect(container.querySelector('a[href*="evil.example"]')).toBeNull();
    });
  });
});
