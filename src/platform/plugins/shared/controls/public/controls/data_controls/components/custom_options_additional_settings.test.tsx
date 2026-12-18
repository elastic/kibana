/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { CustomOptionsAdditionalSettings } from './custom_options_additional_settings';

describe('CustomOptionsAdditionalSettings', () => {
  const VALIDATION_SWITCH = 'dataControl__ignoreValidationsAdditionalSetting';
  const GLOBAL_FILTERS_SWITCH = 'dataControl__useGlobalFiltersAdditionalSetting';

  it('validates selections, and uses the global filters, by default', () => {
    render(<CustomOptionsAdditionalSettings initialState={{}} updateState={jest.fn()} />);

    expect(screen.getByTestId(VALIDATION_SWITCH)).toBeChecked();
    expect(screen.getByTestId(GLOBAL_FILTERS_SWITCH)).toBeChecked();
  });

  it('shows validation as off when the control ignores validations', () => {
    render(
      <CustomOptionsAdditionalSettings
        initialState={{ ignore_validations: true }}
        updateState={jest.fn()}
      />
    );

    expect(screen.getByTestId(VALIDATION_SWITCH)).not.toBeChecked();
  });

  it('ignores validations when the validation switch is turned off, and validates again when it is turned on', async () => {
    const updateState = jest.fn();
    render(<CustomOptionsAdditionalSettings initialState={{}} updateState={updateState} />);

    await userEvent.click(screen.getByTestId(VALIDATION_SWITCH));
    expect(updateState).toHaveBeenLastCalledWith({ ignore_validations: true });
    expect(screen.getByTestId(VALIDATION_SWITCH)).not.toBeChecked();

    await userEvent.click(screen.getByTestId(VALIDATION_SWITCH));
    expect(updateState).toHaveBeenLastCalledWith({ ignore_validations: false });
    expect(screen.getByTestId(VALIDATION_SWITCH)).toBeChecked();
  });
});
