/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render } from '../../../utils/testing/rtl_helpers';
import * as formContext from 'react-hook-form';
import { Disclaimer } from './disclaimer';
import type { ServiceLocations } from '../types';

export const mockLocation = {
  label: 'US Central',
  id: 'us_central',
  geo: {
    lat: 1,
    lon: 1,
  },
  url: 'url',
  isServiceManaged: true,
};
describe('<Disclaimer />', () => {
  beforeEach(() => {
    jest.spyOn(formContext, 'useFormContext').mockReturnValue({
      watch: () => [[mockLocation] as ServiceLocations],
    } as unknown as formContext.UseFormReturn);
  });

  it('shows the billing warning and data transfer disclaimer for a service-managed location', () => {
    const { getByText } = render(<Disclaimer />);

    expect(
      getByText(/Elastic-managed locations may incur additional charges/)
    ).toBeInTheDocument();
    expect(getByText(/You consent/)).toBeInTheDocument();
  });

  it('does not show either disclaimer for private locations', () => {
    jest.spyOn(formContext, 'useFormContext').mockReturnValue({
      watch: () => [[{ ...mockLocation, isServiceManaged: false }] as ServiceLocations],
    } as unknown as formContext.UseFormReturn);
    const { queryByText } = render(<Disclaimer />);

    expect(queryByText(/Elastic-managed locations may incur additional charges/)).toBeNull();
    expect(queryByText(/You consent/)).not.toBeInTheDocument();
  });
});
