/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import './__fixtures__/react_flow_test_setup';
import React from 'react';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import type { Trail } from '@kbn/alertzero-common';
import { TrailGraph } from './trail_graph';
import { renderWithProviders } from './__fixtures__/render_with_providers';
import { creationTrail, forkedTrail, twoCandidateTrail } from './__fixtures__/trail_fixtures';

// A jsdom canvas has no size to compute a viewport from, so the tests spy on the `fitView` the
// instance exposes and assert on its options.
const mockFitView = jest.fn().mockResolvedValue(true);

jest.mock('@xyflow/react', () => {
  const actual = jest.requireActual('@xyflow/react');
  return {
    ...actual,
    useReactFlow: () => ({ ...actual.useReactFlow(), fitView: mockFitView }),
  };
});

const PIPELINE = [
  'investigation:inv-1',
  'creation:creation-exec-1',
  'proposal:prop-1',
  'review:review-exec-1',
];
const GROUP = ['class:false_positive', 'decision:fp-candidate', 'investigation:inv-1'];
const asOptionNodes = (ids: string[]) => ids.map((id) => ({ id }));
const START = (trail: Trail): string[] => trail.nodes.slice(0, 6).map(({ id }) => id);

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 50)));

const renderGraph = async (trail: Trail) => {
  const utils = renderWithProviders(<TrailGraph trail={trail} />);
  await waitFor(() => expect(mockFitView).toHaveBeenCalled());
  await settle();
  return utils;
};

const getButton = () => screen.getByTestId('alertzeroGraphControlsFocusNext');
const lastFit = () => mockFitView.mock.calls[mockFitView.mock.calls.length - 1][0];

describe('TrailGraph focus targets', () => {
  beforeEach(() => mockFitView.mockClear());

  it("opens on the pipeline of the focus group's proposal in progress, not on the group", async () => {
    await renderGraph(creationTrail('a1'));

    expect(lastFit().nodes).toEqual(asOptionNodes(PIPELINE));
    expect(lastFit().maxZoom).toBe(0.6);
  });

  it('cycles from the proposal to the focus alert group, to the start of the trail, and back', async () => {
    const trail = creationTrail('a1');
    await renderGraph(trail);
    mockFitView.mockClear();
    const announcement = () => screen.getByTestId('alertzeroGraphFocusAnnouncement');

    expect(getButton()).toHaveAttribute('aria-label', 'Focus on next');
    fireEvent.click(getButton());
    expect(lastFit()).toEqual({ duration: 200, nodes: asOptionNodes(GROUP) });
    expect(announcement()).toHaveTextContent("Focused: Opened alert's group, 2 of 3");
    fireEvent.click(getButton());
    expect(lastFit()).toEqual({ duration: 200, nodes: asOptionNodes(START(trail)) });
    expect(START(trail)).toContain('alerts');
    expect(announcement()).toHaveTextContent('Focused: Start of the trail, 3 of 3');
    fireEvent.click(getButton());
    expect(lastFit()).toEqual({ duration: 200, nodes: asOptionNodes(PIPELINE) });
    expect(announcement()).toHaveTextContent('Focused: Proposal awaiting a decision, 1 of 3');
  });

  it('keeps the center on origin control next to the cycle button', async () => {
    await renderGraph(creationTrail('a1'));

    expect(screen.getByTestId('alertzeroGraphControlsCenter')).toBeInTheDocument();
    expect(getButton()).toBeInTheDocument();
  });

  it('names the next target in the tooltip of the button', async () => {
    await renderGraph(creationTrail('a1'));

    fireEvent.mouseOver(getButton());

    expect(await screen.findByText("Opened alert's group, 2 of 3 (Space)")).toBeInTheDocument();
  });

  it('cycles with Space while the graph has the focus', async () => {
    await renderGraph(creationTrail('a1'));
    mockFitView.mockClear();

    fireEvent.keyDown(screen.getByTestId('alertzeroGraphCanvas'), { key: ' ', code: 'Space' });

    expect(lastFit().nodes).toEqual(asOptionNodes(GROUP));
  });

  it('cycles between the focus group and the start of the trail when no proposal is in progress', async () => {
    const trail = twoCandidateTrail('a1');
    await renderGraph(trail);
    mockFitView.mockClear();

    fireEvent.click(getButton());

    expect(lastFit().nodes).toEqual(asOptionNodes(START(trail)));
  });

  it('has no cycle button and no keyboard stop with the start of the trail as its only target', async () => {
    const trail = twoCandidateTrail();
    await renderGraph(trail);

    expect(screen.queryByTestId('alertzeroGraphControlsFocusNext')).toBeNull();
    expect(screen.getByTestId('alertzeroGraphCanvas')).not.toHaveAttribute('tabindex');
    // The initial view is the first-nodes view, as before, and the center control stays.
    expect(lastFit().nodes).toEqual(asOptionNodes(START(trail)));
    expect(screen.getByTestId('alertzeroGraphControlsCenter')).toBeInTheDocument();
  });

  it('opens on the proposal of a trail opened without a focus alert, then offers the start of the trail', async () => {
    const trail = forkedTrail();
    await renderGraph(trail);

    expect(lastFit().nodes).toEqual(
      asOptionNodes(['investigation:inv-1', 'proposal:prop-1', 'review:review-exec-1'])
    );
    mockFitView.mockClear();
    fireEvent.click(getButton());
    expect(lastFit().nodes).toEqual(asOptionNodes(START(trail)));
  });
});
