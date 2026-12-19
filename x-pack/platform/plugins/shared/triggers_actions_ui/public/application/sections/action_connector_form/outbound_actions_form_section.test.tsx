/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react';
import { FormTestProvider } from '../../components/test_utils';
import { OutboundActionsFormSection } from './outbound_actions_form_section';

const SWITCH = 'outbound-actions-enabled-switch';
const WARNING = 'outbound-actions-disable-warning';

const renderSection = ({
  defaultValue,
  canSave = true,
  isEdit = true,
  wasEnabled = true,
  onBeforeTurnOff = jest.fn(),
  onTurnOn = jest.fn(),
  onSubmit,
}: {
  defaultValue?: Record<string, unknown>;
  canSave?: boolean;
  isEdit?: boolean;
  wasEnabled?: boolean;
  onBeforeTurnOff?: () => void;
  onTurnOn?: () => void;
  onSubmit?: jest.Mock;
} = {}) =>
  render(
    <FormTestProvider defaultValue={defaultValue} onSubmit={onSubmit}>
      <OutboundActionsFormSection
        canSave={canSave}
        isEdit={isEdit}
        wasEnabled={wasEnabled}
        onBeforeTurnOff={onBeforeTurnOff}
        onTurnOn={onTurnOn}
      />
    </FormTestProvider>
  );

describe('OutboundActionsFormSection', () => {
  it('shows the switch on by default', () => {
    const { getByTestId } = renderSection();

    expect(getByTestId(SWITCH)).toBeChecked();
  });

  it('shows the switch off when the form value is false', () => {
    const { getByTestId } = renderSection({ defaultValue: { isOutboundActionsEnabled: false } });

    expect(getByTestId(SWITCH)).not.toBeChecked();
  });

  it('disables the switch when the user cannot save', () => {
    const { getByTestId } = renderSection({ canSave: false });

    expect(getByTestId(SWITCH)).toBeDisabled();
  });

  it('calls onBeforeTurnOff before the switch turns off, and not when it turns on', async () => {
    const onBeforeTurnOff = jest.fn();
    const { getByTestId } = renderSection({ onBeforeTurnOff });

    fireEvent.click(getByTestId(SWITCH));
    await waitFor(() => expect(getByTestId(SWITCH)).not.toBeChecked());
    expect(onBeforeTurnOff).toHaveBeenCalledTimes(1);

    fireEvent.click(getByTestId(SWITCH));
    await waitFor(() => expect(getByTestId(SWITCH)).toBeChecked());
    expect(onBeforeTurnOff).toHaveBeenCalledTimes(1);
  });

  it('calls onTurnOn when the switch turns on, and not when it turns off', async () => {
    const onTurnOn = jest.fn();
    const { getByTestId } = renderSection({ onTurnOn });

    fireEvent.click(getByTestId(SWITCH));
    await waitFor(() => expect(getByTestId(SWITCH)).not.toBeChecked());
    expect(onTurnOn).not.toHaveBeenCalled();

    fireEvent.click(getByTestId(SWITCH));
    await waitFor(() => expect(getByTestId(SWITCH)).toBeChecked());
    expect(onTurnOn).toHaveBeenCalledTimes(1);
  });

  it('submits the value of the switch', async () => {
    const onSubmit = jest.fn();
    const { getByTestId } = renderSection({ onSubmit });

    fireEvent.click(getByTestId(SWITCH));
    await waitFor(() => expect(getByTestId(SWITCH)).not.toBeChecked());
    fireEvent.click(getByTestId('form-test-provide-submit'));

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({
        data: { isOutboundActionsEnabled: false },
        isValid: true,
      })
    );
  });

  describe('credentials warning', () => {
    it('shows when editing a connector that had outbound on and the switch turns off', async () => {
      const { getByTestId, queryByTestId } = renderSection();
      expect(queryByTestId(WARNING)).not.toBeInTheDocument();

      fireEvent.click(getByTestId(SWITCH));

      await waitFor(() => expect(getByTestId(WARNING)).toBeInTheDocument());
    });

    it('goes away when the switch turns back on', async () => {
      const { getByTestId, queryByTestId } = renderSection();

      fireEvent.click(getByTestId(SWITCH));
      await waitFor(() => expect(getByTestId(WARNING)).toBeInTheDocument());

      fireEvent.click(getByTestId(SWITCH));
      await waitFor(() => expect(queryByTestId(WARNING)).not.toBeInTheDocument());
    });

    it('does not show on create, where there are no stored credentials to lose', async () => {
      const { getByTestId, queryByTestId } = renderSection({ isEdit: false, wasEnabled: false });

      fireEvent.click(getByTestId(SWITCH));
      await waitFor(() => expect(getByTestId(SWITCH)).not.toBeChecked());

      expect(queryByTestId(WARNING)).not.toBeInTheDocument();
    });

    it('does not show for a connector that already had outbound off', () => {
      const { queryByTestId } = renderSection({
        defaultValue: { isOutboundActionsEnabled: false },
        wasEnabled: false,
      });

      expect(queryByTestId(WARNING)).not.toBeInTheDocument();
    });
  });
});
