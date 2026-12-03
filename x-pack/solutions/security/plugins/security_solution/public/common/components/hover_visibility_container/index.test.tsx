/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { matchers as emotionMatchers } from '@emotion/jest';
import { render, screen } from '@testing-library/react';
import React from 'react';

import { TestProviders } from '../../mock';

import { HoverVisibilityContainer } from '.';

expect.extend(emotionMatchers);

describe('HoverVisibilityContainer', () => {
  const targetClass1 = 'Component1';
  const targetClass2 = 'Component2';
  const Component1 = () => <div className={targetClass1} />;
  const Component2 = () => <div className={targetClass2} />;

  const renderContainer = () =>
    render(
      <TestProviders>
        <HoverVisibilityContainer targetClassNames={[targetClass1, targetClass2]}>
          <Component1 />
          <Component2 />
        </HoverVisibilityContainer>
      </TestProviders>
    );

  test('it renders a transparent inspect button by default', () => {
    renderContainer();

    const container = screen.getByTestId('hoverVisibilityContainer');
    expect(container).toHaveStyleRule('opacity', '0', {
      target: new RegExp(`^\\.[^\\s:]+ \\.${targetClass1}$`),
    });
    expect(container).toHaveStyleRule('opacity', '1', { target: `:hover .${targetClass2}` });
  });

  test('it renders an opaque inspect button when it has mouse focus', () => {
    renderContainer();

    const container = screen.getByTestId('hoverVisibilityContainer');
    expect(container).toHaveStyleRule('opacity', '1', { target: `:hover .${targetClass1}` });
    expect(container).toHaveStyleRule('opacity', '1', { target: `:hover .${targetClass2}` });
  });
});
