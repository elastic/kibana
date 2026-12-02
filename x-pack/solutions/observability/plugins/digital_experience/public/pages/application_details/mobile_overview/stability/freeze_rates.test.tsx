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

jest.mock('../../../../hooks/use_formatters', () => ({
  ...jest.requireActual('../../../../hooks/use_formatters'),
  useFormatters: jest.fn(),
}));

const ANR: MobileFreezeRatesResponse['anr'] = {
  isDaily: true,
  histogram: { interval: { value: 1, unit: 'd' }, start: 0, end: 0 },
  points: [],
  rate: 0.003,
};

const HANG: MobileFreezeRatesResponse['hang'] = {
  users: 200,
  sessions: 1000,
  userRate: 0.1,
  sessionRate: 0.05,
};

const renderRates = ({
  anr = ANR,
  hang = HANG,
}: Partial<Pick<MobileFreezeRatesResponse, 'anr' | 'hang'>> = {}) =>
  render(<FreezeRates anr={anr} hang={hang} />, {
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
  it("shows Android's ANR rate and iOS's shares of users and sessions with a hang", () => {
    renderRates();

    expect(screen.getByTestId('digitalExperienceMobileAnrRate')).toHaveTextContent(
      /User-perceived ANR rate.*0\.3%/
    );
    expect(screen.getByTestId('digitalExperienceMobileHangUserRate')).toHaveTextContent(
      /iOS users with a hang.*10%/
    );
    expect(screen.getByTestId('digitalExperienceMobileHangSessionRate')).toHaveTextContent(
      /iOS sessions with a hang.*5%/
    );
  });

  it('leaves out the rates of a platform without users', () => {
    renderRates({
      anr: { ...ANR, rate: null },
      hang: { users: 0, sessions: 0, userRate: null, sessionRate: null },
    });

    expect(screen.queryByTestId('digitalExperienceMobileAnrRate')).toBeNull();
    expect(screen.queryByTestId('digitalExperienceMobileHangUserRate')).toBeNull();
    expect(screen.queryByTestId('digitalExperienceMobileHangSessionRate')).toBeNull();
  });
});
