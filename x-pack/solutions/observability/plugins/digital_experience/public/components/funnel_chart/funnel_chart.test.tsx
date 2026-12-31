/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EuiProvider, useResizeObserver } from '@elastic/eui';
import { useKibanaServices } from '../../hooks/use_kibana_services';
import { createUiSettingsMock } from '../../test_utils/ui_settings_mock';
import type { FunnelStep } from './funnel_layout';
import { FunnelChart } from './funnel_chart';

jest.mock('../../hooks/use_kibana_services');
jest.mock('@elastic/eui', () => ({
  ...jest.requireActual('@elastic/eui'),
  useResizeObserver: jest.fn(),
}));

const STEPS: FunnelStep[] = [
  { label: '/department/sofas', value: 1000 },
  { label: 'click on ADD TO CART', value: 600 },
  { label: '/cart', value: 300 },
];

const renderChart = (props: Partial<React.ComponentProps<typeof FunnelChart>> = {}) =>
  render(<FunnelChart steps={STEPS} aria-label="Checkout funnel" {...props} />, {
    wrapper: EuiProvider,
  });

beforeEach(() => {
  jest.mocked(useKibanaServices).mockReturnValue({
    uiSettings: createUiSettingsMock(),
  } as unknown as ReturnType<typeof useKibanaServices>);
  jest.mocked(useResizeObserver).mockReturnValue({ width: 900, height: 360 });
});

describe('FunnelChart', () => {
  it('draws nothing until it has a width, and nothing for no steps', () => {
    jest.mocked(useResizeObserver).mockReturnValue({ width: 0, height: 0 });
    const { rerender } = renderChart();
    expect(screen.queryByTestId('funnelChartNode-0')).not.toBeInTheDocument();

    jest.mocked(useResizeObserver).mockReturnValue({ width: 900, height: 360 });
    rerender(<FunnelChart steps={[]} aria-label="Checkout funnel" />);
    expect(screen.queryByTestId('funnelChartNode-0')).not.toBeInTheDocument();
  });

  it('is a group with the label it is given', () => {
    renderChart();

    expect(screen.getByRole('group', { name: 'Checkout funnel' })).toBeInTheDocument();
  });

  it('shows the name, the count and the share of the first step above each step', () => {
    renderChart();

    expect(screen.getByTestId('funnelChartNode-0')).toHaveTextContent('/department/sofas');
    expect(screen.getByTestId('funnelChartCount-0')).toHaveTextContent('1,000');
    expect(screen.queryByTestId('funnelChartOfFirst-0')).not.toBeInTheDocument();

    expect(screen.getByTestId('funnelChartCount-1')).toHaveTextContent('600');
    expect(screen.getByTestId('funnelChartOfFirst-1')).toHaveTextContent('60% of first step');
    expect(screen.getByTestId('funnelChartCount-2')).toHaveTextContent('300');
    expect(screen.getByTestId('funnelChartOfFirst-2')).toHaveTextContent('30% of first step');
  });

  it('writes the share of the previous step on the bar, but not on the first one', () => {
    renderChart();

    expect(screen.queryByTestId('funnelChartConversion-0')).not.toBeInTheDocument();
    expect(screen.getByTestId('funnelChartConversion-1')).toHaveTextContent('60%');
    expect(screen.getByTestId('funnelChartConversion-2')).toHaveTextContent('50%');
  });

  it('leaves the share off a bar that is too thin to hold it', () => {
    renderChart({
      steps: [
        { label: 'a', value: 1_000_000 },
        { label: 'b', value: 10 },
      ],
    });

    expect(screen.getByTestId('funnelChartStep-1')).toBeInTheDocument();
    expect(screen.queryByTestId('funnelChartConversion-1')).not.toBeInTheDocument();
  });

  it('numbers the steps', () => {
    renderChart();

    expect(screen.getByTestId('funnelChartNumber-0')).toHaveTextContent('1');
    expect(screen.getByTestId('funnelChartNumber-2')).toHaveTextContent('3');
  });

  it('writes the share each step lost on what it lost', () => {
    renderChart();

    expect(screen.queryByTestId('funnelChartDropoffLabel-0')).not.toBeInTheDocument();
    expect(screen.getByTestId('funnelChartDropoffLabel-1')).toHaveTextContent('↓ 40%');
    expect(screen.getByTestId('funnelChartDropoffLabel-1')).toHaveAttribute('data-inside', 'true');
    expect(screen.getByTestId('funnelChartDropoffLabel-2')).toHaveTextContent('↓ 50%');
  });

  it('puts the share beside what a step lost, with a word for it, when that is too thin to hold it', () => {
    renderChart({
      steps: [
        { label: 'a', value: 1000 },
        { label: 'b', value: 950 },
      ],
    });

    const label = screen.getByTestId('funnelChartDropoffLabel-1');
    expect(label).toHaveTextContent('↓ 5%drop-off');
    expect(label).toHaveAttribute('data-inside', 'false');
  });

  it('makes the step that lost the most stand out for screen readers and in its tooltip', async () => {
    renderChart({ onElementClick: jest.fn() });

    expect(
      screen.getByRole('button', {
        name: 'click on ADD TO CART, the largest drop-off, lost since the previous step: 400, 40%',
      })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', {
        name: '/cart, lost since the previous step: 300, 50%',
      })
    ).toBeInTheDocument();

    await userEvent.hover(screen.getByTestId('funnelChartDropoff-1'));
    expect(await screen.findByTestId('funnelChartTooltipLargestDropoff')).toBeInTheDocument();
  });

  it('draws the flow between two steps and none after the last', () => {
    renderChart();

    expect(screen.getByTestId('funnelChartFlow-0')).toBeInTheDocument();
    expect(screen.getByTestId('funnelChartFlow-1')).toBeInTheDocument();
    expect(screen.queryByTestId('funnelChartFlow-2')).not.toBeInTheDocument();
  });

  it('gives what a step lost a drop-off, but not the first step', () => {
    renderChart();

    expect(screen.queryByTestId('funnelChartDropoff-0')).not.toBeInTheDocument();
    expect(screen.getByTestId('funnelChartDropoff-1')).toBeInTheDocument();
    expect(screen.getByTestId('funnelChartDropoff-2')).toBeInTheDocument();
  });

  it('labels the bar and the drop-off of a step for screen readers', () => {
    renderChart({ onElementClick: jest.fn() });

    expect(screen.getByRole('button', { name: '/department/sofas: 1,000' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', {
        name: 'click on ADD TO CART: 600, 60% of the first step, 60% of the previous step',
      })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', {
        name: '/cart, lost since the previous step: 300, 50%',
      })
    ).toBeInTheDocument();
  });

  it('tells what was clicked: a step, or what it lost', async () => {
    const onElementClick = jest.fn();
    renderChart({ onElementClick });

    await userEvent.click(screen.getByTestId('funnelChartStep-1'));
    expect(onElementClick).toHaveBeenLastCalledWith([
      {
        type: 'funnelElementEvent',
        node: {
          id: 'retained:1',
          depth: 1,
          index: 1,
          series: 'retained',
          label: 'click on ADD TO CART',
          value: 600,
          percentage: { prev: 0.6, first: 0.6 },
          datum: STEPS[1],
        },
      },
    ]);

    await userEvent.click(screen.getByTestId('funnelChartDropoff-2'));
    expect(onElementClick).toHaveBeenLastCalledWith([
      {
        type: 'funnelElementEvent',
        node: {
          id: 'dropped:2',
          depth: 2,
          index: 2,
          series: 'dropped',
          label: '/cart',
          value: 300,
          percentage: { prev: 0.5, first: 0.3 },
          datum: STEPS[2],
        },
      },
    ]);
  });

  it('can be used with the keyboard', async () => {
    const onElementClick = jest.fn();
    renderChart({ onElementClick });

    await userEvent.tab();
    expect(screen.getByTestId('funnelChartStep-0')).toHaveFocus();
    await userEvent.keyboard('{Enter}');

    expect(onElementClick).toHaveBeenCalledWith([
      expect.objectContaining({
        node: expect.objectContaining({ id: 'retained:0', series: 'retained', datum: STEPS[0] }),
      }),
    ]);
  });

  it('goes from what a step lost to its bar with the keyboard, step after step', async () => {
    renderChart({ onElementClick: jest.fn() });

    const order = [
      'funnelChartStep-0',
      'funnelChartDropoff-1',
      'funnelChartStep-1',
      'funnelChartDropoff-2',
      'funnelChartStep-2',
    ];
    for (const testSubj of order) {
      await userEvent.tab();
      expect(screen.getByTestId(testSubj)).toHaveFocus();
    }
  });

  it('counts a click on the flow after a step as a click on the step', async () => {
    const onElementClick = jest.fn();
    renderChart({ onElementClick });

    await userEvent.click(screen.getByTestId('funnelChartFlowArea-1'));

    expect(onElementClick).toHaveBeenCalledWith([
      expect.objectContaining({
        node: expect.objectContaining({ id: 'retained:1', series: 'retained', datum: STEPS[1] }),
      }),
    ]);
  });

  it('highlights a step when the pointer is on the flow after it', async () => {
    renderChart({ onElementClick: jest.fn() });

    await userEvent.hover(screen.getByTestId('funnelChartFlowArea-0'));

    expect(screen.getByTestId('funnelChartFlow-0')).toHaveStyle({ opacity: '1' });
    expect(screen.getByTestId('funnelChartFlow-1')).toHaveStyle({ opacity: '0.35' });
    expect(screen.getByTestId('funnelChartCount-1').parentElement).toHaveStyle({ opacity: '0.35' });
    expect(screen.getByTestId('funnelChartCount-0').parentElement).toHaveStyle({ opacity: '1' });
  });

  it('shows pictures, not buttons, when nothing listens to clicks', () => {
    renderChart();

    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByRole('img', { name: '/department/sofas: 1,000' })).toBeInTheDocument();
  });

  it('shows what a step reached and lost in a tooltip', async () => {
    renderChart({ onElementClick: jest.fn() });

    await userEvent.hover(screen.getByTestId('funnelChartStep-2'));

    const tooltip = await screen.findByTestId('funnelChartTooltip');
    expect(within(tooltip).getByText('/cart')).toBeInTheDocument();
    expect(tooltip).toHaveTextContent('Reached300');
    expect(tooltip).toHaveTextContent('Of the first step30%');
    expect(tooltip).toHaveTextContent('Of the previous step50%');
    expect(tooltip).toHaveTextContent('Lost300 (50%)');
  });

  it('opens the tooltip beside the bar, and not over the name and count above it', async () => {
    renderChart({ onElementClick: jest.fn() });

    await userEvent.hover(screen.getByTestId('funnelChartStep-1'));

    const tooltip = await screen.findByTestId('funnelChartTooltip');
    expect(tooltip.closest('[data-position]')).toHaveAttribute('data-position', 'right');
  });

  it('opens the tooltip above a row of a vertical funnel, where the name is beside it', async () => {
    renderChart({ onElementClick: jest.fn(), orientation: 'vertical' });

    await userEvent.hover(screen.getByTestId('funnelChartStep-1'));

    const tooltip = await screen.findByTestId('funnelChartTooltip');
    expect(tooltip.closest('[data-position]')).toHaveAttribute('data-position', 'top');
  });

  it('fades the steps after the one the pointer is on, and nothing before it', async () => {
    renderChart({ onElementClick: jest.fn() });

    await userEvent.hover(screen.getByTestId('funnelChartStep-1'));

    // The flow leaving a step is as far along as the step.
    expect(screen.getByTestId('funnelChartFlow-0')).toHaveStyle({ opacity: '1' });
    expect(screen.getByTestId('funnelChartFlow-1')).toHaveStyle({ opacity: '1' });
    expect(screen.getByTestId('funnelChartCount-2').parentElement).toHaveStyle({ opacity: '0.35' });
    expect(screen.getByTestId('funnelChartCount-1').parentElement).toHaveStyle({ opacity: '1' });

    await userEvent.unhover(screen.getByTestId('funnelChartStep-1'));

    expect(screen.getByTestId('funnelChartCount-2').parentElement).toHaveStyle({ opacity: '1' });
  });

  it('fades everything but what a step lost when the pointer is on that', async () => {
    renderChart({ onElementClick: jest.fn() });

    await userEvent.hover(screen.getByTestId('funnelChartDropoff-1'));

    expect(screen.getByTestId('funnelChartFlow-0')).toHaveStyle({ opacity: '0.35' });
    expect(screen.getByTestId('funnelChartCount-0').parentElement).toHaveStyle({ opacity: '0.35' });
    expect(screen.getByTestId('funnelChartCount-1').parentElement).toHaveStyle({ opacity: '1' });
  });

  it('clears the fade when the pointer leaves what a step lost for the empty chart', async () => {
    renderChart({ onElementClick: jest.fn() });

    await userEvent.hover(screen.getByTestId('funnelChartDropoff-1'));
    expect(screen.getByTestId('funnelChartCount-0').parentElement).toHaveStyle({ opacity: '0.35' });

    await userEvent.unhover(screen.getByTestId('funnelChartDropoff-1'));

    expect(screen.getByTestId('funnelChartFlow-0')).toHaveStyle({ opacity: '1' });
    expect(screen.getByTestId('funnelChartCount-0').parentElement).toHaveStyle({ opacity: '1' });
    expect(screen.getByTestId('funnelChartCount-2').parentElement).toHaveStyle({ opacity: '1' });
  });

  it('fades the steps after the one the keyboard is on, as it does for the pointer', async () => {
    renderChart({ onElementClick: jest.fn() });

    // Step 1 is the third stop: the bar of step 0, what step 1 lost, then the bar of step 1.
    await userEvent.tab();
    await userEvent.tab();
    expect(screen.getByTestId('funnelChartDropoff-1')).toHaveFocus();
    expect(screen.getByTestId('funnelChartCount-0').parentElement).toHaveStyle({ opacity: '0.35' });
    expect(screen.getByTestId('funnelChartCount-1').parentElement).toHaveStyle({ opacity: '1' });

    await userEvent.tab();
    expect(screen.getByTestId('funnelChartStep-1')).toHaveFocus();
    expect(screen.getByTestId('funnelChartCount-0').parentElement).toHaveStyle({ opacity: '1' });
    expect(screen.getByTestId('funnelChartCount-2').parentElement).toHaveStyle({ opacity: '0.35' });

    // What step 2 lost, its bar, and out of the chart.
    await userEvent.tab();
    await userEvent.tab();
    await userEvent.tab();
    expect(screen.getByTestId('funnelChartStep-2')).not.toHaveFocus();
    expect(screen.getByTestId('funnelChartCount-1').parentElement).toHaveStyle({ opacity: '1' });
    expect(screen.getByTestId('funnelChartCount-2').parentElement).toHaveStyle({ opacity: '1' });
  });

  it('keeps the names of the steps out of the attributes that clicks are reported with', () => {
    const { container } = renderChart({ onElementClick: jest.fn() });

    // Clicks are reported with every attribute of what was clicked and of its parents, but `title`.
    const reported = Array.from(container.querySelectorAll('*')).flatMap((element) =>
      Array.from(element.attributes)
        .filter(({ name }) => name !== 'title')
        .map(({ value }) => value)
    );

    expect(reported.filter((value) => /sofas|ADD TO CART|\/cart/.test(value))).toEqual([]);
    // The names are still there for screen readers.
    expect(screen.getByRole('button', { name: '/department/sofas: 1,000' })).toBeInTheDocument();
  });

  it('reports no click on the flow of a chart that cannot be clicked', async () => {
    const { rerender } = renderChart();

    const flow = screen.getByTestId('funnelChartFlowArea-0');
    expect(flow).not.toHaveAttribute('data-ebt-action');
    expect(flow).not.toHaveAttribute('data-ebt-element');

    rerender(<FunnelChart steps={STEPS} aria-label="Checkout funnel" onElementClick={jest.fn()} />);

    expect(screen.getByTestId('funnelChartFlowArea-0')).toHaveAttribute('data-ebt-action');
    expect(screen.getByTestId('funnelChartFlowArea-0')).toHaveAttribute('data-ebt-element');
  });

  it('lays a vertical funnel out in rows', () => {
    renderChart({ orientation: 'vertical' });

    expect(screen.getByTestId('funnelChartNode-0')).toBeInTheDocument();
    expect(screen.getByTestId('funnelChartNode-2')).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Checkout funnel' })).toHaveStyle({
      minHeight: '288px',
    });
  });

  it('keeps the steps still there, as a line with no flow, when nobody reached one', () => {
    renderChart({
      steps: [
        { label: 'a', value: 100 },
        { label: 'b', value: 0 },
        { label: 'c', value: 0 },
      ],
    });

    expect(screen.getByTestId('funnelChartCount-1')).toHaveTextContent('0');
    expect(
      screen.getByRole('img', { name: 'b: 0, 0% of the first step, 0% of the previous step' })
    ).toBeInTheDocument();
    expect(screen.getByTestId('funnelChartStep-2')).toBeInTheDocument();
    expect(screen.queryByTestId('funnelChartFlow-0')).not.toBeInTheDocument();
    expect(screen.queryByTestId('funnelChartFlow-1')).not.toBeInTheDocument();
  });

  it('keeps the width its steps need, and scrolls, when its container is narrower', () => {
    jest.mocked(useResizeObserver).mockReturnValue({ width: 300, height: 360 });
    renderChart();

    expect(screen.getByRole('group', { name: 'Checkout funnel' })).toHaveStyle({
      overflowX: 'auto',
    });
    // A column keeps the room that the name and the numbers of its step need.
    expect(screen.getByTestId('funnelChartNode-0')).toHaveStyle({ width: '140px' });
    expect(screen.getByTestId('funnelChartNode-2')).toHaveStyle({ left: '280px' });
  });

  it('formats the numbers the way Kibana is set up to', () => {
    jest.mocked(useKibanaServices).mockReturnValue({
      uiSettings: createUiSettingsMock({ 'format:number:defaultPattern': '0,0' }),
    } as unknown as ReturnType<typeof useKibanaServices>);
    renderChart({
      steps: [
        { label: 'a', value: 1234567 },
        { label: 'b', value: 1 },
      ],
    });

    expect(screen.getByTestId('funnelChartCount-0')).toHaveTextContent('1,234,567');
  });
});
