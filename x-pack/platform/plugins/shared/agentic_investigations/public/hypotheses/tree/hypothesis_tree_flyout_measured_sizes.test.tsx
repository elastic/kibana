/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, render, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { NodeChangeset, type Node, type OnNodesChange } from '@xyflow/react';
import { HYPOTHESIS_TREE_NODE_IDS, type HypothesisTreeInput } from './build_hypothesis_graph';
import {
  HYPOTHESIS_TREE_ESTIMATED_NODE_SIZE,
  HYPOTHESIS_TREE_ROW_GAP,
} from './layout_hypothesis_graph';
import { HypothesisTreeFlyout } from './hypothesis_tree_flyout';

let mockOnNodesChange: OnNodesChange | undefined;

// Replaces the canvas so the test can read node positions and send dimension changes.
jest.mock('@xyflow/react', () => ({
  ...jest.requireActual('@xyflow/react'),
  ReactFlow: ({ nodes, onNodesChange }: { nodes: Node[]; onNodesChange: OnNodesChange }) => {
    mockOnNodesChange = onNodesChange;
    return (
      <>
        {nodes.map(({ id, position }) => (
          <div key={id} data-test-subj={`mockNode-${id}`} data-y={position.y} />
        ))}
      </>
    );
  },
  useReactFlow: () => ({
    fitView: jest.fn(() => Promise.resolve(true)),
    getViewport: () => ({ x: 0, y: 0, zoom: 1 }),
    getZoom: () => 1,
    setCenter: jest.fn(() => Promise.resolve(true)),
  }),
  useViewportStore: (selector: (state: { width: number; height: number }) => unknown) =>
    selector({ width: 800, height: 600 }),
}));

jest.mock('./proposal_decision', () => ({ ProposalDecision: () => null }));

const input: HypothesisTreeInput = {
  id: 'conv-1',
  title: 'Checkout latency spike',
  subjects: [],
  hypotheses: [
    { candidate: 'Bad deploy', confidence: 0.9, status: 'confirmed' },
    { candidate: 'Network', confidence: 0.1, status: 'dismissed' },
  ],
  proposals: [],
  isRunning: false,
};

const getNodeTop = (id: string): number =>
  Number(screen.getByTestId(`mockNode-${id}`).getAttribute('data-y'));

describe('HypothesisTreeFlyout measured node sizes', () => {
  it('moves the next row down when React Flow measures a node taller than estimated', () => {
    render(
      <EuiProvider>
        <I18nProvider>
          <HypothesisTreeFlyout input={input} onClose={jest.fn()} />
        </I18nProvider>
      </EuiProvider>
    );

    expect(getNodeTop(HYPOTHESIS_TREE_NODE_IDS.hypotheses)).toBe(
      HYPOTHESIS_TREE_ESTIMATED_NODE_SIZE.trigger.height + HYPOTHESIS_TREE_ROW_GAP
    );

    const sendNodeChanges = mockOnNodesChange;
    if (!sendNodeChanges) {
      throw new Error('The canvas stand-in never received onNodesChange');
    }
    const measuredTriggerHeight = 300;
    act(() => {
      sendNodeChanges(
        new NodeChangeset([
          {
            id: HYPOTHESIS_TREE_NODE_IDS.trigger,
            type: 'dimensions',
            dimensions: {
              width: HYPOTHESIS_TREE_ESTIMATED_NODE_SIZE.trigger.width,
              height: measuredTriggerHeight,
            },
          },
        ])
      );
    });

    expect(getNodeTop(HYPOTHESIS_TREE_NODE_IDS.hypotheses)).toBe(
      measuredTriggerHeight + HYPOTHESIS_TREE_ROW_GAP
    );
  });
});
