/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import type { MobileFreezeRatesResponse } from '../../../../../common/types/mobile';
import { createFormatters, useFormatters } from '../../../../hooks/use_formatters';
import { createUiSettingsMock } from '../../../../test_utils/ui_settings_mock';
import { FreezeRates } from './freeze_rates';

jest.mock('@elastic/eui', () => ({
  ...jest.requireActual('@elastic/eui'),
  EuiTextColor: ({ color, children }: { color: string; children: React.ReactNode }) => (
    <span data-test-subj={`textColor-${color}`}>{children}</span>
  ),
}));

jest.mock('../../../../hooks/use_formatters', () => ({
  ...jest.requireActual('../../../../hooks/use_formatters'),
  useFormatters: jest.fn(),
}));

const ANR: MobileFreezeRatesResponse['anr'] = {
  hasUsers: true,
  isReported: true,
  isDaily: true,
  histogram: { interval: { value: 1, unit: 'd' }, start: 0, end: 0 },
  points: [],
  rate: 0.003,
};

const HANG: MobileFreezeRatesResponse['hang'] = {
  isReported: true,
  users: 200,
  sessions: 1000,
  userRate: 0.1,
  sessionRate: 0.05,
};

const NO_HANG_USERS: MobileFreezeRatesResponse['hang'] = {
  isReported: true,
  users: 0,
  sessions: 0,
  userRate: null,
  sessionRate: null,
};

const renderRates = (
  anr: MobileFreezeRatesResponse['anr'] = ANR,
  hang = HANG,
  { showsAndroid = true, showsIos = true } = {}
) =>
  render(<FreezeRates anr={anr} hang={hang} showsAndroid={showsAndroid} showsIos={showsIos} />, {
    wrapper: ({ children }) => (
      <I18nProvider>
        <EuiProvider>{children}</EuiProvider>
      </I18nProvider>
    ),
  });

beforeEach(() => {
  jest.mocked(useFormatters).mockReturnValue(createFormatters(createUiSettingsMock()));
});

describe('FreezeRates', () => {
  it("shows Android's user-perceived ANR rate with two decimals", () => {
    renderRates();

    expect(screen.getByTestId('digitalExperienceMobileAnrRate')).toHaveTextContent(
      /User-perceived ANR rate.*0\.30%/
    );
  });

  it("colors the ANR rate as danger only above Google Play's threshold", () => {
    const { rerender } = renderRates({ ...ANR, rate: 0.0047 });
    expect(screen.getByTestId('textColor-default')).toHaveTextContent('0.47%');

    rerender(<FreezeRates anr={{ ...ANR, rate: 0.0048 }} hang={HANG} showsAndroid showsIos />);
    expect(screen.getByTestId('textColor-danger')).toHaveTextContent('0.48%');
  });

  it("shows iOS's shares of users and sessions with a hang", () => {
    renderRates();

    expect(screen.getByTestId('digitalExperienceMobileHangUserRate')).toHaveTextContent(
      /iOS users with a hang.*10\.00%/
    );
    expect(screen.getByTestId('digitalExperienceMobileHangSessionRate')).toHaveTextContent(
      /iOS sessions with a hang.*5\.00%/
    );
  });

  it('says there is not enough data for an ANR rate without a day of enough users', () => {
    renderRates({ ...ANR, rate: null });

    expect(screen.getByTestId('digitalExperienceMobileAnrRate')).toHaveTextContent(
      'Not enough data'
    );
  });

  it('says there is not enough data for a hang share below the users or sessions it needs', () => {
    renderRates(ANR, { ...HANG, userRate: null });

    expect(screen.getByTestId('digitalExperienceMobileHangUserRate')).toHaveTextContent(
      'Not enough data'
    );
    expect(screen.getByTestId('digitalExperienceMobileHangSessionRate')).toHaveTextContent('5.00%');
  });

  it('leaves out the rates of a platform not shown', () => {
    renderRates(ANR, NO_HANG_USERS, { showsAndroid: false, showsIos: false });

    expect(screen.queryByTestId('digitalExperienceMobileAnrRate')).toBeNull();
    expect(screen.queryByTestId('digitalExperienceMobileHangUserRate')).toBeNull();
    expect(screen.queryByTestId('digitalExperienceMobileHangSessionRate')).toBeNull();
  });
});
