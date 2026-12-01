/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { EuiThemeProvider, useEuiTheme } from '@elastic/eui';
import { renderWithHomeContext } from '../test_utils';
import { HeaderBackground } from './header_background';

const ThemeProbe = () => {
  const { euiTheme } = useEuiTheme();

  return (
    <div
      data-test-subj="headerBackgroundThemeProbe"
      data-fill={euiTheme.colors.backgroundFilledText}
    />
  );
};

const filledTextColor = () =>
  screen.getByTestId('headerBackgroundThemeProbe').getAttribute('data-fill');

describe('HeaderBackground', () => {
  it('paints the dots with the light theme filled text background', () => {
    renderWithHomeContext(
      <>
        <HeaderBackground />
        <ThemeProbe />
      </>
    );

    const background = screen.getByTestId('elasticsearchHomeHeaderBackground');
    expect(background).toHaveStyle({
      backgroundColor: filledTextColor(),
      opacity: '0.5',
    });
    expect(background.innerHTML).not.toMatch(/#ABB3C3/i);
  });

  it('switches the dot color in dark mode', () => {
    const { unmount } = renderWithHomeContext(<ThemeProbe />);
    const lightFill = filledTextColor();
    unmount();

    render(
      <EuiThemeProvider colorMode="dark">
        <HeaderBackground />
        <ThemeProbe />
      </EuiThemeProvider>
    );

    const background = screen.getByTestId('elasticsearchHomeHeaderBackground');
    const darkFill = filledTextColor();

    expect(darkFill).not.toBe(lightFill);
    expect(background).toHaveStyle({ backgroundColor: darkFill, opacity: '0.5' });
  });
});
