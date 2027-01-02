/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { useKibanaServices } from '../hooks/use_kibana_services';
import { createUiSettingsMock } from '../test_utils/ui_settings_mock';
import { ApdexScore, ExperienceScore } from './apdex_score';

jest.mock('../hooks/use_kibana_services');

describe('ApdexScore', () => {
  beforeEach(() => {
    jest.mocked(useKibanaServices).mockReturnValue({
      uiSettings: createUiSettingsMock(),
    } as unknown as ReturnType<typeof useKibanaServices>);
  });

  it.each([
    [0.95, '0.95', 'good', 'Good'],
    [0.8, '0.80', 'fair', 'Fair'],
    [0.51, '0.51', 'poor', 'Poor'],
  ])('shows %s as %s, rated %s', async (score, text, rating, label) => {
    render(<ApdexScore score={score} samples={30} data-test-subj="score" />);

    const element = screen.getByTestId('score');
    expect(element).toHaveTextContent(text);
    expect(element).toHaveAttribute('data-rating', rating);

    fireEvent.mouseOver(element);
    expect(await screen.findByRole('tooltip')).toHaveTextContent(label);
  });

  it('shows the score unrated below the minimum page loads, with their count on hover', async () => {
    render(<ApdexScore score={0.51} samples={29} data-test-subj="score" />);

    const element = screen.getByTestId('score');
    expect(element).toHaveTextContent('0.51');
    expect(element).toHaveAttribute('data-rating', 'unrated');

    fireEvent.mouseOver(element);
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      'Too few page loads to rate (29 page loads)'
    );
  });
});

describe('ExperienceScore', () => {
  beforeEach(() => {
    jest.mocked(useKibanaServices).mockReturnValue({
      uiSettings: createUiSettingsMock(),
    } as unknown as ReturnType<typeof useKibanaServices>);
  });

  it('rates the score from 30 sessions', () => {
    render(<ExperienceScore score={0.6} samples={30} data-test-subj="score" />);

    expect(screen.getByTestId('score')).toHaveAttribute('data-rating', 'poor');
  });

  it('shows the score unrated below 30 sessions, with their count on hover', async () => {
    render(<ExperienceScore score={0.6} samples={12} data-test-subj="score" />);

    const element = screen.getByTestId('score');
    expect(element).toHaveTextContent('0.60');
    expect(element).toHaveAttribute('data-rating', 'unrated');

    fireEvent.mouseOver(element);
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      'Too few sessions to rate (12 sessions)'
    );
  });
});
