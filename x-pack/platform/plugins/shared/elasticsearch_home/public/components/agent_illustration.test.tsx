/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { EuiThemeProvider, useEuiTheme } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { renderWithHomeContext } from '../test_utils';
import { AgentIllustration } from './agent_illustration';

const ThemeProbe = () => {
  const { euiTheme } = useEuiTheme();

  return (
    <div
      data-test-subj="agentIllustrationThemeProbe"
      data-primary={euiTheme.colors.primary}
      data-ink={euiTheme.colors.darkestShade}
      data-dark-ink={euiTheme.colors.darkShade}
    />
  );
};

const illustrationColors = () => {
  const probe = screen.getByTestId('agentIllustrationThemeProbe');
  return {
    primary: probe.getAttribute('data-primary'),
    ink: probe.getAttribute('data-ink'),
    darkInk: probe.getAttribute('data-dark-ink'),
  };
};

describe('AgentIllustration', () => {
  it('paints the platform with the light theme primary and ink colors', () => {
    renderWithHomeContext(
      <>
        <AgentIllustration />
        <ThemeProbe />
      </>
    );

    const platform = screen.getByTestId('elasticsearchHomeAgentIllustrationPlatform');
    const { primary, ink } = illustrationColors();

    expect(platform).toHaveAttribute('fill', primary);
    expect(platform).toHaveAttribute('stroke', ink);
    expect(screen.getByTestId('elasticsearchHomeAgentIllustration').innerHTML).not.toMatch(
      /#(?:343741|36C2AE|2F62DA|E2528F|1E3A8A)/i
    );
  });

  it('switches the ink color in dark mode', () => {
    render(
      <EuiThemeProvider colorMode="dark">
        <I18nProvider>
          <AgentIllustration />
          <ThemeProbe />
        </I18nProvider>
      </EuiThemeProvider>
    );

    const platform = screen.getByTestId('elasticsearchHomeAgentIllustrationPlatform');
    const { primary, ink, darkInk } = illustrationColors();

    expect(platform).toHaveAttribute('fill', primary);
    expect(platform).toHaveAttribute('stroke', darkInk);
    expect(darkInk).not.toBe(ink);
  });
});
