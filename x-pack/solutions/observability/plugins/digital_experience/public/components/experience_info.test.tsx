/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { useKibanaServices } from '../hooks/use_kibana_services';
import { createUiSettingsMock } from '../test_utils/ui_settings_mock';
import { ExperienceScoreInfo, WebRatingInfo } from './experience_info';

jest.mock('../hooks/use_kibana_services');

beforeEach(() => {
  jest.mocked(useKibanaServices).mockReturnValue({
    uiSettings: createUiSettingsMock(),
  } as unknown as ReturnType<typeof useKibanaServices>);
});

const renderWithI18n = (ui: React.ReactElement) => render(<I18nProvider>{ui}</I18nProvider>);

describe('WebRatingInfo', () => {
  it('states the rules with the limits of this T', () => {
    renderWithI18n(<WebRatingInfo thresholdMs={3000} />);

    fireEvent.click(screen.getByTestId('digitalExperienceWebRatingInfo'));

    const content = screen.getByTestId('digitalExperienceWebRatingInfoContent');
    expect(content).toHaveTextContent('above 12 s');
    expect(content).toHaveTextContent('above 3 s');
    expect(content).toHaveTextContent('Good: everything else');
  });
});

describe('ExperienceScoreInfo', () => {
  const contentOf = (ui: React.ReactElement) => {
    renderWithI18n(ui);
    fireEvent.click(screen.getByTestId('digitalExperienceExperienceScoreInfo'));
    return screen.getByTestId('digitalExperienceExperienceScoreInfoContent');
  };

  it('shows the formula, the scale and the web rule with the limits of this T', () => {
    const content = contentOf(<ExperienceScoreInfo applicationType="web" thresholdMs={2000} />);

    expect(content).toHaveTextContent('Session Apdex = (good + tolerating / 2) / sessions');
    expect(content).toHaveTextContent('Score: Good from 0.85, Fair from 0.70, Poor below 0.70.');
    expect(content).toHaveTextContent('page load time (p75) above 8 s');
    expect(content).toHaveTextContent('page load time (p75) above 2 s');
  });

  it('states the web rule in T without a threshold', () => {
    const content = contentOf(<ExperienceScoreInfo applicationType="web" />);

    expect(content).toHaveTextContent('page load time (p75) above 4T');
    expect(content).toHaveTextContent('page load time (p75) above T,');
  });

  it('states the mobile rule', () => {
    const content = contentOf(<ExperienceScoreInfo applicationType="mobile" />);

    expect(content).toHaveTextContent('Frustrated: a crash, a perceived ANR or a hang.');
    expect(content).toHaveTextContent(
      'Tolerating: not frustrated, but a handled exception, a failed HTTP request, or an average cold start above 5 s.'
    );
    expect(content).toHaveTextContent('Good: everything else.');
  });
});
