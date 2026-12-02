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
  isDaily: true,
  histogram: { interval: { value: 1, unit: 'd' }, start: 0, end: 0 },
  points: [],
  rate: 0.003,
};

const renderRates = (anr: MobileFreezeRatesResponse['anr'] = ANR) =>
  render(<FreezeRates anr={anr} />, {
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

    rerender(<FreezeRates anr={{ ...ANR, rate: 0.0048 }} />);
    expect(screen.getByTestId('textColor-danger')).toHaveTextContent('0.48%');
  });

  it('leaves out the ANR rate without Android users', () => {
    renderRates({ ...ANR, rate: null });

    expect(screen.queryByTestId('digitalExperienceMobileAnrRate')).toBeNull();
  });
});
