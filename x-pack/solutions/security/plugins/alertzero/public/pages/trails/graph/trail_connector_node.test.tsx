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
import { fireEvent, screen } from '@testing-library/react';
import type { NodeProps } from '@xyflow/react';
import type { TrailConnectorKind, TrailNode } from '@kbn/alertzero-common';
import { TrailConnectorNode } from './trail_connector_node';
import { TrailNodesContext } from './trail_nodes_context';
import { renderWithProviders } from './__fixtures__/render_with_providers';
import {
  alertsNode,
  batchNode,
  classificationNode,
  alertRef,
  connect,
} from './__fixtures__/trail_fixtures';

type ConnectorNode = Extract<TrailNode, { type: 'connector' }>;

const CAN_ANIMATE = 'screen and (prefers-reduced-motion: no-preference)';

const renderPill = (
  node: ConnectorNode,
  nodes: TrailNode[] = [alertsNode(), batchNode(), classificationNode([alertRef('a1')])]
) =>
  renderWithProviders(
    <TrailNodesContext.Provider
      value={new Map(nodes.map((trailNode) => [trailNode.id, trailNode]))}
    >
      <TrailConnectorNode {...({ id: node.id, data: node } as unknown as NodeProps)} />
    </TrailNodesContext.Provider>
  );

const withStatus = (status: ConnectorNode['status']): ConnectorNode => ({
  ...connect('alerts', 'triaged_in', 'batch').node,
  status,
});

const getPill = () => screen.getByTestId('trailConnectorPill');

describe('trail_connector_node', () => {
  it('shows the label and exposes it as the accessible name of a group', () => {
    renderPill(connect('alerts', 'triaged_in', 'batch').node);

    expect(screen.getByRole('group', { name: 'Triaged by run' })).toBeInTheDocument();
    expect(screen.getByTestId('trailNode-connector')).toHaveTextContent('Triaged by run');
  });

  it('derives the label from the neighbours of the trail', () => {
    renderPill(connect('batch', 'classified_as', 'class:false_positive').node);

    expect(
      screen.getByRole('group', { name: 'Classified: False positive (0.57–0.93)' })
    ).toBeVisible();
  });

  it.each<[TrailConnectorKind, string, ConnectorNode]>([
    ['execution', 'play', connect('alerts', 'triaged_in', 'batch').node],
    ['verdict', 'shield', connect('batch', 'classified_as', 'class:false_positive').node],
    ['record', 'folderOpen', connect('decision:k', 'recorded_in', 'investigation:i').node],
    ['outcome', 'checkCircleFill', connect('review:r', 'resulted_in', 'outcome:k').node],
    ['detection', 'bell', connect('rule', 'raised', 'alerts').node],
  ])('the %s connector has the badge icon %s', (_kind, icon, node) => {
    renderPill(node);

    expect(getPill().querySelector(`[data-euiicon-type="${icon}"]`)).not.toBeNull();
  });

  it('is a 220 px wide layout box of 72 px holding a 26 px pill', () => {
    renderPill(connect('alerts', 'triaged_in', 'batch').node);

    const box = screen.getByTestId('trailNode-connector');
    expect(box).toHaveStyleRule('width', '220px');
    expect(box).toHaveStyleRule('height', '72px');
    expect(getPill()).toHaveStyleRule('height', '26px');
    expect(getPill()).toHaveStyleRule('border-radius', '9999px');
    expect(getPill()).toHaveStyleRule('padding', '6px 8px');
  });

  describe('status', () => {
    it.each<ConnectorNode['status']>(['completed', 'in_progress', 'skipped'])(
      'sets data-status to %s',
      (status) => {
        renderPill(withStatus(status));

        expect(getPill()).toHaveAttribute('data-status', status);
      }
    );

    it('draws a solid border for a completed connector', () => {
      renderPill(withStatus('completed'));

      expect(getPill()).toHaveStyleRule('border-style', 'solid');
    });

    it('draws a dashed border for a skipped connector', () => {
      renderPill(withStatus('skipped'));

      expect(getPill()).toHaveStyleRule('border-style', 'dashed');
    });

    it('has no hover rule: only the cards turn dashed and primary', () => {
      renderPill(withStatus('completed'));

      expect(getPill()).not.toHaveStyleRule('border-style', expect.anything(), {
        target: ':hover',
      });
      expect(getPill()).not.toHaveStyleRule('border-color', expect.anything(), {
        target: ':hover',
      });
    });

    it('pulses the border of an in progress connector only where animation is allowed', () => {
      renderPill(withStatus('in_progress'));

      expect(getPill()).toHaveStyleRule(
        'animation',
        expect.stringMatching(/1\.2s ease-in-out infinite$/),
        {
          target: '::after',
          media: CAN_ANIMATE,
        }
      );
      // Outside the media query there is no animation: reduced motion gets a static border.
      expect(getPill()).not.toHaveStyleRule('animation', expect.anything(), { target: '::after' });
      expect(getPill()).not.toHaveStyleRule('animation', expect.anything());
    });

    it('pulses the opacity from 1 to 0.4 and back', () => {
      renderPill(withStatus('in_progress'));

      const css = Array.from(document.querySelectorAll('style'))
        .map(({ textContent }) => textContent ?? '')
        .join('')
        .replace(/\s+/g, '');

      expect(css).toMatch(
        /@keyframesanimation-[^{]+\{0%,100%\{opacity:1;?\}50%\{opacity:0\.4;?\}\}/
      );
    });

    it.each<ConnectorNode['status']>(['completed', 'skipped'])(
      'does not animate a %s connector',
      (status) => {
        renderPill(withStatus(status));

        expect(getPill()).not.toHaveStyleRule('animation', expect.anything(), {
          target: '::after',
          media: CAN_ANIMATE,
        });
      }
    );
  });

  it('the pill is non-interactive', () => {
    const { container } = renderPill(connect('alerts', 'triaged_in', 'batch').node);

    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(container.querySelector('[tabindex]')).toBeNull();
    expect(container.querySelector('a, button, input')).toBeNull();
    expect(getPill()).not.toHaveStyleRule('cursor', 'pointer');
    expect(getPill()).not.toHaveStyleRule('cursor', 'pointer', { target: ':hover' });
    expect(getPill()).not.toHaveStyleRule('border-color', expect.anything(), { target: ':hover' });

    const before = container.innerHTML;
    fireEvent.mouseOver(getPill());
    fireEvent.click(getPill());
    expect(container.innerHTML).toBe(before);
  });

  it('an unknown link kind renders its raw value without throwing', () => {
    const { node } = connect('alerts', 'triaged_in', 'batch');
    const unknown = {
      ...node,
      details: { ...node.details, linkKind: 'teleported_to', connectorKind: 'warp' },
    } as unknown as ConnectorNode;

    expect(() => renderPill(unknown)).not.toThrow();
    expect(screen.getByRole('group', { name: 'teleported_to' })).toBeInTheDocument();
  });

  it('renders a missing neighbour as the raw link kind without throwing', () => {
    expect(() =>
      renderPill(connect('batch', 'classified_as', 'class:gone').node, [batchNode()])
    ).not.toThrow();
    expect(screen.getByRole('group', { name: 'classified_as' })).toBeInTheDocument();
  });
});
