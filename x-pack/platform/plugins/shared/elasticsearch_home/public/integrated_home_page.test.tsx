/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { screen } from '@testing-library/react';
import { cloudMock } from '@kbn/cloud-plugin/public/mocks';
import { renderWithHomeContext } from './test_utils';
import { IntegratedHomePage } from './integrated_home_page';

jest.mock('./components/integrated_connection_details', () => ({
  IntegratedConnectionDetails: () => <div data-test-subj="elasticsearchHomeConnectionDetails" />,
}));
jest.mock('./components/onboarding_wizard_cards', () => ({
  OnboardingWizardCards: () => <div data-test-subj="onboardingWizardCards" />,
}));

const DOCS_URL = 'https://elastic.co/docs/vector-database';
const DOCS_LABEL = 'Learn more about Elasticsearch Vector Database';

describe('IntegratedHomePage', () => {
  const renderPage = ({ isServerlessEnabled = false }: { isServerlessEnabled?: boolean } = {}) => {
    const cloud = cloudMock.createStart();
    cloud.isServerlessEnabled = isServerlessEnabled;

    return renderWithHomeContext(<IntegratedHomePage />, {
      services: { cloud },
      config: { docsLink: { href: DOCS_URL, label: DOCS_LABEL } },
    });
  };

  it('renders the header and the onboarding wizard cards', () => {
    renderPage();

    expect(screen.getByTestId('elasticsearchHomeHeader')).toBeInTheDocument();
    expect(screen.getByTestId('onboardingWizardCards')).toBeInTheDocument();
  });

  it('renders the project-ready heading on serverless', () => {
    renderPage({ isServerlessEnabled: true });

    expect(
      screen.getByRole('heading', { level: 1, name: 'Your project is ready for data.' })
    ).toBeInTheDocument();
  });

  it('renders the cluster-ready heading outside serverless', () => {
    renderPage();

    expect(
      screen.getByRole('heading', { level: 1, name: 'Your cluster is ready for data.' })
    ).toBeInTheDocument();
  });

  it("links to the host's documentation, namespaced under its telemetry prefix", () => {
    renderPage();

    const link = screen.getByTestId('elasticsearchHomeDocumentationLink');
    expect(link).toHaveAttribute('href', DOCS_URL);
    expect(link).toHaveTextContent(DOCS_LABEL);
    expect(link).toHaveAttribute('data-telemetry-id', 'testHost-home-documentationLink');
  });
});
