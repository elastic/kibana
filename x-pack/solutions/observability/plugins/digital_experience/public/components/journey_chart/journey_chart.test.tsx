/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EuiProvider } from '@elastic/eui';
import { useKibanaServices } from '../../hooks/use_kibana_services';
import { createUiSettingsMock } from '../../test_utils/ui_settings_mock';
import type { JourneyColumn, JourneyLink } from './journey_layout';
import { getLinkId, getNodeKey } from './journey_layout';
import { highlightScale } from './journey_card_node';
import { JourneyChart } from './journey_chart';

jest.mock('../../hooks/use_kibana_services');

const COLUMNS: JourneyColumn[] = [
  {
    id: 'before',
    title: '1 step before',
    value: 12,
    nodes: [
      { id: 'home', kind: 'Viewed page', label: 'Cloud - Home', value: 9 },
      { id: 'other-before', kind: 'Other', label: '3 more events', value: 3, isOther: true },
    ],
  },
  {
    id: 'step',
    isAnchor: true,
    title: 'Step',
    value: 1,
    nodes: [{ id: 'cart', kind: 'Viewed page', label: '/cart', value: 1 }],
  },
  {
    id: 'after',
    title: '1 step after',
    value: 12,
    nodes: [
      { id: 'checkout', kind: 'Viewed page', label: '/checkout', value: 8 },
      { id: 'help', type: 'click', kind: 'Clicked', label: 'a.help', value: 4 },
    ],
  },
];

const LINKS: JourneyLink[] = [
  { sourceColumn: 'before', source: 'home', targetColumn: 'step', target: 'cart', value: 9 },
  {
    sourceColumn: 'before',
    source: 'other-before',
    targetColumn: 'step',
    target: 'cart',
    value: 3,
  },
  { sourceColumn: 'step', source: 'cart', targetColumn: 'after', target: 'checkout', value: 8 },
  { sourceColumn: 'step', source: 'cart', targetColumn: 'after', target: 'help', value: 4 },
];

/** The id of the link between two nodes of COLUMNS, whose ids are all different. */
const linkIdOf = (source: string, target: string) => {
  const keyOf = (id: string) =>
    getNodeKey(
      COLUMNS.findIndex(({ nodes }) => nodes.some((node) => node.id === id)),
      id
    );
  return getLinkId(keyOf(source), keyOf(target));
};

const linkTestSubj = (source: string, target: string) =>
  `journeyChartLink-${linkIdOf(source, target)}`;

const renderChart = (props: Partial<React.ComponentProps<typeof JourneyChart>> = {}) =>
  render(<JourneyChart columns={COLUMNS} links={LINKS} aria-label="Journey" {...props} />, {
    wrapper: EuiProvider,
  });

beforeEach(() => {
  jest.mocked(useKibanaServices).mockReturnValue({
    uiSettings: createUiSettingsMock(),
  } as unknown as ReturnType<typeof useKibanaServices>);
});

describe('JourneyChart', () => {
  it('draws nothing for no places', () => {
    renderChart({ columns: [], links: [] });

    expect(screen.queryByRole('group')).not.toBeInTheDocument();
  });

  it('is a group with the label it is given', () => {
    renderChart();

    expect(screen.getByRole('group', { name: 'Journey' })).toBeInTheDocument();
  });

  it('titles each column with its sessions', () => {
    renderChart();

    expect(screen.getByTestId('journeyChartColumn-before')).toHaveTextContent(
      '1 step before12 sessions'
    );
    expect(screen.getByTestId('journeyChartColumn-step')).toHaveTextContent('Step1 session');
  });

  it('shows the kind, the name, and the share of the column and the sessions of each card', () => {
    renderChart();

    // The kind in a word, so the badges have room, and in full as its hint.
    expect(screen.getByTestId('journeyChartKind-home')).toHaveTextContent('Page');
    expect(screen.getByTestId('journeyChartKind-home')).toHaveAttribute('title', 'Viewed page');
    expect(screen.getByTestId('journeyChartKind-help')).toHaveTextContent('Click');
    expect(screen.getByTestId('journeyChartLabel-home')).toHaveTextContent('Cloud - Home');
    // 9 of the 12 sessions of its column, as a bar list shows it: the count, then the share.
    expect(screen.getByTestId('journeyChartShare-home')).toHaveTextContent('9 · 75%');
    expect(screen.getByTestId('journeyChartShare-cart')).toHaveTextContent('1 · 100%');
  });

  it('tells a page from a click and from the nodes that were left out by the kind of each card', () => {
    renderChart();

    expect(screen.getByTestId('journeyChartNode-home')).toHaveAttribute('data-kind', 'page');
    expect(screen.getByTestId('journeyChartNode-help')).toHaveAttribute('data-kind', 'click');
    expect(screen.getByTestId('journeyChartNode-other-before')).toHaveAttribute(
      'data-kind',
      'other'
    );
  });

  it('draws a meter of the sessions of each card out of those of its column', () => {
    renderChart();

    const meterOf = (id: string) =>
      within(screen.getByTestId(`journeyChartNode-${id}`)).getByRole('progressbar');
    expect(meterOf('home')).toHaveAttribute('value', '9');
    expect(meterOf('home')).toHaveAttribute('max', '12');
    expect(meterOf('other-before')).toHaveAttribute('value', '3');
    expect(meterOf('cart')).toHaveAttribute('value', '1');
    expect(meterOf('cart')).toHaveAttribute('max', '1');
  });

  it('calls out on a card what its sessions ran into, and says it to screen readers', () => {
    const tooltip = '25% of these sessions hit a JS error on this step.';
    renderChart({
      // A card is a button, with its label, when the chart does something with a click.
      onNodeClick: jest.fn(),
      columns: COLUMNS.map((column) => ({
        ...column,
        nodes: column.nodes.map((node) =>
          node.id === 'cart'
            ? { ...node, badges: [{ id: 'jsErrors', iconType: 'bug', label: '25%', tooltip }] }
            : node
        ),
      })),
    });

    expect(screen.getByTestId('journeyChartBadge-cart-jsErrors')).toHaveTextContent('25%');
    expect(screen.getByTestId('journeyChartNode-cart')).toHaveAccessibleName(
      expect.stringContaining(tooltip)
    );
  });

  it('makes the column of the step the journey is about stand out', () => {
    renderChart();

    expect(screen.getByTestId('journeyChartColumn-step')).toHaveAttribute('data-anchor', 'true');
    expect(screen.getByTestId('journeyChartColumn-before')).toHaveAttribute('data-anchor', 'false');
  });

  it('gives a link the color of the kind of place the sessions came from', () => {
    renderChart();

    const strokeOf = (source: string, target: string) =>
      screen.getByTestId(linkTestSubj(source, target)).querySelector('path')?.style.stroke;

    // Two links that leave the same card share its color, and a page's is not that of the others.
    expect(strokeOf('cart', 'checkout')).toBe(strokeOf('cart', 'help'));
    expect(strokeOf('home', 'cart')).toBeTruthy();
    expect(strokeOf('home', 'cart')).not.toBe(strokeOf('other-before', 'cart'));
  });

  it('shows the nodes that were left out as one card', () => {
    renderChart();

    expect(screen.getByTestId('journeyChartLabel-other-before')).toHaveTextContent('3 more events');
    expect(screen.getByTestId('journeyChartShare-other-before')).toHaveTextContent('3 · 25%');
  });

  it('draws a link for each pair of places that sessions went between', () => {
    renderChart();

    LINKS.forEach(({ source, target }) =>
      expect(screen.getByTestId(linkTestSubj(source, target))).toBeInTheDocument()
    );
  });

  it('tells which card was clicked and its column', () => {
    const onNodeClick = jest.fn();
    renderChart({ onNodeClick });

    // Not `userEvent.click`: its mouse down has no `view`, which the panning of React Flow reads.
    fireEvent.click(screen.getByTestId('journeyChartNode-checkout'));

    expect(onNodeClick).toHaveBeenCalledWith({ node: COLUMNS[2].nodes[0], column: COLUMNS[2] });
  });

  it('labels each card for screen readers', () => {
    renderChart({ onNodeClick: jest.fn() });

    expect(
      screen.getByRole('button', {
        name: 'Viewed page: /checkout, 8 sessions, 66.7% of the column',
      })
    ).toBeInTheDocument();
  });

  it('says one session, not "1 sessions", for a card that one session went through', () => {
    renderChart({ onNodeClick: jest.fn() });

    expect(
      screen.getByRole('button', { name: 'Viewed page: /cart, 1 session, 100% of the column' })
    ).toBeInTheDocument();
  });

  it('offers full screen when something switches it, and says how to leave it', () => {
    const onToggleFullScreen = jest.fn();
    const { rerender } = renderChart({ onToggleFullScreen });

    fireEvent.click(screen.getByRole('button', { name: 'Show in full screen' }));
    expect(onToggleFullScreen).toHaveBeenCalledTimes(1);

    rerender(
      <JourneyChart
        columns={COLUMNS}
        links={LINKS}
        aria-label="Journey"
        isFullScreen
        onToggleFullScreen={onToggleFullScreen}
      />
    );
    expect(screen.getByRole('button', { name: 'Exit full screen (Esc)' })).toBeInTheDocument();
  });

  it('has no full screen button when nothing switches it', () => {
    renderChart();

    expect(screen.getByTestId('journeyChartFitView')).toBeInTheDocument();
    expect(screen.queryByTestId('journeyChartFullScreen')).not.toBeInTheDocument();
  });

  it('shows cards, not buttons, when nothing listens to clicks', () => {
    renderChart();

    expect(screen.getByTestId('journeyChartNode-home')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Cloud - Home/ })).not.toBeInTheDocument();
  });

  it('keeps a card that would do nothing when clicked from being a button, and the others buttons', () => {
    const onNodeClick = jest.fn();
    renderChart({
      onNodeClick,
      columns: [
        ...COLUMNS,
        {
          id: 'past',
          title: '2 steps after',
          value: 8,
          nodes: [
            {
              id: 'continues',
              kind: 'Went on past the last step',
              label: 'Show 3 more steps',
              value: 6,
              limit: 'continues',
            },
            {
              id: 'cutOff',
              kind: 'Cut off at 100 events',
              label: 'Steps not read',
              value: 2,
              limit: 'cutOff',
              isStatic: true,
            },
          ],
        },
      ],
    });

    expect(screen.getByTestId('journeyChartNode-cutOff')).toHaveAttribute('data-kind', 'cutOff');
    expect(screen.getByTestId('journeyChartKind-cutOff')).toHaveTextContent('Cut off');
    expect(screen.queryByRole('button', { name: /Steps not read/ })).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Went on past the last step: Show 3 more steps, 6 sessions, 75% of the column',
      })
    );
    expect(onNodeClick).toHaveBeenCalledWith(
      expect.objectContaining({ node: expect.objectContaining({ id: 'continues' }) })
    );
  });

  it('lights up the paths of the sessions through a card, not every link next to it', async () => {
    renderChart({
      onNodeClick: jest.fn(),
      nodePaths: [
        {
          column: 'after',
          node: 'checkout',
          links: [
            { sourceColumn: 'before', source: 'home', targetColumn: 'step', target: 'cart' },
            { sourceColumn: 'step', source: 'cart', targetColumn: 'after', target: 'checkout' },
          ],
        },
      ],
    });

    await userEvent.hover(screen.getByTestId('journeyChartNode-checkout'));

    // Two columns before it, and not the other sessions that came to the cart.
    expect(screen.getByTestId('journeyChartNode-home')).toHaveStyle({ opacity: '1' });
    expect(screen.getByTestId(linkTestSubj('home', 'cart'))).toHaveStyle({ opacity: '1' });
    expect(screen.getByTestId('journeyChartNode-other-before')).toHaveStyle({ opacity: '0.35' });
    expect(screen.getByTestId(linkTestSubj('other-before', 'cart'))).toHaveStyle({
      opacity: '0.35',
    });
    expect(screen.getByTestId('journeyChartNode-help')).toHaveStyle({ opacity: '0.35' });
  });

  it('fades what a card has nothing to do with when the pointer is on it', async () => {
    renderChart({ onNodeClick: jest.fn() });

    await userEvent.hover(screen.getByTestId('journeyChartNode-checkout'));

    // The card, the link to it and the card it comes from stay.
    expect(screen.getByTestId('journeyChartNode-checkout')).toHaveStyle({ opacity: '1' });
    expect(screen.getByTestId('journeyChartNode-cart')).toHaveStyle({ opacity: '1' });
    expect(screen.getByTestId(linkTestSubj('cart', 'checkout'))).toHaveStyle({ opacity: '1' });
    // The rest of the journey fades.
    expect(screen.getByTestId('journeyChartNode-help')).toHaveStyle({ opacity: '0.35' });
    expect(screen.getByTestId('journeyChartNode-home')).toHaveStyle({ opacity: '0.35' });
    expect(screen.getByTestId(linkTestSubj('cart', 'help'))).toHaveStyle({ opacity: '0.35' });

    await userEvent.unhover(screen.getByTestId('journeyChartNode-checkout'));

    expect(screen.getByTestId('journeyChartNode-help')).toHaveStyle({ opacity: '1' });
  });

  it('does the same when a card has the focus', async () => {
    renderChart({ onNodeClick: jest.fn() });

    await userEvent.tab();

    expect(screen.getByTestId('journeyChartNode-home')).toHaveFocus();
    expect(screen.getByTestId('journeyChartNode-checkout')).toHaveStyle({ opacity: '0.35' });
    expect(screen.getByTestId(linkTestSubj('home', 'cart'))).toHaveStyle({ opacity: '1' });
  });

  it('keeps the two cards of a link, and fades the rest, when the pointer is on the link', async () => {
    renderChart({ onNodeClick: jest.fn() });

    await userEvent.hover(screen.getByTestId(linkTestSubj('cart', 'help')));

    expect(screen.getByTestId('journeyChartNode-cart')).toHaveStyle({ opacity: '1' });
    expect(screen.getByTestId('journeyChartNode-help')).toHaveStyle({ opacity: '1' });
    expect(screen.getByTestId('journeyChartNode-checkout')).toHaveStyle({ opacity: '0.35' });
    expect(screen.getByTestId(linkTestSubj('cart', 'checkout'))).toHaveStyle({ opacity: '0.35' });
  });

  it('shows links highlighted from outside, such as a path, as if the pointer were on them, until it is', async () => {
    renderChart({
      onNodeClick: jest.fn(),
      highlightedLinks: [
        { sourceColumn: 'before', source: 'home', targetColumn: 'step', target: 'cart' },
        { sourceColumn: 'step', source: 'cart', targetColumn: 'after', target: 'help' },
      ],
    });

    expect(screen.getByTestId('journeyChartNode-home')).toHaveStyle({ opacity: '1' });
    expect(screen.getByTestId('journeyChartNode-help')).toHaveStyle({ opacity: '1' });
    expect(screen.getByTestId(linkTestSubj('home', 'cart'))).toHaveStyle({ opacity: '1' });
    expect(screen.getByTestId('journeyChartNode-checkout')).toHaveStyle({ opacity: '0.35' });
    expect(screen.getByTestId(linkTestSubj('cart', 'checkout'))).toHaveStyle({ opacity: '0.35' });

    await userEvent.hover(screen.getByTestId('journeyChartNode-checkout'));

    expect(screen.getByTestId('journeyChartNode-checkout')).toHaveStyle({ opacity: '1' });
    expect(screen.getByTestId(linkTestSubj('cart', 'help'))).toHaveStyle({ opacity: '0.35' });
  });

  describe('in a space too small to read it whole', () => {
    const sizes = { clientWidth: 400, clientHeight: 200 };
    const originals = Object.fromEntries(
      Object.keys(sizes).map((key) => [
        key,
        Object.getOwnPropertyDescriptor(HTMLElement.prototype, key),
      ])
    );
    beforeEach(() => {
      Object.entries(sizes).forEach(([key, value]) =>
        Object.defineProperty(HTMLElement.prototype, key, { configurable: true, value })
      );
    });
    afterEach(() => {
      Object.entries(originals).forEach(([key, descriptor]) => {
        if (descriptor) {
          Object.defineProperty(HTMLElement.prototype, key, descriptor);
        }
      });
    });

    it('opens on a part of the journey it can be read at, and says how to see the rest', async () => {
      renderChart();

      expect(await screen.findByTestId('journeyChartPartialHint')).toBeInTheDocument();
      await userEvent.click(screen.getByTestId('journeyChartFitView'));
      expect(screen.queryByTestId('journeyChartPartialHint')).not.toBeInTheDocument();
    });
  });

  it('can be hovered on a link: no link is turned off for the pointer', () => {
    const { container } = renderChart();

    // React Flow's styles ignore the pointer on a link with this class.
    expect(container.querySelectorAll('.react-flow__edge')).toHaveLength(LINKS.length);
    expect(container.querySelectorAll('.react-flow__edge.inactive')).toHaveLength(0);
  });

  it('describes each link in words for screen readers, not by the ids of its cards', () => {
    renderChart();

    expect(
      screen.getByRole('img', { name: 'Cloud - Home to /cart, 9 sessions' })
    ).toBeInTheDocument();
    expect(screen.getByRole('img', { name: '/cart to a.help, 4 sessions' })).toBeInTheDocument();
  });

  it('keeps the names of the places out of the attributes that clicks are reported with', () => {
    const { container } = renderChart({ onNodeClick: jest.fn() });

    // Clicks are reported with every attribute of what was clicked and of its parents, but `title`.
    const reported = Array.from(container.querySelectorAll('*')).flatMap((element) =>
      Array.from(element.attributes)
        .filter(({ name }) => name !== 'title')
        .map(({ value }) => value)
    );

    expect(
      reported.filter((value) => /Cloud - Home|\/cart|\/checkout|a\.help/.test(value))
    ).toEqual([]);
    // The names are still there for screen readers, on the cards and on the links.
    expect(
      screen.getByRole('button', { name: 'Viewed page: /cart, 1 session, 100% of the column' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('img', { name: 'Cloud - Home to /cart, 9 sessions' })
    ).toBeInTheDocument();
  });

  it('says one session, not "1 sessions", for a link that one session took', () => {
    renderChart({
      links: [
        { sourceColumn: 'before', source: 'home', targetColumn: 'step', target: 'cart', value: 1 },
      ],
    });

    expect(
      screen.getByRole('img', { name: 'Cloud - Home to /cart, 1 session' })
    ).toBeInTheDocument();
  });

  describe('when a page is in two columns', () => {
    const TWICE: JourneyColumn[] = [
      {
        id: 'before',
        title: 'Before',
        value: 9,
        nodes: [{ id: 'home', kind: 'Viewed page', label: '/home', value: 9 }],
      },
      {
        id: 'step',
        isAnchor: true,
        title: 'Step',
        value: 9,
        nodes: [{ id: 'cart', kind: 'Viewed page', label: '/cart', value: 9 }],
      },
      {
        id: 'after',
        title: 'After',
        value: 9,
        nodes: [
          { id: 'home', kind: 'Viewed page', label: '/home', value: 5 },
          { id: 'checkout', kind: 'Viewed page', label: '/checkout', value: 4 },
        ],
      },
    ];
    const TWICE_LINKS: JourneyLink[] = [
      { sourceColumn: 'before', source: 'home', targetColumn: 'step', target: 'cart', value: 9 },
      { sourceColumn: 'step', source: 'cart', targetColumn: 'after', target: 'home', value: 5 },
      { sourceColumn: 'step', source: 'cart', targetColumn: 'after', target: 'checkout', value: 4 },
    ];

    it('draws a card for each, and a link for each of their links', () => {
      const { container } = renderChart({ columns: TWICE, links: TWICE_LINKS });

      expect(screen.getAllByTestId('journeyChartNode-home')).toHaveLength(2);
      expect(container.querySelectorAll('.react-flow__edge')).toHaveLength(TWICE_LINKS.length);
    });

    it('tells which of them was clicked, by its column', () => {
      const onNodeClick = jest.fn();
      renderChart({ columns: TWICE, links: TWICE_LINKS, onNodeClick });

      fireEvent.click(screen.getAllByTestId('journeyChartNode-home')[1]);

      expect(onNodeClick).toHaveBeenCalledWith({ node: TWICE[2].nodes[0], column: TWICE[2] });
    });

    it('fades the one the pointer is not on, which has no link to it', async () => {
      renderChart({ columns: TWICE, links: TWICE_LINKS, onNodeClick: jest.fn() });
      const [before, after] = screen.getAllByTestId('journeyChartNode-home');

      await userEvent.hover(before);

      expect(before).toHaveStyle({ opacity: '1' });
      expect(after).toHaveStyle({ opacity: '0.35' });
    });
  });

  it('has buttons to zoom in and out and to fit the whole journey in view', () => {
    renderChart();

    expect(screen.getByRole('button', { name: 'Zoom in' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Zoom out' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Fit the whole journey in view' })
    ).toBeInTheDocument();
  });
});

describe('highlightScale', () => {
  it('grows the card the pointer is on a little, toward the size its text reads at in full', () => {
    expect(highlightScale(0.5, { isFocused: true, isHighlighted: true })).toBe(1.25);
    expect(highlightScale(0.9, { isFocused: true, isHighlighted: true })).toBeCloseTo(1.11, 2);
    expect(highlightScale(1.5, { isFocused: true, isHighlighted: true })).toBe(1);
  });

  it('leaves the cards it lights up with it, and the others, as they are', () => {
    expect(highlightScale(0.5, { isFocused: false, isHighlighted: true })).toBe(1);
    expect(highlightScale(0.5, { isFocused: false, isHighlighted: false })).toBe(1);
  });
});
