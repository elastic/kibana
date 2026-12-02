/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Make sure expect().toHaveStyleRule is using emotion's matchers
import { matchers as emotionMatchers } from '@emotion/jest';

expect.extend(emotionMatchers);

import React from 'react';
import { screen, within } from '@testing-library/react';
import { useEuiTheme } from '@elastic/eui';
import type { EuiThemeComputed } from '@elastic/eui';
import type { TrailNode, TrailNodeStatus } from '@kbn/alertzero-common';
import { TrailAlertGroupCardContent } from './trail_alert_group_card';
import { TrailOriginContext } from './trail_origin_context';
import { TrailNodeCardContent } from './trail_node_card';
import { getTrailNodeDataSize } from './trail_view_model';
import { renderWithProviders } from './__fixtures__/render_with_providers';
import {
  alertRef,
  alertsNode,
  batchNode,
  classificationNode,
  connect,
  creationNode,
  decisionNode,
  investigationNode,
  outcomeNode,
  proposalNode,
  reviewNode,
  ruleNode,
} from './__fixtures__/trail_fixtures';

jest.mock('../../../hooks/use_kibana_time_zone', () => ({ useKibanaTimeZone: () => 'UTC' }));

const CAN_ANIMATE = 'screen and (prefers-reduced-motion: no-preference)';

let theme: EuiThemeComputed;
const ThemeProbe: React.FC = () => {
  ({ euiTheme: theme } = useEuiTheme());
  return null;
};

// The origin ids the view model computes for the fixtures: only the alerts node (id `alerts`).
const DEFAULT_ORIGIN_IDS = ['alerts'];

const renderCard = (node: TrailNode, originIds: string[] = DEFAULT_ORIGIN_IDS) =>
  renderWithProviders(
    <TrailOriginContext.Provider value={new Set(originIds)}>
      <ThemeProbe />
      {node.type === 'classification' || node.type === 'triage_decision' ? (
        <TrailAlertGroupCardContent node={node} />
      ) : (
        <TrailNodeCardContent node={node} />
      )}
    </TrailOriginContext.Provider>
  );

const getCard = (type: string) => screen.getByTestId(`trailNode-${type}`);
const queryOriginRing = () => screen.queryByTestId('trailNode-origin-ring');
const queryPendingRing = () => screen.queryByTestId('trailNode-pending-ring');

const withStatus = <T extends TrailNode>(node: T, status: TrailNodeStatus): T => ({
  ...node,
  status,
});

describe('trail_node_frame', () => {
  describe('structure', () => {
    it('is a 300 px card with a 12 px radius, a thin plain border and a hidden overflow', () => {
      renderCard(batchNode());

      const card = getCard('triage_batch');
      expect(card).toHaveStyleRule('width', '100%');
      expect(card).toHaveStyleRule('border-radius', '12px');
      expect(card).toHaveStyleRule('overflow', 'hidden');
      expect(card).toHaveStyleRule(
        'border',
        `${theme.border.width.thin} solid ${theme.colors.borderBasePlain}`
      );
      expect(card).toHaveStyleRule('background-color', theme.colors.backgroundBasePlain);
      expect(card.parentElement).toHaveStyleRule('width', '300px');
    });

    it('reserves the height that getTrailNodeSize returns for the node', () => {
      const node = batchNode();
      renderCard(node);

      expect(getCard('triage_batch').parentElement).toHaveStyleRule(
        'height',
        `${getTrailNodeDataSize(node).height}px`
      );
    });

    it('has a 60 px header with a 40 px icon box, the title and the status badge', () => {
      renderCard(batchNode());

      const header = screen.getByTestId('trailNodeHeader');
      expect(header).toHaveStyleRule('height', '60px');
      expect(header).toHaveStyleRule('padding', '0 12px');
      expect(header).toHaveStyleRule('gap', '8px');
      const iconBox = within(header).getByTestId('trailNodeIconBox');
      expect(iconBox).toHaveStyleRule('width', '40px');
      expect(iconBox).toHaveStyleRule('height', '40px');
      expect(iconBox).toHaveStyleRule('border-radius', '12px');
      expect(within(header).getByTestId('trailNodeTitle')).toHaveTextContent('Triage run');
      expect(within(header).getByTestId('trailNodeStatus')).toHaveTextContent('Completed');
    });

    it.each<[string, TrailNode, string]>([
      ['alerts', alertsNode(), 'bell'],
      ['triage_batch', batchNode(), 'play'],
      ['classification', classificationNode([alertRef('a1')]), 'shield'],
      ['triage_decision', decisionNode('k', [alertRef('a1')]), 'routeSplit'],
      ['investigation', investigationNode('inv-1'), 'folderOpen'],
      ['proposal', proposalNode('prop-1'), 'flag'],
      ['review', reviewNode('review-1'), 'check'],
      ['proposal_creation', creationNode('creation-1'), 'plusCircle'],
      ['outcome', outcomeNode('k', 'no_action'), 'checkCircleFill'],
    ])('the %s card has the icon %s in its icon box', (type, node, icon) => {
      renderCard(node);

      const iconBox = within(getCard(type)).getByTestId('trailNodeIconBox');
      expect(iconBox.querySelector(`[data-euiicon-type="${icon}"]`)).not.toBeNull();
    });

    it('tints the icon box with the light token of the node color and the icon with the color token', () => {
      renderCard(
        classificationNode([alertRef('a1', 'true_positive')], {
          details: {
            verdict: 'true_positive',
            alertCount: 1,
            alerts: [alertRef('a1', 'true_positive')],
          },
        })
      );

      const iconBox = screen.getByTestId('trailNodeIconBox');
      expect(iconBox).toHaveStyleRule('background-color', theme.colors.backgroundLightDanger);
      // The EUI icon mock of the Jest setup renders its color prop as an attribute.
      expect(iconBox.querySelector('[data-euiicon-type="shield"]')).toHaveAttribute(
        'color',
        theme.colors.danger
      );
    });

    it('tints the proposal creation card with the accent secondary tokens', () => {
      renderCard(creationNode('creation-1'));

      const iconBox = screen.getByTestId('trailNodeIconBox');
      expect(iconBox).toHaveStyleRule(
        'background-color',
        theme.colors.backgroundLightAccentSecondary
      );
      expect(iconBox.querySelector('[data-euiicon-type="plusCircle"]')).toHaveAttribute(
        'color',
        theme.colors.accentSecondary
      );
    });

    it('keeps the card border and background neutral whatever the node color', () => {
      renderCard(outcomeNode('k', 'rejected'));

      const card = getCard('outcome');
      expect(card).toHaveStyleRule('background-color', theme.colors.backgroundBasePlain);
      expect(card).toHaveStyleRule(
        'border',
        `${theme.border.width.thin} solid ${theme.colors.borderBasePlain}`
      );
    });

    it('shows the subtitle under the title when the node has one', () => {
      renderCard(alertsNode());

      expect(screen.getByTestId('trailNodeSubtitle')).toHaveTextContent('4 alerts');
    });

    it('has no subtitle line when the node has none', () => {
      renderCard(batchNode());

      expect(screen.queryByTestId('trailNodeSubtitle')).not.toBeInTheDocument();
    });
  });

  describe('details grid', () => {
    it('is a two-column grid under a top border with 60 px rows', () => {
      renderCard(batchNode());

      const grid = screen.getByTestId('trailNodeDetails');
      expect(grid).toHaveStyleRule('display', 'grid');
      expect(grid).toHaveStyleRule('grid-template-columns', '1fr 1fr');
      expect(grid).toHaveStyleRule('grid-auto-rows', '60px');
      expect(grid).toHaveStyleRule(
        'border-top',
        `${theme.border.width.thin} solid ${theme.colors.borderBasePlain}`
      );
    });

    it('shows a label over a value in each cell, in the order of the node type', () => {
      renderCard(batchNode());

      const cells = within(screen.getByTestId('trailNodeDetails')).getAllByTestId(
        /^trailNodeDetail-/
      );
      expect(cells.map((cell) => cell.getAttribute('data-test-subj'))).toEqual([
        'trailNodeDetail-status',
        'trailNodeDetail-duration',
        'trailNodeDetail-confidenceFloor',
        'trailNodeDetail-autonomy',
      ]);
      const [status, duration, floor, autonomy] = cells.map((cell) => [
        cell.querySelector('strong')?.textContent,
        within(cell).getByTestId('trailNodeDetailValue').textContent,
      ]);
      expect(status).toEqual(['Status', 'Completed']);
      expect(duration).toEqual(['Duration', '1 min 5 s']);
      expect(floor).toEqual(['Confidence floor', '0.85']);
      expect(autonomy).toEqual(['Autonomy', 'auto']);
    });

    it('pads each cell with the medium size and keeps a gap of the extra small size', () => {
      renderCard(batchNode());

      const cell = screen.getByTestId('trailNodeDetail-status');
      expect(cell).toHaveStyleRule('padding', theme.size.m);
      expect(cell).toHaveStyleRule('gap', theme.size.xxs);
    });

    it('shows an em dash for a value that is undefined', () => {
      renderCard(batchNode({ details: { executionId: 'batch-exec-1', workflowId: 'wf-batch' } }));

      ['duration', 'confidenceFloor', 'autonomy'].forEach((key) =>
        expect(
          within(screen.getByTestId(`trailNodeDetail-${key}`)).getByTestId('trailNodeDetailValue')
        ).toHaveTextContent('—')
      );
      expect(
        within(screen.getByTestId('trailNodeDetail-status')).getByTestId('trailNodeDetailValue')
      ).not.toHaveTextContent('—');
    });

    it('shows an em dash for an empty string value', () => {
      renderCard(investigationNode('inv-1', { investigationStatus: '' }));

      expect(
        within(screen.getByTestId('trailNodeDetail-status')).getByTestId('trailNodeDetailValue')
      ).toHaveTextContent('—');
    });

    it('has no grid on a node without detail cells', () => {
      renderCard(classificationNode([alertRef('a1')]));

      expect(screen.queryByTestId('trailNodeDetails')).not.toBeInTheDocument();
    });

    it('lists the notes of a proposal under the grid, one line each', () => {
      renderCard(
        proposalNode('prop-1', {
          details: {
            proposalId: 'prop-1',
            rootProposalId: 'prop-1',
            proposalStatus: 'pending',
            openedByEarlierBatch: true,
            otherAlertCount: 2,
          },
        })
      );

      const notes = within(screen.getByTestId('trailNodeNotes')).getAllByTestId('trailNodeNote');
      expect(notes.map(({ textContent }) => textContent)).toEqual([
        'Opened by an earlier triage run.',
        '2 alerts from other triage runs',
      ]);
    });

    it('has no notes block when there is nothing to note', () => {
      renderCard(batchNode());

      expect(screen.queryByTestId('trailNodeNotes')).not.toBeInTheDocument();
    });
  });

  describe('expiry cell', () => {
    const pendingProposal = (expiresAt: string, proposalStatus = 'pending') =>
      proposalNode('prop-1', {
        details: { proposalId: 'prop-1', rootProposalId: 'prop-1', proposalStatus, expiresAt },
      });
    const getExpires = () => screen.getByTestId('trailNodeDetail-expires');

    it('shows a readable date and time in the Kibana time zone, not the raw ISO string', () => {
      renderCard(pendingProposal('2999-11-21T09:30:00.000Z'));

      const value = within(getExpires()).getByTestId('trailNodeDetailValue');
      expect(value).not.toHaveTextContent('2999-11-21T09:30:00.000Z');
      expect(value.textContent).toMatch(/Nov 21/);
      expect(value.textContent).toMatch(/09:30/);
      // The full value stays available as a native tooltip.
      expect(value).toHaveAttribute('title', '2999-11-21T09:30:00.000Z');
    });

    it('shows the raw value when it is not a date', () => {
      renderCard(pendingProposal('soon'));

      expect(within(getExpires()).getByTestId('trailNodeDetailValue')).toHaveTextContent('soon');
    });

    it('shows a past-expiry hint inside the Expires cell of a pending proposal past its expiry', () => {
      renderCard(pendingProposal('2000-01-01T00:00:00.000Z'));

      const hint = within(getExpires()).getByTestId('trailNodeDetailHint');
      expect(hint).toHaveTextContent('Past expiry');
      expect(hint).toHaveAttribute('title', 'Past its expiry time and still pending.');
      expect(within(getExpires()).getByTestId('trailNodeDetailValue').textContent).toMatch(
        /Jan 01/
      );
    });

    it.each<[string, string, string]>([
      ['not yet expired', '2999-01-01T00:00:00.000Z', 'pending'],
      ['approved', '2000-01-01T00:00:00.000Z', 'approved'],
    ])('shows no hint for a proposal that is %s', (_name, expiresAt, status) => {
      renderCard(pendingProposal(expiresAt, status));

      expect(screen.queryByTestId('trailNodeDetailHint')).not.toBeInTheDocument();
    });

    it('does not add a note line or change the card height when the expiry has passed', () => {
      const { unmount } = renderCard(pendingProposal('2000-01-01T00:00:00.000Z'));
      const pastHeight = getCard('proposal').parentElement;
      expect(pastHeight).toHaveStyleRule(
        'height',
        `${getTrailNodeDataSize(pendingProposal('2000-01-01T00:00:00.000Z')).height}px`
      );
      expect(screen.queryByTestId('trailNodeNotes')).not.toBeInTheDocument();
      const past = pastHeight?.className;
      unmount();

      renderCard(pendingProposal('2999-01-01T00:00:00.000Z'));
      const future = getCard('proposal').parentElement;
      expect(screen.queryByTestId('trailNodeNotes')).not.toBeInTheDocument();
      expect(future).toHaveStyleRule(
        'height',
        `${getTrailNodeDataSize(pendingProposal('2000-01-01T00:00:00.000Z')).height}px`
      );
      expect(future?.className).toBe(past);
    });
  });

  describe('hover and keyboard focus', () => {
    // The entity graph's look: the border turns primary and dashed, at the same width, and the
    // change eases where animation is allowed.
    const FOCUS_TARGETS = ['.react-flow__node:focus-visible', ':has(:focus-visible)'];

    it('has a solid plain border at rest', () => {
      renderCard(batchNode());

      expect(getCard('triage_batch')).toHaveStyleRule(
        'border',
        `${theme.border.width.thin} solid ${theme.colors.borderBasePlain}`
      );
    });

    it('turns the border primary and dashed on hover', () => {
      renderCard(batchNode());

      const card = getCard('triage_batch');
      expect(card).toHaveStyleRule('border-color', theme.colors.primary, { target: ':hover' });
      expect(card).toHaveStyleRule('border-style', 'dashed', { target: ':hover' });
    });

    it('does not change the width of the border on hover, so the layout does not shift', () => {
      renderCard(batchNode());

      const card = getCard('triage_batch');
      expect(card).not.toHaveStyleRule('border-width', expect.anything(), { target: ':hover' });
      expect(card).not.toHaveStyleRule('border', expect.anything(), { target: ':hover' });
      expect(card).toHaveStyleRule('box-sizing', 'border-box');
    });

    it.each(FOCUS_TARGETS)('turns the border primary and dashed on %s', (target) => {
      renderCard(batchNode());

      const card = getCard('triage_batch');
      expect(card).toHaveStyleRule('border-color', theme.colors.primary, { target });
      expect(card).toHaveStyleRule('border-style', 'dashed', { target });
    });

    it('does not use :focus-within, which also matches a mouse focus', () => {
      renderCard(batchNode());

      expect(getCard('triage_batch')).not.toHaveStyleRule('border-style', 'dashed', {
        target: ':focus-within',
      });
    });

    it('eases the border change only where animation is allowed', () => {
      renderCard(batchNode());

      const card = getCard('triage_batch');
      expect(card).toHaveStyleRule(
        'transition',
        expect.stringMatching(/^border-color 0\.2s ease,\s*border-style 0\.2s ease$/),
        { media: CAN_ANIMATE }
      );
      // Outside the media query there is no transition: reduced motion gets the change at once.
      expect(card).not.toHaveStyleRule('transition', expect.anything());
    });

    it.each<[string, TrailNode]>([
      ['a plain card', batchNode()],
      ['an unavailable card', withStatus(proposalNode('prop-1'), 'unavailable')],
      ['an alert group card', classificationNode([alertRef('a1')])],
    ])('gives %s the hover', (_name, node) => {
      renderCard(node);

      const card = screen.getByTestId(`trailNode-${node.type}`);
      expect(card).toHaveStyleRule('border-style', 'dashed', { target: ':hover' });
    });

    it('leaves the origin ring and the pending ring in place, outside the card border', () => {
      renderCard(withStatus(alertsNode(), 'in_progress'));

      const card = getCard('alerts');
      expect(queryOriginRing()).toBeInTheDocument();
      expect(queryPendingRing()).toBeInTheDocument();
      expect(card.contains(queryOriginRing())).toBe(false);
      expect(card.contains(queryPendingRing())).toBe(false);
      // The rings are not hovered by the card rule: they keep their own border colors.
      expect(queryOriginRing()).not.toHaveStyleRule('border-style', 'dashed', { target: ':hover' });
    });
  });

  describe('origin ring', () => {
    it('is drawn on the alerts node', () => {
      renderCard(alertsNode());

      expect(queryOriginRing()).toBeInTheDocument();
    });

    it.each<[string, TrailNode]>([
      ['detection_rule', ruleNode()],
      ['triage_batch', batchNode()],
      ['classification', classificationNode([alertRef('a1')])],
      ['triage_decision', decisionNode('k', [alertRef('a1')])],
      ['investigation', investigationNode('inv-1')],
      ['proposal', proposalNode('prop-1')],
      ['review', reviewNode('review-1')],
      ['proposal_creation', creationNode('creation-1')],
      ['outcome', outcomeNode('k', 'no_action')],
    ])('is not drawn on the %s node', (_type, node) => {
      renderCard(node);

      expect(queryOriginRing()).not.toBeInTheDocument();
    });

    it('is drawn exactly on the nodes whose id is in the origin context', () => {
      const batch = batchNode();
      renderCard(batch, [batch.id]);

      expect(queryOriginRing()).toBeInTheDocument();
    });

    it('is not drawn on an alerts node whose id is not in the origin context', () => {
      renderCard(alertsNode(), []);

      expect(queryOriginRing()).not.toBeInTheDocument();
    });

    it('is not drawn on a node when only other nodes are origins', () => {
      renderCard(alertsNode(), ['some-other-node']);

      expect(queryOriginRing()).not.toBeInTheDocument();
    });

    it('has the geometry of the entity graph origin ring in the primary color', () => {
      renderCard(alertsNode());

      const ring = queryOriginRing();
      expect(ring).toHaveStyleRule('position', 'absolute');
      expect(ring).toHaveStyleRule('inset', `-${theme.size.s}`);
      expect(ring).toHaveStyleRule('border-radius', `calc(12px + ${theme.size.s})`);
      expect(ring).toHaveStyleRule(
        'border',
        `${theme.border.width.thin} solid ${theme.colors.primary}`
      );
      expect(ring).toHaveStyleRule('pointer-events', 'none');
    });

    it('is hidden from assistive technology and does not pulse', () => {
      renderCard(alertsNode());

      const ring = queryOriginRing();
      expect(ring).toHaveAttribute('aria-hidden', 'true');
      expect(ring).not.toHaveStyleRule('animation', expect.anything());
      expect(ring).not.toHaveStyleRule('animation', expect.anything(), { media: CAN_ANIMATE });
    });

    it('is a sibling of the card, outside its hidden overflow', () => {
      renderCard(alertsNode());

      const card = getCard('alerts');
      const ring = queryOriginRing();
      expect(card).toHaveStyleRule('overflow', 'hidden');
      expect(ring?.parentElement).toBe(card.parentElement);
      expect(card.contains(ring)).toBe(false);
      expect(ring?.closest('[data-test-subj="trailNode-alerts"]')).toBeNull();
      expect(ring).not.toHaveStyleRule('overflow', 'hidden');
      expect(card.parentElement).not.toHaveStyleRule('overflow', 'hidden');
    });
  });

  describe('pending ring', () => {
    it.each<TrailNodeStatus>(['in_progress', 'pending_creation'])(
      'is drawn on a node with the status %s',
      (status) => {
        renderCard(withStatus(investigationNode('inv-1'), status));

        expect(queryPendingRing()).toBeInTheDocument();
      }
    );

    it.each<TrailNodeStatus>(['completed', 'unavailable', 'failed', 'skipped'])(
      'is not drawn on a node with the status %s',
      (status) => {
        renderCard(withStatus(investigationNode('inv-1'), status));

        expect(queryPendingRing()).not.toBeInTheDocument();
      }
    );

    it.each<[string, TrailNode]>([
      ['triage_batch', withStatus(batchNode(), 'in_progress')],
      ['proposal', proposalNode('prop-1')],
      ['review', reviewNode('review-1')],
      ['proposal_creation', withStatus(creationNode('creation-1'), 'in_progress')],
      ['outcome', outcomeNode('k', 'awaiting_decision')],
      ['classification', withStatus(classificationNode([alertRef('a1')]), 'in_progress')],
      ['triage_decision', withStatus(decisionNode('k', [alertRef('a1')]), 'in_progress')],
    ])('is drawn on an in-progress %s node', (_type, node) => {
      renderCard(node);

      expect(queryPendingRing()).toBeInTheDocument();
    });

    it('is not drawn on a connector, which pulses its own border', () => {
      const { node } = connect('investigation:inv-1', 'opened', 'proposal:prop-1', 'pending');
      expect(node.status).toBe('in_progress');

      renderCard(node);

      expect(queryPendingRing()).not.toBeInTheDocument();
    });

    it('has the ring geometry in the warning color', () => {
      renderCard(proposalNode('prop-1'));

      const ring = queryPendingRing();
      expect(ring).toHaveStyleRule('position', 'absolute');
      expect(ring).toHaveStyleRule('inset', `-${theme.size.s}`);
      expect(ring).toHaveStyleRule('border-radius', `calc(12px + ${theme.size.s})`);
      expect(ring).toHaveStyleRule(
        'border',
        `${theme.border.width.thin} solid ${theme.colors.warning}`
      );
      expect(ring).toHaveStyleRule('pointer-events', 'none');
      expect(ring).toHaveAttribute('aria-hidden', 'true');
    });

    it('is a sibling of the card, outside its hidden overflow', () => {
      renderCard(proposalNode('prop-1'));

      const card = getCard('proposal');
      const ring = queryPendingRing();
      expect(card).toHaveStyleRule('overflow', 'hidden');
      expect(ring?.parentElement).toBe(card.parentElement);
      expect(card.contains(ring)).toBe(false);
    });

    it('pulses its opacity only where animation is allowed', () => {
      renderCard(proposalNode('prop-1'));

      const ring = queryPendingRing();
      expect(ring).toHaveStyleRule(
        'animation',
        expect.stringMatching(/1\.2s ease-in-out infinite$/),
        {
          media: CAN_ANIMATE,
        }
      );
      // Outside the media query there is no animation: reduced motion gets a static ring.
      expect(ring).not.toHaveStyleRule('animation', expect.anything());
    });

    it('pulses the opacity from 1 to 0.3 and back', () => {
      renderCard(proposalNode('prop-1'));

      const css = Array.from(document.querySelectorAll('style'))
        .map(({ textContent }) => textContent ?? '')
        .join('')
        .replace(/\s+/g, '');

      expect(css).toMatch(
        /@keyframesanimation-[^{]+\{0%,100%\{opacity:1;?\}50%\{opacity:0\.3;?\}\}/
      );
    });
  });

  describe('a node that is an origin and pending', () => {
    const pendingAlerts = withStatus(alertsNode(), 'in_progress');

    it('shows both rings, the pending one outside the origin one so neither hides the other', () => {
      renderCard(pendingAlerts);

      expect(queryOriginRing()).toHaveStyleRule('inset', `-${theme.size.s}`);
      expect(queryPendingRing()).toHaveStyleRule('inset', `-${theme.size.base}`);
      expect(queryPendingRing()).toHaveStyleRule(
        'border-radius',
        `calc(12px + ${theme.size.base})`
      );
      expect(queryOriginRing()?.parentElement).toBe(queryPendingRing()?.parentElement);
    });

    it('keeps the origin ring and the pending ring together', () => {
      renderCard(pendingAlerts);

      expect(queryOriginRing()).toBeInTheDocument();
      expect(queryPendingRing()).toBeInTheDocument();
      expect(queryPendingRing()).toHaveStyleRule(
        'animation',
        expect.stringMatching(/1\.2s ease-in-out infinite$/),
        { media: CAN_ANIMATE }
      );
    });

    it('keeps the pending ring on a proposal that is not an origin', () => {
      renderCard(proposalNode('prop-1'));

      expect(queryPendingRing()).toBeInTheDocument();
      expect(queryOriginRing()).not.toBeInTheDocument();
    });
  });

  describe('no path highlight', () => {
    it.each<[string, TrailNode]>([
      ['alerts', alertsNode()],
      ['proposal', proposalNode('prop-1')],
      ['triage_batch', batchNode()],
    ])('the %s card has a plain border, whatever the origin context holds', (type, node) => {
      renderCard(node, [node.id, 'other']);

      const card = getCard(type);
      expect(card).toHaveStyleRule(
        'border',
        `${theme.border.width.thin} solid ${theme.colors.borderBasePlain}`
      );
      expect(card).not.toHaveStyleRule('box-shadow', expect.anything());
      expect(card).not.toHaveAttribute('data-highlighted');
      expect(card).not.toHaveAttribute('aria-current');
    });
  });

  describe('stacked ghost', () => {
    it('is drawn behind a group card with more than one alert', () => {
      renderCard(classificationNode([alertRef('a1'), alertRef('a2')]));

      const ghost = screen.getByTestId('trailNodeStackedGhost');
      expect(ghost).toHaveAttribute('aria-hidden', 'true');
      expect(ghost).toHaveStyleRule('position', 'absolute');
      expect(ghost).toHaveStyleRule('width', '300px');
      expect(ghost).toHaveStyleRule('height', '60px');
      expect(ghost).toHaveStyleRule('bottom', '-8px');
      expect(ghost).toHaveStyleRule('transform', 'scale(0.95)');
      expect(ghost).toHaveStyleRule('transform-origin', 'center bottom');
      // Behind the card by DOM order: both are positioned, so the later sibling paints on top.
      expect(ghost).not.toHaveStyleRule('z-index', expect.anything());
      expect(ghost).toHaveStyleRule('border-radius', '12px');
      expect(ghost).toHaveStyleRule(
        'border',
        `${theme.border.width.thin} solid ${theme.colors.borderBasePlain}`
      );
      expect(ghost).toHaveStyleRule('background-color', theme.colors.backgroundBasePlain);
      expect(getCard('classification').contains(ghost)).toBe(false);
    });

    it('comes before the card in the DOM, so the card paints over it', () => {
      renderCard(classificationNode([alertRef('a1'), alertRef('a2')]));

      const ghost = screen.getByTestId('trailNodeStackedGhost');
      const card = getCard('classification');
      expect(ghost.parentElement).toBe(card.parentElement);
      expect(ghost.compareDocumentPosition(card)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(card.compareDocumentPosition(ghost)).toBe(Node.DOCUMENT_POSITION_PRECEDING);
    });

    it('is drawn behind a decision card with more than one alert', () => {
      renderCard(decisionNode('k', [alertRef('a1'), alertRef('a2'), alertRef('a3')]));

      expect(screen.getByTestId('trailNodeStackedGhost')).toBeInTheDocument();
    });

    it('is not drawn for a group of one alert', () => {
      renderCard(classificationNode([alertRef('a1')]));

      expect(screen.queryByTestId('trailNodeStackedGhost')).not.toBeInTheDocument();
    });

    it('goes by the alert count of the group, not by the alerts listed', () => {
      renderCard(
        classificationNode([alertRef('a1')], {
          details: { verdict: 'false_positive', alertCount: 7, alerts: [alertRef('a1')] },
        })
      );

      expect(screen.getByTestId('trailNodeStackedGhost')).toBeInTheDocument();
    });

    it.each<[string, TrailNode]>([
      ['alerts', alertsNode()],
      ['investigation', investigationNode('inv-1')],
      ['outcome', outcomeNode('k', 'no_action', 5)],
    ])('is never drawn behind a %s card, whatever its alert count', (_type, node) => {
      renderCard(node);

      expect(screen.queryByTestId('trailNodeStackedGhost')).not.toBeInTheDocument();
    });
  });
});
