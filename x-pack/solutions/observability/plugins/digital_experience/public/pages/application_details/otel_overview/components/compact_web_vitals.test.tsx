/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { NO_WEB_VITALS } from '../../../../../common/core_web_vitals';
import { useKibanaServices } from '../../../../hooks/use_kibana_services';
import { createUiSettingsMock } from '../../../../test_utils/ui_settings_mock';
import { CompactWebVitals } from './compact_web_vitals';

jest.mock('../../../../hooks/use_kibana_services');

beforeEach(() => {
  jest.mocked(useKibanaServices).mockReturnValue({
    uiSettings: createUiSettingsMock(),
  } as unknown as ReturnType<typeof useKibanaServices>);
});

describe('CompactWebVitals', () => {
  it('shows each vital with its rating color, its poor share and its measurements', () => {
    render(
      <CompactWebVitals
        webVitals={{
          ...NO_WEB_VITALS,
          lcp: {
            p75Ms: 2690,
            sampleCount: 344,
            ratings: { good: 0.72, needsImprovement: 0.21, poor: 0.07 },
          },
          inp: {
            p75Ms: 174,
            sampleCount: 309,
            ratings: { good: 0.85, needsImprovement: 0.14, poor: 0.01 },
          },
          cls: { p75: 0.024, sampleCount: 6, ratings: { good: 1, needsImprovement: 0, poor: 0 } },
        }}
      />,
      { wrapper: EuiProvider }
    );

    expect(screen.getByTestId('digitalExperienceCompactVitalValue-lcp')).toHaveAttribute(
      'data-rating',
      'needsImprovement'
    );
    expect(screen.getByTestId('digitalExperienceCompactVitalValue-inp')).toHaveAttribute(
      'data-rating',
      'good'
    );
    expect(screen.getByText(/7% poor · 344 measurements/)).toBeInTheDocument();
    // Six measurements are too few to show a percentile
    expect(screen.queryByTestId('digitalExperienceCompactVitalValue-cls')).not.toBeInTheDocument();
    expect(screen.getByText('6 measurements')).toBeInTheDocument();
  });
});
