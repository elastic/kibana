/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import {
  DETONATION_STATUS_STEPS_TEST_ID,
  StatusSteps,
  detonationStatusStepTestId,
} from './status_steps';
import { DETONATION_STEPS, REPORT } from '../report_data';

jest.mock('../report_data', () => ({
  ...jest.requireActual('../report_data'),
  REPORT: { ...jest.requireActual('../report_data').REPORT },
}));

const renderSteps = () =>
  render(
    <EuiProvider>
      <StatusSteps />
    </EuiProvider>
  );

describe('<StatusSteps />', () => {
  afterEach(() => {
    REPORT.verdict = 'Malicious';
  });

  it('shows the steps in order: submitted, in progress, completed, verdict', () => {
    const { getByTestId } = renderSteps();

    const steps = getByTestId(DETONATION_STATUS_STEPS_TEST_ID).querySelectorAll('li');
    expect([...steps].map((step) => step.querySelector('strong')?.textContent)).toEqual([
      'Submitted',
      'In progress',
      'Completed',
      'Verdict',
    ]);
  });

  it('shows when each step happened, with a detail', () => {
    const { getByTestId } = renderSteps();

    DETONATION_STEPS.forEach(({ id, time, detail }) => {
      expect(getByTestId(detonationStatusStepTestId(id))).toHaveTextContent(time);
      expect(getByTestId(detonationStatusStepTestId(id))).toHaveTextContent(detail);
    });
  });

  it('ends with the verdict and the threat score', () => {
    const { getByTestId } = renderSteps();

    expect(getByTestId(detonationStatusStepTestId('verdict'))).toHaveTextContent(
      `${REPORT.verdict}${REPORT.score}/100`
    );
  });

  it.each([
    ['Malicious', 'danger', 'warning'],
    ['Suspicious', 'warning', 'warning'],
    ['Benign', 'success', 'checkCircleFill'],
  ] as const)('shows a %s verdict as %s', (verdict, color, icon) => {
    REPORT.verdict = verdict;
    const { getByTestId } = renderSteps();

    const verdictIcon = getByTestId(detonationStatusStepTestId('verdict')).querySelector(
      '[data-euiicon-type]'
    );
    expect(verdictIcon).toHaveAttribute('data-euiicon-type', icon);
    expect(verdictIcon).toHaveAttribute('color', color);
  });

  it('has a label for assistive technology', () => {
    const { getByRole } = renderSteps();

    expect(getByRole('list', { name: 'Detonation status' })).toBeInTheDocument();
  });
});
