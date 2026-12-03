/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { euiFontSize, useEuiTheme } from '@elastic/eui';
import { matchers as emotionMatchers } from '@emotion/jest';
import React from 'react';
import { render, renderHook, screen } from '@testing-library/react';

import { TestProviders } from '../../mock';
import { Subtitle } from '.';

expect.extend(emotionMatchers);

describe('Subtitle', () => {
  test('it styles the subtitle items with EUI theme tokens', () => {
    const { result } = renderHook(() => useEuiTheme(), { wrapper: TestProviders });
    const { euiTheme } = result.current;
    render(
      <TestProviders>
        <Subtitle items="Test subtitle" />
      </TestProviders>
    );

    const container = screen.getByTestId('subtitle');
    const target = /\.siemSubtitle__item$/;
    const media = `only screen and (min-width:${euiTheme.breakpoint.s}px)`;

    expect(container).toHaveStyleRule('color', euiTheme.colors.textSubdued, { target });
    expect(container).toHaveStyleRule('font-size', euiFontSize(result.current, 'xs').fontSize, {
      target,
    });
    expect(container).toHaveStyleRule('line-height', `${euiTheme.font.lineHeightMultiplier}`, {
      target,
    });
    expect(container).toHaveStyleRule('display', 'inline-block', { target, media });
    expect(container).toHaveStyleRule('margin-right', euiTheme.size.base, { target, media });
  });

  test('it renders', () => {
    render(
      <TestProviders>
        <Subtitle items="Test subtitle" />
      </TestProviders>
    );

    const container = screen.getByTestId('subtitle');

    expect(container).toBeInTheDocument();
    expect(container).toMatchSnapshot();
  });

  test('it uses custom data-test-subj for wrapper when provided', () => {
    render(
      <TestProviders>
        <Subtitle items="Test subtitle" data-test-subj="custom-subtitle-test" />
      </TestProviders>
    );

    expect(screen.getByTestId('custom-subtitle-test')).toBeInTheDocument();
    expect(screen.queryByTestId('subtitle')).not.toBeInTheDocument();
  });

  test('it renders one subtitle string item', () => {
    const { container } = render(
      <TestProviders>
        <Subtitle items="Test subtitle" />
      </TestProviders>
    );

    const textItem = container.querySelectorAll('.siemSubtitle__item--text');
    expect(textItem.length).toEqual(1);
    expect(textItem[0]).toHaveTextContent('Test subtitle');
  });

  test('it renders multiple subtitle string items', () => {
    const { container } = render(
      <TestProviders>
        <Subtitle items={['Test subtitle 1', 'Test subtitle 2']} />
      </TestProviders>
    );

    const textItems = container.querySelectorAll('.siemSubtitle__item--text');
    expect(textItems.length).toEqual(2);
    expect(textItems[0]).toHaveTextContent('Test subtitle 1');
    expect(textItems[1]).toHaveTextContent('Test subtitle 2');
  });

  test('it renders one subtitle React.ReactNode item', () => {
    const { container } = render(
      <TestProviders>
        <Subtitle items={<span>{'Test subtitle'}</span>} />
      </TestProviders>
    );

    const nodeItems = container.querySelectorAll('.siemSubtitle__item--node');
    expect(nodeItems.length).toEqual(1);
    expect(nodeItems[0]).toHaveTextContent('Test subtitle');
  });

  test('it renders multiple subtitle React.ReactNode items', () => {
    const { container } = render(
      <TestProviders>
        <Subtitle
          items={[
            <span key="1">{'Test subtitle 1'}</span>,
            <span key="2">{'Test subtitle 2'}</span>,
          ]}
        />
      </TestProviders>
    );

    const nodeItems = container.querySelectorAll('.siemSubtitle__item--node');
    expect(nodeItems.length).toEqual(2);
    expect(nodeItems[0]).toHaveTextContent('Test subtitle 1');
    expect(nodeItems[1]).toHaveTextContent('Test subtitle 2');
  });

  test('it renders multiple subtitle items of mixed type', () => {
    const { container } = render(
      <TestProviders>
        <Subtitle items={['Test subtitle 1', <span key="2">{'Test subtitle 2'}</span>]} />
      </TestProviders>
    );

    const items = container.querySelectorAll('.siemSubtitle__item');
    expect(items.length).toEqual(2);
    expect(items[0]).toHaveTextContent('Test subtitle 1');
    expect(items[1]).toHaveTextContent('Test subtitle 2');
  });
});
