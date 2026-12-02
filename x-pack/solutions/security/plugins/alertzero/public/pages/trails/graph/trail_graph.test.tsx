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
  investigationNode,
  recordedInvestigationNode,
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
    const getTriggers = () => screen.getAllByRole('button', { name: 'Show details of Evidence' });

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

    it('shows a cue on the evidence card only, and it opens the panel and says it is expanded', async () => {
      await renderGraph(withEvidence(evidenceNode()));

      expect(screen.getAllByTestId('trailNodePanelCue')).toHaveLength(1);
      expect(getCards()[0]).toContainElement(getTriggers()[0]);
      expect(getTriggers()[0]).toHaveAttribute('aria-expanded', 'false');

      // `fireEvent`: a pointer sequence reaches React Flow's drag handler, which a jsdom window cannot serve.
      fireEvent.click(getTriggers()[0]);

      expect(await screen.findAllByRole('dialog')).toHaveLength(1);
      expect(getTriggers()[0]).toHaveAttribute('aria-expanded', 'true');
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

    describe('the Investigation', () => {
      const withInvestigations = (
        first: ReturnType<typeof investigationNode>,
        second?: ReturnType<typeof investigationNode>,
        evidence = false
      ): Trail => {
        const trail = forkedTrail('a1');
        const replaced: Trail = {
          ...trail,
          nodes: trail.nodes.map((node) => {
            if (node.id === first.id) return first;
            if (second && node.id === second.id) return second;
            return node;
          }),
        };
        return evidence ? withEvidenceNote(replaced) : replaced;
      };
      const recorded = () => recordedInvestigationNode('inv-1', {}, { id: 'investigation:inv-1' });
      const getInvestigationCards = () => screen.getAllByTestId('trailNode-investigation');
      const getInvestigationCue = () =>
        screen.getByRole('button', { name: 'Show details of Investigation' });
      const renderInvestigations = async (trail: Trail, onShowSummary?: () => void) => {
        const utils = renderWithProviders(
          <TrailGraph trail={trail} onShowSummary={onShowSummary} />
        );
        await waitFor(() => expect(getInvestigationCards()).toHaveLength(2));
        return utils;
      };

      it('shows its info line and one cue on the card that recorded something, not on the other', async () => {
        await renderInvestigations(withInvestigations(recorded()));

        const [first, second] = getInvestigationCards();
        expect(within(first).getByTestId('trailNodeNote')).toHaveTextContent(
          '2 entities, 4 events'
        );
        expect(within(first).getByTestId('trailNodePanelCue')).toBeInTheDocument();
        expect(within(second).queryByTestId('trailNodeNote')).not.toBeInTheDocument();
        expect(within(second).queryByTestId('trailNodePanelCue')).not.toBeInTheDocument();
        expect(screen.getAllByTestId('trailNodePanelCue')).toHaveLength(1);
      });

      it('opens from the cue, titled Investigation, with the summary, entities and activity', async () => {
        await renderInvestigations(withInvestigations(recorded()));
        expect(getPanel()).not.toBeInTheDocument();
        expect(getInvestigationCue()).toHaveAttribute('aria-expanded', 'false');

        fireEvent.click(getInvestigationCue());

        const panel = await screen.findByRole('dialog', { name: 'Investigation' });
        expect(panel.closest('.react-flow__panel')).toHaveClass('top', 'left');
        expect(within(panel).getByRole('heading', { name: 'Investigation' })).toBeInTheDocument();
        expect(within(panel).getByTestId('investigationFactsSummaryLabel')).toHaveTextContent(
          'Written by a model and updated as notes are added'
        );
        expect(within(panel).getByTestId('investigationFactsSummaryText')).toHaveTextContent(
          'The `gcp processes` alerts matched a routine health check'
        );
        expect(within(panel).getAllByRole('listitem')).toHaveLength(2);
        expect(
          within(panel).getByRole('button', { name: 'Activity (4 events)' })
        ).toBeInTheDocument();
        expect(getInvestigationCue()).toHaveAttribute('aria-expanded', 'true');
      });

      it('opens from a click anywhere on the card', async () => {
        await renderInvestigations(withInvestigations(recorded()));

        fireEvent.click(within(getInvestigationCards()[0]).getByTestId('trailNodeNotes'));

        expect(await screen.findByRole('dialog', { name: 'Investigation' })).toBeInTheDocument();
      });

      it('opens the activity list only when asked, and says how many events are not in it', async () => {
        await renderInvestigations(
          withInvestigations(
            recordedInvestigationNode('inv-1', {
              activity: {
                eventCount: 21,
                events: Array.from({ length: 20 }, (_, index) => ({
                  id: `e${index}`,
                  kind: 'message' as const,
                  time: '2026-11-30T15:29:06.378Z',
                  text: `line ${index}`,
                })),
              },
            })
          )
        );
        fireEvent.click(getInvestigationCue());
        const panel = await screen.findByRole('dialog');
        expect(within(panel).queryByTestId('investigationFactsEvents')).not.toBeInTheDocument();

        fireEvent.click(within(panel).getByRole('button', { name: 'Activity (21 events)' }));

        expect(within(panel).getAllByTestId(/^investigationFactsEvent-e/)).toHaveLength(20);
        expect(within(panel).getByTestId('investigationFactsEarlier')).toHaveTextContent(
          '+1 earlier'
        );
      });

      it('links to the chat of the conversation with "Open in chat"', async () => {
        await renderInvestigations(withInvestigations(recorded()));
        fireEvent.click(getInvestigationCue());

        const panel = await screen.findByRole('dialog');
        const link = within(panel).getByRole('link', { name: /Open in chat/ });
        expect(link).toHaveAttribute('href', expect.stringContaining('inv-1'));
        expect(link).toHaveAttribute('target', '_blank');
      });

      it('leads to the Summary with the Read in Summary link', async () => {
        const onShowSummary = jest.fn();
        await renderInvestigations(withInvestigations(recorded()), onShowSummary);
        fireEvent.click(getInvestigationCue());

        fireEvent.click(await screen.findByRole('button', { name: 'Read in Summary' }));

        expect(onShowSummary).toHaveBeenCalledTimes(1);
      });

      it('shows one panel at a time across the Evidence note and the Investigation', async () => {
        await renderInvestigations(withInvestigations(recorded(), undefined, true));
        expect(screen.getAllByTestId('trailNodePanelCue')).toHaveLength(2);

        fireEvent.click(getTriggers()[0]);
        expect(await screen.findByTestId('evidenceFacts')).toBeInTheDocument();
        expect(screen.getAllByRole('dialog')).toHaveLength(1);

        fireEvent.click(getInvestigationCue());

        await waitFor(() => expect(screen.getByTestId('investigationFacts')).toBeInTheDocument());
        expect(screen.queryByTestId('evidenceFacts')).not.toBeInTheDocument();
        expect(screen.getAllByRole('dialog')).toHaveLength(1);
        expect(screen.getByRole('dialog', { name: 'Investigation' })).toBeInTheDocument();

        fireEvent.click(getTriggers()[0]);

        await waitFor(() => expect(screen.getByTestId('evidenceFacts')).toBeInTheDocument());
        expect(screen.queryByTestId('investigationFacts')).not.toBeInTheDocument();
        expect(screen.getAllByRole('dialog')).toHaveLength(1);
      });

      it('shows one panel at a time across two Investigations', async () => {
        await renderInvestigations(
          withInvestigations(
            recorded(),
            recordedInvestigationNode('inv-2', { summary: 'The second one.' })
          )
        );
        const cues = screen.getAllByTestId('trailNodePanelCue');
        expect(cues).toHaveLength(2);

        fireEvent.click(cues[0]);
        await screen.findByRole('dialog');
        fireEvent.click(cues[1]);

        await waitFor(() =>
          expect(screen.getByTestId('investigationFactsSummaryText')).toHaveTextContent(
            'The second one.'
          )
        );
        expect(screen.getAllByRole('dialog')).toHaveLength(1);
      });

      it('returns the focus to the cue with Escape', async () => {
        await renderInvestigations(withInvestigations(recorded()));
        const cue = getInvestigationCue();
        cue.focus();
        await userEvent.keyboard('{Enter}');
        await screen.findByRole('dialog', { name: 'Investigation' });

        await userEvent.keyboard('{Escape}');

        expect(getPanel()).not.toBeInTheDocument();
        expect(cue).toHaveFocus();
      });

      it('does not open for an Investigation that recorded nothing, or is unavailable', async () => {
        await renderInvestigations(
          withInvestigations(
            investigationNode('inv-1'),
            recordedInvestigationNode('inv-2', {}, { status: 'unavailable' })
          )
        );

        getInvestigationCards().forEach((card) => fireEvent.click(card));

        expect(getPanel()).not.toBeInTheDocument();
        expect(screen.queryByTestId('trailNodePanelCue')).not.toBeInTheDocument();
      });

      it('says why when the details could not be read, next to the summary that was', async () => {
        await renderInvestigations(
          withInvestigations(
            investigationNode('inv-1', {
              summary: 'Only the stored summary.',
              updatedAt: '2026-11-30T15:29:39.384Z',
              detailsUnavailableReason: 'investigation_details_unreadable',
            })
          )
        );

        // No entities or events: no info line on the card, and the cue is there for the summary.
        expect(screen.queryByTestId('trailNodeNote')).not.toBeInTheDocument();
        fireEvent.click(getInvestigationCue());

        const panel = await screen.findByRole('dialog');
        expect(within(panel).getByTestId('investigationFactsSummaryText')).toHaveTextContent(
          'Only the stored summary.'
        );
        expect(within(panel).getByTestId('investigationFactsUnavailable')).toHaveTextContent(
          "The investigation's details could not be read."
        );
      });

      describe('when the trail is loaded again', () => {
        const openFirst = async (trail: Trail) => {
          const utils = await renderInvestigations(trail);
          fireEvent.click(getInvestigationCue());
          await screen.findByRole('dialog', { name: 'Investigation' });
          return utils;
        };
        const rerenderWith = (
          utils: Awaited<ReturnType<typeof renderInvestigations>>,
          trail: Trail
        ) => utils.rerender(<TrailGraph trail={trail} />);

        it('closes the panel when the node loses its content', async () => {
          const utils = await openFirst(withInvestigations(recorded()));

          rerenderWith(utils, withInvestigations(investigationNode('inv-1')));

          await waitFor(() => expect(getPanel()).not.toBeInTheDocument());
        });

        it('closes the panel when the node became unavailable', async () => {
          const utils = await openFirst(withInvestigations(recorded()));

          rerenderWith(
            utils,
            withInvestigations(recordedInvestigationNode('inv-1', {}, { status: 'unavailable' }))
          );

          await waitFor(() => expect(getPanel()).not.toBeInTheDocument());
        });

        it('closes the panel when the node is gone, and does not open it again when it comes back', async () => {
          const utils = await openFirst(withInvestigations(recorded()));
          rerenderWith(utils, forkedTrail('a1'));
          await waitFor(() => expect(getPanel()).not.toBeInTheDocument());

          rerenderWith(utils, withInvestigations(recorded()));
          await waitFor(() => expect(getInvestigationCards()).toHaveLength(2));

          expect(getPanel()).not.toBeInTheDocument();
        });

        it('keeps the panel with what was read this time while the node still has content', async () => {
          const utils = await openFirst(withInvestigations(recorded()));

          rerenderWith(
            utils,
            withInvestigations(recordedInvestigationNode('inv-1', { summary: 'A newer summary.' }))
          );

          await waitFor(() =>
            expect(screen.getByTestId('investigationFactsSummaryText')).toHaveTextContent(
              'A newer summary.'
            )
          );
          expect(getPanel()).toBeInTheDocument();
        });
      });

      it('shows text from the conversation literally in the panel', async () => {
        const { container } = await renderInvestigations(
          withInvestigations(
            recordedInvestigationNode('inv-1', {
              summary: `${HOSTILE_HTML} ${MARKDOWN_LINK}`,
              entities: [{ id: 'e1', name: MARKDOWN_LINK, type: HOSTILE_HTML }],
              activity: {
                eventCount: 1,
                events: [
                  {
                    id: 'e1',
                    kind: 'agent_round',
                    time: '2026-11-30T15:29:06.378Z',
                    author: HOSTILE_HTML,
                    text: MARKDOWN_LINK,
                    tools: [HOSTILE_HTML],
                  },
                ],
              },
            })
          )
        );
        fireEvent.click(getInvestigationCue());
        const panel = await screen.findByRole('dialog');
        fireEvent.click(within(panel).getByRole('button', { name: /^Activity/ }));

        expect(panel.textContent).toContain(HOSTILE_HTML);
        expect(panel.textContent).toContain(MARKDOWN_LINK);
        expect(container.querySelector('img')).toBeNull();
        // The only link is the chat link, built by the application's helpers.
        expect(within(panel).getAllByRole('link')).toHaveLength(1);
        expect(within(panel).getByRole('link')).toHaveAttribute(
          'data-test-subj',
          'investigationFactsChatLink'
        );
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
