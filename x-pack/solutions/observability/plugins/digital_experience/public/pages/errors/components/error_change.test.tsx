/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiProvider } from '@elastic/eui';
import { render, screen } from '@testing-library/react';
import { createUiSettingsMock } from '../../../test_utils/ui_settings_mock';
import { ErrorChange } from './error_change';

const mockUiSettings = createUiSettingsMock();
jest.mock('../../../hooks/use_kibana_services', () => ({
  useKibanaServices: () => ({ uiSettings: mockUiSettings }),
}));

describe('ErrorChange', () => {
  it.each<[number, number, string]>([
    [15, 10, '+50%'],
    [2, 3, '-33.3%'],
    [0, 10, '-100%'],
    [10, 10, '0%'],
    [1, 0, 'From 0'],
    [0, 0, '—'],
  ])('compares %i occurrences with %i in the previous period', (current, previous, label) => {
    render(<ErrorChange current={current} previous={previous} />, { wrapper: EuiProvider });
    expect(screen.getByText(label)).toBeInTheDocument();
  });
});
