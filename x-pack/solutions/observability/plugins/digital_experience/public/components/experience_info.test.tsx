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
import { ApdexInfo, MobileRatingInfo, WebRatingInfo } from './experience_info';

jest.mock('../hooks/use_kibana_services');

beforeEach(() => {
  jest.mocked(useKibanaServices).mockReturnValue({
    uiSettings: createUiSettingsMock(),
  } as unknown as ReturnType<typeof useKibanaServices>);
});

const renderWithI18n = (ui: React.ReactElement) => render(<I18nProvider>{ui}</I18nProvider>);

describe('ApdexInfo', () => {
  it('shows the formula, the bands with this T, and that only full page loads count', () => {
    renderWithI18n(<ApdexInfo thresholdMs={2500} isDefault={false} />);

    fireEvent.click(screen.getByTestId('digitalExperienceApdexInfo'));

    const content = screen.getByTestId('digitalExperienceApdexInfoContent');
    expect(content).toHaveTextContent('Apdex = (satisfied + tolerating / 2) / page loads');
    expect(content).toHaveTextContent('Score: Good from 0.85, Fair from 0.70, Poor below 0.70.');
    expect(content).toHaveTextContent('Satisfied: load time up to 2.5 s (T)');
    expect(content).toHaveTextContent('Tolerating: above 2.5 s and up to 10 s (4T)');
    expect(content).toHaveTextContent('Frustrated: above 10 s');
    expect(content).toHaveTextContent('T = 2.5 s.');
    expect(content).not.toHaveTextContent('default');
    expect(content).toHaveTextContent('Only full page loads count.');
    expect(screen.getByRole('link', { name: /About Apdex/ })).toHaveAttribute('href');
  });

  it('says when T is the default', () => {
    renderWithI18n(<ApdexInfo thresholdMs={3000} isDefault />);

    fireEvent.click(screen.getByTestId('digitalExperienceApdexInfo'));

    expect(screen.getByTestId('digitalExperienceApdexInfoContent')).toHaveTextContent(
      'T = 3 s (default).'
    );
  });

  it('states the bands in T, set per application, without a threshold', () => {
    renderWithI18n(<ApdexInfo />);

    fireEvent.click(screen.getByTestId('digitalExperienceApdexInfo'));

    const content = screen.getByTestId('digitalExperienceApdexInfoContent');
    expect(content).toHaveTextContent('Satisfied: load time up to T');
    expect(content).toHaveTextContent('Tolerating: above T and up to 4T');
    expect(content).toHaveTextContent('Frustrated: above 4T');
    expect(content).toHaveTextContent('T is set per application on its Overview, 3 s by default.');
  });
});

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

describe('MobileRatingInfo', () => {
  it('states the rules', () => {
    renderWithI18n(<MobileRatingInfo />);

    fireEvent.click(screen.getByTestId('digitalExperienceMobileRatingInfo'));

    const content = screen.getByTestId('digitalExperienceMobileRatingInfoContent');
    expect(content).toHaveTextContent('Frustrated: a crash, a perceived ANR or a hang.');
    expect(content).toHaveTextContent('frustrated sessions out of all sessions');
    expect(content).not.toHaveTextContent('Tolerating');
  });
});
