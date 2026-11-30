/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import './__fixtures__/react_flow_test_setup';
import React from 'react';
import { screen, waitFor } from '@testing-library/react';
import { TrailGraph } from './trail_graph';
import { renderWithProviders } from './__fixtures__/render_with_providers';
import { creationTrail, forkedTrail } from './__fixtures__/trail_fixtures';

describe('trail_graph', () => {
  it('renders one card per node', async () => {
    const trail = forkedTrail('a1');
    renderWithProviders(<TrailGraph trail={trail} />);

    // The origin and pending rings are decorations of a node with their own test ids.
    const nodeTestId = /^trailNode-(?!(origin|pending)-ring$)/;
    await waitFor(() => expect(screen.getAllByTestId(nodeTestId)).toHaveLength(trail.nodes.length));
    const byType = (type: string) => screen.queryAllByTestId(`trailNode-${type}`).length;
    expect(byType('classification')).toBe(2);
    expect(byType('triage_decision')).toBe(3);
    expect(byType('investigation')).toBe(2);
    expect(byType('detection_rule')).toBe(1);
    expect(byType('alerts')).toBe(1);
    // The candidate group awaits a decision, so only two groups have an outcome node.
    expect(byType('outcome')).toBe(2);
    expect(byType('connector')).toBe(trail.nodes.filter(({ type }) => type === 'connector').length);
    expect(byType('connector')).toBeGreaterThan(0);
    expect(screen.getByTestId('trailGraph')).toBeInTheDocument();
  });

  it('draws the proposal creation run as a card and its created link as a labelled pill', async () => {
    const trail = creationTrail('a1');
    renderWithProviders(<TrailGraph trail={trail} />);

    const nodeTestId = /^trailNode-(?!(origin|pending)-ring$)/;
    await waitFor(() => expect(screen.getAllByTestId(nodeTestId)).toHaveLength(trail.nodes.length));
    expect(screen.getAllByTestId('trailNode-proposal_creation')).toHaveLength(1);
    expect(screen.getByRole('group', { name: 'Created' })).toBeVisible();
    // The origin is still the alerts node alone: the creator run is another actor, not an origin.
    expect(screen.getAllByTestId('trailNode-origin-ring')).toHaveLength(1);
  });

  it('is a named region', () => {
    renderWithProviders(<TrailGraph trail={forkedTrail('a1')} />);

    expect(screen.getByRole('region', { name: 'Trail graph' })).toBe(
      screen.getByTestId('trailGraph')
    );
  });

  describe('the highlight is the origin only', () => {
    const testSubjOf = (element: Element | null): string | null | undefined =>
      element?.getAttribute('data-test-subj');

    it('marks only the alerts node wrapper as highlighted, whichever alert has the focus', async () => {
      for (const focus of [undefined, 'a1', 'a3']) {
        const { container, unmount } = renderWithProviders(
          <TrailGraph trail={forkedTrail(focus)} />
        );

        const wrappers = '[data-test-subj="alertzeroGraphNode"][data-highlighted="true"]';
        await waitFor(() => expect(container.querySelectorAll(wrappers)).not.toHaveLength(0));
        const highlighted = [...container.querySelectorAll(wrappers)].map((wrapper) =>
          testSubjOf(wrapper.querySelector('[data-test-subj^="trailNode-"]'))
        );

        expect(highlighted).toEqual(['trailNode-alerts']);
        unmount();
      }
    });

    it('draws no highlighted card border or current marker on any card', async () => {
      const { container } = renderWithProviders(<TrailGraph trail={forkedTrail('a3')} />);

      await waitFor(() =>
        expect(container.querySelectorAll('[data-test-subj^="trailNode-"]')).not.toHaveLength(0)
      );

      expect(
        container.querySelectorAll('[data-test-subj^="trailNode-"][data-highlighted]')
      ).toHaveLength(0);
      expect(
        container.querySelectorAll('[data-test-subj^="trailNode-"][aria-current]')
      ).toHaveLength(0);
    });

    it('highlights no edge: an edge needs two highlighted nodes', async () => {
      const { container } = renderWithProviders(<TrailGraph trail={forkedTrail('a3')} />);

      await waitFor(() =>
        expect(container.querySelectorAll('[data-edge-state]').length).toBeGreaterThan(0)
      );

      expect(container.querySelectorAll('[data-edge-highlighted="true"]')).toHaveLength(0);
    });

    it('gives the cards an origin context that holds only the alerts node', async () => {
      const trail = forkedTrail('a3');
      renderWithProviders(<TrailGraph trail={trail} />);

      await waitFor(() => expect(screen.getAllByTestId('trailNode-origin-ring')).toHaveLength(1));
      expect(
        screen
          .getByTestId('trailNode-origin-ring')
          .parentElement?.querySelector('[data-test-subj="trailNode-alerts"]')
      ).not.toBeNull();
    });
  });

  it('draws one origin ring on the alerts node and a pending ring on each in-progress card', async () => {
    const trail = forkedTrail('a1');
    renderWithProviders(<TrailGraph trail={trail} />);

    const pendingCards = trail.nodes.filter(
      ({ type, status }) =>
        type !== 'connector' && (status === 'in_progress' || status === 'pending_creation')
    );
    expect(pendingCards.length).toBeGreaterThan(0);
    await waitFor(() =>
      expect(screen.getAllByTestId('trailNode-pending-ring')).toHaveLength(pendingCards.length)
    );
    expect(screen.getAllByTestId('trailNode-origin-ring')).toHaveLength(1);
  });

  it('draws each connector as a labelled pill and no edge labels', async () => {
    const trail = forkedTrail('a1');
    const connectors = trail.nodes.filter(({ type }) => type === 'connector').length;
    renderWithProviders(<TrailGraph trail={trail} />);

    await waitFor(() =>
      expect(screen.getAllByTestId('trailConnectorPill')).toHaveLength(connectors)
    );
    expect(screen.getAllByRole('group', { name: 'Raised' })).toHaveLength(1);
    expect(screen.getAllByRole('group', { name: 'Triaged by run' })).toHaveLength(1);
    expect(
      screen.getAllByRole('group', { name: 'Evaluated vs floor 0.85' }).length
    ).toBeGreaterThan(0);
    expect(
      screen.getByRole('group', { name: 'Classified: False positive (0.57–0.93)' })
    ).toBeVisible();
    expect(screen.queryByTestId('alertzeroGraphEdgeLabel')).not.toBeInTheDocument();
  });

  it('draws the arrowhead only on edges that leave a connector', async () => {
    const trail = forkedTrail('a1');
    const { container } = renderWithProviders(<TrailGraph trail={trail} />);

    await waitFor(() =>
      expect(container.querySelectorAll('[data-edge-state]')).toHaveLength(trail.edges.length)
    );
    const connectorIds = new Set(
      trail.nodes.filter(({ type }) => type === 'connector').map(({ id }) => id)
    );
    const edgeElements = Array.from(container.querySelectorAll('[data-edge-state]'));

    expect(edgeElements.map((element) => element.getAttribute('marker-end') !== null)).toEqual(
      trail.edges.map(({ source }) => connectorIds.has(source))
    );
  });
});
