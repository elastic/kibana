/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EuiCodeBlock, EuiProvider, useEuiTheme } from '@elastic/eui';
import type { EuiThemeComputed } from '@elastic/eui';
import { EuiThemeBorealis } from '@elastic/eui-theme-borealis';
import { PlainCodeBlock } from './plain_code_block';

// In Jest, `@elastic/eui` is a fake version without styles. Use the real one to check colors.
jest.mock('@elastic/eui', () => jest.requireActual('@elastic/eui/lib'));

const code = 'FROM logs-*\n| WHERE status >= 500\n| STATS count = COUNT(*) BY host\n| LIMIT 10';

const renderInTheme = (
  ui: React.ReactElement,
  colorMode: ColorMode,
  highContrastMode: boolean
): EuiThemeComputed => {
  let theme: EuiThemeComputed | undefined;
  const ThemeReader = () => {
    theme = useEuiTheme().euiTheme;
    return null;
  };
  render(
    <EuiProvider theme={EuiThemeBorealis} colorMode={colorMode} highContrastMode={highContrastMode}>
      <ThemeReader />
      {ui}
    </EuiProvider>
  );
  if (!theme) {
    throw new Error('No EUI theme');
  }
  return theme;
};

const getCodeBlock = (language = 'text'): HTMLElement | null =>
  screen.getByText(`${language} code block:`).closest('.euiCodeBlock');

const getControls = (
  buttonName: string,
  container: HTMLElement = document.body
): HTMLElement | null =>
  within(container).getByRole('button', { name: buttonName }).closest('.euiCodeBlock__controls');

type ColorMode = 'light' | 'dark';

const themes: Array<[ColorMode, boolean]> = [
  ['light', false],
  ['dark', false],
  ['light', true],
  ['dark', true],
];

describe.each(themes)(
  'PlainCodeBlock in %s mode (high contrast: %s)',
  (colorMode, highContrastMode) => {
    it('relies on Borealis painting code blocks with backgroundBaseHighlighted', () => {
      const { colors, components } = renderInTheme(
        <EuiCodeBlock isCopyable>{code}</EuiCodeBlock>,
        colorMode,
        highContrastMode
      );

      expect(components.codeBackground).toBe(colors.backgroundBaseHighlighted);
      expect(getCodeBlock()).toHaveStyle({ backgroundColor: colors.backgroundBaseHighlighted });
    });

    it('paints the block, its Copy and Expand controls and the full screen view plain', async () => {
      const { colors } = renderInTheme(
        <PlainCodeBlock isCopyable overflowHeight={40}>
          {code}
        </PlainCodeBlock>,
        colorMode,
        highContrastMode
      );
      const plain = { backgroundColor: colors.backgroundBasePlain };
      expect(colors.backgroundBasePlain).not.toBe(colors.backgroundBaseHighlighted);

      expect(getCodeBlock()).toHaveStyle(plain);
      expect(getControls('Copy')).toHaveStyle(plain);
      expect(getControls('Expand')).toHaveStyle(plain);

      await userEvent.click(screen.getByRole('button', { name: 'Expand' }));

      const fullScreen = document.querySelector<HTMLElement>('.euiCodeBlockFullScreen');
      if (!fullScreen) {
        throw new Error('No full screen code block');
      }
      expect(fullScreen).toHaveTextContent('STATS count');
      expect(fullScreen).toHaveStyle(plain);
      expect(getControls('Collapse', fullScreen)).toHaveStyle(plain);
    });
  }
);

describe('PlainCodeBlock', () => {
  it('keeps the code block features', () => {
    renderInTheme(
      <PlainCodeBlock language="esql" lineNumbers>
        {code}
      </PlainCodeBlock>,
      'light',
      false
    );

    expect(getCodeBlock('esql')?.querySelectorAll('[data-line-number]')).toHaveLength(4);
  });
});
