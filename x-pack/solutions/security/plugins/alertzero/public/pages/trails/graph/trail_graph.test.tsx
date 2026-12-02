/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Make sure expect().toHaveStyleRule is using emotion's matchers
import { matchers as emotionMatchers } from '@emotion/jest';

expect.extend(emotionMatchers);

import './__fixtures__/react_flow_test_setup';
import React from 'react';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Trail } from '@kbn/alertzero-common';
import { TrailGraph } from './trail_graph';
import { renderWithProviders } from './__fixtures__/render_with_providers';
import {
  creationTrail,
  evidenceNode,
  forkedTrail,
  withEvidenceNote,
} from './__fixtures__/trail_fixtures';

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

  describe('the evidence note', () => {
    const noteTrail = (): Trail => withEvidenceNote(forkedTrail('a1'));
    const renderNote = async (trail: Trail = noteTrail()) => {
      const utils = renderWithProviders(<TrailGraph trail={trail} />);
      await waitFor(() => expect(screen.getByTestId('trailNode-evidence')).toBeInTheDocument());
      return utils;
    };
    const handlePositionsOf = (container: HTMLElement, nodeId: string): Array<string | null> =>
      [
        ...container.querySelectorAll(`.react-flow__node[data-id="${nodeId}"] .react-flow__handle`),
      ].map((handle) => handle.getAttribute('data-handlepos'));

    it('is drawn as one compact card and adds no connector pill', async () => {
      const trail = noteTrail();
      await renderNote(trail);

      expect(screen.getAllByTestId('trailNode-evidence')).toHaveLength(1);
      await waitFor(() =>
        expect(screen.getAllByTestId('trailConnectorPill')).toHaveLength(
          trail.nodes.filter(({ type }) => type === 'connector').length
        )
      );
      expect(screen.queryByRole('group', { name: /Gathered/ })).not.toBeInTheDocument();
    });

    it('draws its context edge as a dotted line without arrow, once', async () => {
      const { container } = await renderNote();

      await waitFor(() =>
        expect(container.querySelectorAll('[data-edge-aside="true"]')).toHaveLength(1)
      );
      const [asideEdge] = [...container.querySelectorAll('[data-edge-aside="true"]')];
      expect(asideEdge.getAttribute('marker-end')).toBeNull();
    });

    it('gives the note only a bottom handle and the batch an extra top handle', async () => {
      const { container } = await renderNote();

      await waitFor(() =>
        expect(handlePositionsOf(container, 'evidence').length).toBeGreaterThan(0)
      );
      expect(handlePositionsOf(container, 'evidence')).toEqual(['bottom']);
      expect(handlePositionsOf(container, 'batch')).toContain('top');
      expect(handlePositionsOf(container, 'alerts')).not.toContain('top');
    });

    it('draws an evidence node without a context edge like any card', async () => {
      const trail = noteTrail();
      const { container } = await renderNote({
        ...trail,
        edges: trail.edges.filter(({ kind }) => kind !== 'context'),
      });

      expect(container.querySelectorAll('[data-edge-aside="true"]')).toHaveLength(0);
      await waitFor(() =>
        expect(handlePositionsOf(container, 'evidence').length).toBeGreaterThan(1)
      );
      expect(handlePositionsOf(container, 'batch')).not.toContain('top');
    });
  });

  describe('the inline panel', () => {
    const HOSTILE_HTML = '<img src=x onerror=alert(1)>';
    const MARKDOWN_LINK = '[click me](https://evil.example/phish)';

    const withEvidence = (...nodes: Array<ReturnType<typeof evidenceNode>>): Trail =>
      nodes.reduce((trail, node) => withEvidenceNote(trail, node), forkedTrail('a1'));
    const secondEvidence = (overrides: Parameters<typeof evidenceNode>[0] = {}) =>
      evidenceNode({
        id: 'evidence-2',
        details: {
          ...evidenceNode().details,
          rule: { name: 'aws rule', severity: 'low', type: 'query' },
        },
        ...overrides,
      });

    const renderGraph = async (trail: Trail, onShowSummary?: () => void) => {
      const utils = renderWithProviders(<TrailGraph trail={trail} onShowSummary={onShowSummary} />);
      await waitFor(() =>
        expect(screen.getAllByTestId('trailNode-evidence').length).toBeGreaterThan(0)
      );
      return utils;
    };
    const getCards = () => screen.getAllByTestId('trailNode-evidence');
    const getPanel = () => screen.queryByRole('dialog');
    const getTriggers = () => screen.getAllByRole('button', { name: 'Evidence' });

    it('opens at the top left of the canvas with a click anywhere on the evidence card, not before', async () => {
      await renderGraph(withEvidence(evidenceNode()));
      expect(getPanel()).not.toBeInTheDocument();

      fireEvent.click(within(getCards()[0]).getByTestId('trailNodeNotes'));

      const panel = await screen.findByRole('dialog', { name: 'Evidence' });
      expect(screen.getByTestId('trailGraph')).toContainElement(panel);
      expect(panel.closest('.react-flow__panel')).toHaveClass('top', 'left');
      expect(within(panel).getByRole('heading', { name: 'Evidence' })).toBeInTheDocument();
      expect(within(panel).getByTestId('evidenceFactsRuleName')).toHaveTextContent('gcp processes');
      expect(within(panel).getByTestId('evidenceFactsPrevalence')).toHaveTextContent(
        '4 alerts, 1 source, 1 actor'
      );
    });

    it('is as tall as the canvas minus the room of the zoom controls at its bottom left, so it never covers them', async () => {
      await renderGraph(withEvidence(evidenceNode()));
      fireEvent.click(getCards()[0]);

      const wrapper = (await screen.findByRole('dialog')).closest('.react-flow__panel');
      // 15 px margin above it, the controls (about 150 px with their margin) and a small gap.
      expect(wrapper).toHaveStyleRule('max-height', 'calc(100% - 180px)');
      expect(wrapper).toHaveStyleRule('display', 'flex');
      expect(wrapper).toHaveStyleRule('flex-direction', 'column');
    });

    it('links each alert id in the panel to that alert on the Alerts page', async () => {
      await renderGraph(withEvidence(evidenceNode()));
      fireEvent.click(getCards()[0]);

      const panel = await screen.findByRole('dialog');
      const link = within(panel).getByTestId('evidenceFactsAlertId-a1');
      expect(link.tagName).toBe('A');
      expect(link).toHaveAttribute('target', '_blank');
      // The href is the one `useTrailLinks` builds for one alert: the Alerts page filtered to its id.
      expect(link.getAttribute('href')).toMatch(/^\/app\/securitySolutionUI\/alerts\?/);
      expect(link.getAttribute('href')).toContain('ids:(values:!(a1))');
      expect(within(panel).getByTestId('evidenceFactsAlertId-a2').getAttribute('href')).toContain(
        'ids:(values:!(a2))'
      );
      expect(within(panel).getAllByRole('button', { name: 'Copy alert ID' })).toHaveLength(2);
    });

    it('does not open for a card that has no panel', async () => {
      await renderGraph(withEvidence(evidenceNode()));

      fireEvent.click(screen.getByTestId('trailNode-triage_batch'));
      fireEvent.click(screen.getByTestId('trailNode-alerts'));

      expect(getPanel()).not.toBeInTheDocument();
    });

    it('does not open for an unavailable evidence card, which has no content to show', async () => {
      await renderGraph(
        withEvidence(
          evidenceNode({ status: 'unavailable', unavailableReason: 'evidence_unreadable' })
        )
      );

      fireEvent.click(getCards()[0]);

      expect(getPanel()).not.toBeInTheDocument();
      expect(screen.getByTestId('trailNodeUnavailableReason')).toHaveTextContent(
        'The evidence could not be read'
      );
    });

    it('shows one panel at a time: opening another replaces the first', async () => {
      await renderGraph(withEvidence(evidenceNode(), secondEvidence()));

      fireEvent.click(getCards()[0]);
      expect(await screen.findByTestId('evidenceFactsRuleName')).toHaveTextContent('gcp processes');

      fireEvent.click(getCards()[1]);

      await waitFor(() =>
        expect(screen.getByTestId('evidenceFactsRuleName')).toHaveTextContent('aws rule')
      );
      expect(screen.getAllByRole('dialog')).toHaveLength(1);
    });

    it('closes with a click on the canvas background', async () => {
      const { container } = await renderGraph(withEvidence(evidenceNode()));
      fireEvent.click(getCards()[0]);
      await screen.findByRole('dialog');

      const pane = container.querySelector('.react-flow__pane');
      expect(pane).not.toBeNull();
      fireEvent.click(pane as Element);

      expect(getPanel()).not.toBeInTheDocument();
    });

    it('stays open when the canvas is dragged, or the panel or another card is clicked', async () => {
      const { container } = await renderGraph(withEvidence(evidenceNode()));
      fireEvent.click(getCards()[0]);
      const panel = await screen.findByRole('dialog');

      // A drag that ends on the background pans the canvas: React Flow does not report it as a click on it.
      const pane = container.querySelector('.react-flow__pane') as Element;
      fireEvent.mouseDown(pane, { clientX: 0, clientY: 0, view: window });
      fireEvent.mouseMove(pane, { clientX: 80, clientY: 40, view: window });
      fireEvent.mouseUp(pane, { clientX: 80, clientY: 40, view: window });
      fireEvent.click(pane, { clientX: 80, clientY: 40 });
      expect(getPanel()).toBeInTheDocument();

      fireEvent.click(within(panel).getByTestId('trailInlinePanelBody'));
      expect(getPanel()).toBeInTheDocument();

      fireEvent.click(screen.getByTestId('trailNode-triage_batch'));
      expect(getPanel()).toBeInTheDocument();
    });

    it('opens with Enter and with Space on the focused card, and moves the focus into the panel', async () => {
      for (const keys of ['{Enter}', ' ']) {
        const { unmount } = await renderGraph(withEvidence(evidenceNode()));

        getTriggers()[0].focus();
        await userEvent.keyboard(keys);

        const panel = await screen.findByRole('dialog', { name: 'Evidence' });
        expect(panel).toHaveFocus();
        unmount();
      }
    });

    it.each<[string, () => Promise<void>]>([
      [
        'the Close button',
        async () => {
          fireEvent.click(screen.getByRole('button', { name: 'Close' }));
        },
      ],
      [
        'Escape',
        async () => {
          await userEvent.keyboard('{Escape}');
        },
      ],
    ])('closes with %s and returns the focus to the card', async (_name, close) => {
      await renderGraph(withEvidence(evidenceNode()));
      const trigger = getTriggers()[0];
      trigger.focus();
      await userEvent.keyboard('{Enter}');
      await screen.findByRole('dialog');

      await close();

      expect(getPanel()).not.toBeInTheDocument();
      expect(trigger).toHaveFocus();
    });

    it('opens a panel again after it was closed', async () => {
      await renderGraph(withEvidence(evidenceNode()));
      fireEvent.click(getCards()[0]);
      fireEvent.click(await screen.findByRole('button', { name: 'Close' }));
      expect(getPanel()).not.toBeInTheDocument();

      fireEvent.click(getCards()[0]);

      expect(await screen.findByRole('dialog')).toBeInTheDocument();
    });

    it('leads to the Summary with the Read in Summary link', async () => {
      const onShowSummary = jest.fn();
      await renderGraph(withEvidence(evidenceNode()), onShowSummary);
      fireEvent.click(getCards()[0]);

      fireEvent.click(await screen.findByRole('button', { name: 'Read in Summary' }));

      expect(onShowSummary).toHaveBeenCalledTimes(1);
    });

    it('has no Read in Summary link when the graph cannot switch the view', async () => {
      await renderGraph(withEvidence(evidenceNode()));
      fireEvent.click(getCards()[0]);
      await screen.findByRole('dialog');

      expect(screen.queryByRole('button', { name: 'Read in Summary' })).not.toBeInTheDocument();
    });

    describe('when the trail is loaded again', () => {
      const openFirst = async (trail: Trail) => {
        const utils = await renderGraph(trail);
        fireEvent.click(getCards()[0]);
        await screen.findByRole('dialog');
        return utils;
      };
      const rerenderWith = (utils: Awaited<ReturnType<typeof renderGraph>>, trail: Trail) =>
        utils.rerender(
          // The same providers as the first render are in the tree: only the trail changes.
          <TrailGraph trail={trail} />
        );

      it('closes the panel when its node is no longer in the trail', async () => {
        const utils = await openFirst(withEvidence(evidenceNode()));

        rerenderWith(utils, forkedTrail('a1'));

        await waitFor(() => expect(getPanel()).not.toBeInTheDocument());
      });

      it('closes the panel when its node became unavailable', async () => {
        const utils = await openFirst(withEvidence(evidenceNode()));

        rerenderWith(
          utils,
          withEvidence(
            evidenceNode({ status: 'unavailable', unavailableReason: 'evidence_unreadable' })
          )
        );

        await waitFor(() => expect(getPanel()).not.toBeInTheDocument());
      });

      it('keeps the panel, with the new content, while its node is still in the trail', async () => {
        const utils = await openFirst(withEvidence(evidenceNode()));

        rerenderWith(
          utils,
          withEvidence(
            evidenceNode({
              details: { ...evidenceNode().details, rule: { name: 'renamed rule' } },
            })
          )
        );

        await waitFor(() =>
          expect(screen.getByTestId('evidenceFactsRuleName')).toHaveTextContent('renamed rule')
        );
        expect(getPanel()).toBeInTheDocument();
      });

      it('does not open the panel again when its node comes back', async () => {
        const utils = await openFirst(withEvidence(evidenceNode()));
        rerenderWith(utils, forkedTrail('a1'));
        await waitFor(() => expect(getPanel()).not.toBeInTheDocument());

        rerenderWith(utils, withEvidence(evidenceNode()));
        await waitFor(() => expect(getCards().length).toBeGreaterThan(0));

        expect(getPanel()).not.toBeInTheDocument();
      });
    });

    it('shows text from alerts and runs literally in the panel', async () => {
      const node = evidenceNode();
      const { container } = await renderGraph(
        withEvidence(
          evidenceNode({
            details: {
              ...node.details,
              rule: { name: HOSTILE_HTML, severity: 'high', type: MARKDOWN_LINK },
              entities: [{ id: 'e1', name: MARKDOWN_LINK, type: 'host' }],
              alerts: [
                {
                  alertId: 'a1',
                  fields: [{ key: 'process_command_line', value: HOSTILE_HTML }],
                  relatedSummary: MARKDOWN_LINK,
                },
              ],
            },
          })
        )
      );
      fireEvent.click(getCards()[0]);

      const panel = await screen.findByRole('dialog');
      expect(panel.textContent).toContain(HOSTILE_HTML);
      expect(panel.textContent).toContain(MARKDOWN_LINK);
      expect(container.querySelector('img')).toBeNull();
      // The only links are the alert ids, built by the application's helpers: no text of an alert is one.
      const links = within(panel).queryAllByRole('link');
      expect(links.length).toBeGreaterThan(0);
      links.forEach((link) =>
        expect(link.getAttribute('data-test-subj')).toMatch(/^evidenceFactsAlertId-/)
      );
    });
  });
});
