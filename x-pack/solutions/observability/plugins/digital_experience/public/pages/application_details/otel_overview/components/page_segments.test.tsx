/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { NO_WEB_VITALS } from '../../../../../common/core_web_vitals';
import type { PageSegment } from '../../../../../common/types/overview';
import type { WebVitals } from '../../../../../common/types/applications';
import { useKibanaServices } from '../../../../hooks/use_kibana_services';
import { createUiSettingsMock } from '../../../../test_utils/ui_settings_mock';
import { PageSegments, segmentRowsOf, worstVitalOf } from './page_segments';

jest.mock('../../../../hooks/use_kibana_services');

const segment = (
  name: string,
  lcp: [number, number],
  inp: [number, number] = [0, 0]
): PageSegment => ({
  name,
  vitals: {
    lcp: { samples: lcp[0], poor: lcp[1] },
    inp: { samples: inp[0], poor: inp[1] },
    cls: { samples: 0, poor: 0 },
  },
});

const vitals = (lcpPoor: number, inpPoor: number): WebVitals => ({
  ...NO_WEB_VITALS,
  lcp: {
    p75Ms: 2600,
    sampleCount: 300,
    ratings: { good: 0.7, needsImprovement: 0.3 - lcpPoor, poor: lcpPoor },
  },
  inp: {
    p75Ms: 150,
    sampleCount: 300,
    ratings: { good: 0.9, needsImprovement: 0.1 - inpPoor, poor: inpPoor },
  },
});

const SEGMENTS = {
  appVersion: [segment('4.12.0', [200, 18]), segment('4.13.0', [140, 6])],
  browser: [
    segment('Chrome', [160, 22], [100, 10]),
    segment('Safari', [60, 0]),
    segment('Opera', [5, 5]),
  ],
  os: [],
  device: [],
  country: [segment('IN', [50, 13]), segment('US', [40, 0])],
};

beforeEach(() => {
  jest.mocked(useKibanaServices).mockReturnValue({
    uiSettings: createUiSettingsMock(),
  } as unknown as ReturnType<typeof useKibanaServices>);
});

describe('segmentRowsOf', () => {
  it('lists the values with enough measurements, where the vital is poor most often first', () => {
    expect(segmentRowsOf(SEGMENTS.browser, 'lcp', 0.07).map(({ name }) => name)).toEqual([
      'Chrome',
      'Safari',
    ]);
  });

  it('marks a value poor much more often than the page as a whole', () => {
    const [india, unitedStates] = segmentRowsOf(SEGMENTS.country, 'lcp', 0.07);

    expect(india).toMatchObject({ name: 'IN', share: 0.26, isWorse: true });
    expect(unitedStates.isWorse).toBe(false);
  });

  it('does not mark a value whose share is higher by too little to matter', () => {
    expect(segmentRowsOf([segment('A', [100, 1])], 'lcp', 0.005)[0].isWorse).toBe(false);
  });

  it('marks nothing when the page as a whole has too few measurements to compare to', () => {
    expect(segmentRowsOf(SEGMENTS.country, 'lcp', null).some(({ isWorse }) => isWorse)).toBe(false);
  });
});

describe('worstVitalOf', () => {
  it('starts on the vital the page is poor on most often', () => {
    expect(worstVitalOf(vitals(0.07, 0.01))).toBe('lcp');
    expect(worstVitalOf(vitals(0.01, 0.05))).toBe('inp');
  });
});

describe('PageSegments', () => {
  const onSelect = jest.fn();
  const renderSegments = () =>
    render(
      <PageSegments segments={SEGMENTS} webVitals={vitals(0.07, 0.01)} onSelect={onSelect} />,
      { wrapper: EuiProvider }
    );

  it('lists each attribute, with country names, and marks the worse values', () => {
    renderSegments();

    const countries = screen.getByTestId('digitalExperiencePageSegments-country');
    expect(countries).toHaveTextContent('India');
    expect(within(countries).getAllByTestId('digitalExperiencePageSegment')[0]).toHaveAttribute(
      'data-worse',
      'true'
    );
    expect(screen.getByTestId('digitalExperiencePageSegments-os')).toHaveTextContent(
      'No value with enough measurements.'
    );
  });

  it('selects a value by its filter value, not its label', () => {
    renderSegments();

    fireEvent.click(screen.getByTestId('digitalExperiencePageSegmentFilter-country-IN'));

    expect(onSelect).toHaveBeenCalledWith({ dimension: 'country', value: 'IN' });
  });

  it('breaks another vital down when picked', () => {
    renderSegments();

    fireEvent.click(screen.getByTestId('digitalExperiencePageSegmentsVital-inp'));

    // Only Chrome has INP measurements
    expect(screen.getByTestId('digitalExperiencePageSegments-browser')).toHaveTextContent('Chrome');
    expect(screen.getByTestId('digitalExperiencePageSegments-browser')).not.toHaveTextContent(
      'Safari'
    );
  });
});
