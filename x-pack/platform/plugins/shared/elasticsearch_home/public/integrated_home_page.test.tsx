/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { screen } from '@testing-library/react';
import { useEuiTheme } from '@elastic/eui';
import { renderWithHomeContext } from './test_utils';
import { IntegratedHomePage } from './integrated_home_page';

jest.mock('./components/integrated_home_header', () => ({
  IntegratedHomeHeader: () => <div data-test-subj="integratedHomeHeader" />,
}));
jest.mock('./components/onboarding_wizard_cards', () => ({
  OnboardingWizardCards: () => <div data-test-subj="onboardingWizardCards" />,
}));

const DOCS_URL = 'https://elastic.co/docs/vector-database';
const DOCS_LABEL = 'Learn more about Elasticsearch Vector Database';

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

describe('IntegratedHomePage', () => {
  const renderPage = (colorMode?: 'light' | 'dark') =>
    renderWithHomeContext(
      <>
        <IntegratedHomePage />
        <ThemeProbe />
      </>,
      {
        colorMode,
        config: { docsLink: { href: DOCS_URL, label: DOCS_LABEL } },
      }
    );

  it('renders the project name and logo, the header, and the onboarding wizard cards', () => {
    renderPage();

    expect(screen.getByTestId('elasticsearchHomeProjectBadge')).toBeInTheDocument();
    expect(screen.getByTestId('elasticsearchHomeProjectName')).toHaveTextContent('Project');
    expect(screen.getByTestId('integratedHomeHeader')).toBeInTheDocument();
    expect(screen.getByTestId('onboardingWizardCards')).toBeInTheDocument();
  });

  it('paints the dot field with the theme filled text color', () => {
    renderPage();

    expect(screen.getByTestId('elasticsearchHomeHeaderBackground')).toHaveStyle({
      backgroundColor: filledTextColor(),
      opacity: '0.5',
    });
  });

  it('switches the dot field color in dark mode', () => {
    const { unmount } = renderPage();
    const lightFill = filledTextColor();
    unmount();

    renderPage('dark');

    const darkFill = filledTextColor();
    expect(darkFill).not.toBe(lightFill);
    expect(screen.getByTestId('elasticsearchHomeHeaderBackground')).toHaveStyle({
      backgroundColor: darkFill,
      opacity: '0.5',
    });
  });

  it("links to the host's documentation, namespaced under its telemetry prefix", () => {
    renderPage();

    const link = screen.getByTestId('elasticsearchHomeDocumentationLink');
    expect(link).toHaveAttribute('href', DOCS_URL);
    expect(link).toHaveTextContent(DOCS_LABEL);
    expect(link).toHaveAttribute('data-telemetry-id', 'testHost-home-documentationLink');
  });
});
