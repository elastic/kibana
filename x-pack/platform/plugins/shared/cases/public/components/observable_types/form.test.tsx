/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';

import { renderWithTestingProviders } from '../../common/mock';
import { ObservableTypesForm, type ObservableTypesFormProps } from './form';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { FormState } from '../configure_cases/flyout';
import type { ObservableTypeConfiguration } from '../../../common/types/domain/configure/v1';
import type { ObservableTypeFormValue } from './observable_type_rows';
import {
  MAX_CUSTOM_OBSERVABLE_TYPES_LABEL_LENGTH,
  MAX_OBSERVABLE_TYPE_VALUE_PATTERN_LENGTH,
} from '../../../common/constants';

describe('ObservableTypesForm ', () => {
  const props: ObservableTypesFormProps = {
    onChange: jest.fn(),
    initialValue: null,
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders correctly', async () => {
    renderWithTestingProviders(<ObservableTypesForm {...props} />);
    expect(await screen.findByTestId('observable-types-form')).toBeInTheDocument();
  });

  describe('when initial value is set', () => {
    let formState: FormState<ObservableTypeConfiguration>;
    const onChangeState = (state: FormState<ObservableTypeConfiguration>) => (formState = state);

    it('should pass initial key to onChange handler', async () => {
      renderWithTestingProviders(
        <ObservableTypesForm
          onChange={onChangeState}
          initialValue={{ key: 'initial-key', label: 'initial label' }}
        />
      );

      await waitFor(() => {
        expect(formState).not.toBeUndefined();
      });

      const labelInput = await screen.findByTestId('observable-type-label-input');

      expect(labelInput).toBeInTheDocument();

      fireEvent.change(labelInput, {
        target: { value: 'changed label' },
      });

      const { data, isValid } = await formState!.submit();

      expect(isValid).toEqual(true);
      expect(data.key).toEqual('initial-key');
      expect(data.label).toEqual('changed label');
    });

    it('should not allow invalid labels', async () => {
      renderWithTestingProviders(
        <ObservableTypesForm
          onChange={onChangeState}
          initialValue={{ key: 'initial-key', label: 'initial label' }}
        />
      );

      await waitFor(() => {
        expect(formState).not.toBeUndefined();
      });

      const labelInput = await screen.findByTestId('observable-type-label-input');

      expect(labelInput).toBeInTheDocument();

      fireEvent.change(labelInput, {
        target: { value: '' },
      });

      const { isValid } = await formState!.submit();

      expect(isValid).toEqual(false);

      fireEvent.change(labelInput, {
        target: { value: 'a'.repeat(MAX_CUSTOM_OBSERVABLE_TYPES_LABEL_LENGTH + 1) },
      });

      const { isValid: isValidWithTooLongLabel } = await formState!.submit();

      expect(isValidWithTooLongLabel).toEqual(false);
    });
  });

  describe('when initial value is missing', () => {
    it('should pass generated key to onChange handler', async () => {
      let formState: FormState<ObservableTypeConfiguration>;

      const onChangeState = (state: FormState<ObservableTypeConfiguration>) => (formState = state);

      renderWithTestingProviders(
        <ObservableTypesForm initialValue={null} onChange={onChangeState} />
      );

      await waitFor(() => {
        expect(formState).not.toBeUndefined();
      });

      const labelInput = await screen.findByTestId('observable-type-label-input');

      expect(labelInput).toBeInTheDocument();

      fireEvent.change(labelInput, {
        target: { value: 'changed label' },
      });

      const { data, isValid } = await formState!.submit();

      expect(isValid).toEqual(true);
      expect(data.key).toEqual(expect.any(String));
      expect(data.label).toEqual('changed label');
    });
  });
});

describe('ObservableTypesForm value pattern visibility', () => {
  it('shows the value pattern input by default', async () => {
    renderWithTestingProviders(<ObservableTypesForm onChange={jest.fn()} initialValue={null} />);

    expect(await screen.findByTestId('observable-type-value-pattern-input')).toBeInTheDocument();
  });

  it('hides the value pattern input and submits no pattern when showValuePattern is false', async () => {
    let formState: FormState<ObservableTypeFormValue> | undefined;
    renderWithTestingProviders(
      <ObservableTypesForm
        onChange={(state) => (formState = state)}
        initialValue={{ key: 'initial-key', label: 'initial label', valuePattern: '^E\\d+$' }}
        showValuePattern={false}
      />
    );

    expect(await screen.findByTestId('observable-type-label-input')).toBeInTheDocument();
    expect(screen.queryByTestId('observable-type-value-pattern-input')).not.toBeInTheDocument();
    await waitFor(() => expect(formState).not.toBeUndefined());
    const { data, isValid } = await formState!.submit();

    expect(isValid).toBe(true);
    expect(data).not.toHaveProperty('valuePattern');
  });
});

describe('ObservableTypesForm value pattern', () => {
  const setup = async (valuePattern: string) => {
    let formState: FormState<ObservableTypeFormValue> | undefined;
    renderWithTestingProviders(
      <ObservableTypesForm
        onChange={(state) => (formState = state)}
        initialValue={{ key: 'initial-key', label: 'initial label' }}
      />
    );
    await waitFor(() => expect(formState).not.toBeUndefined());
    fireEvent.change(await screen.findByTestId('observable-type-value-pattern-input'), {
      target: { value: valuePattern },
    });
    return formState;
  };

  it('accepts a valid RE2 pattern', async () => {
    const formState = await setup('^E\\d{6}$');
    const { data, isValid } = await formState!.submit();

    expect(isValid).toBe(true);
    expect(data.valuePattern).toBe('^E\\d{6}$');
  });

  it('rejects a pattern that RE2 does not support', async () => {
    const formState = await setup('(?=a)a');
    const { isValid } = await formState!.submit();

    expect(isValid).toBe(false);
    expect(await screen.findByText(/not a valid regular expression/)).toBeInTheDocument();
  });

  it('rejects a pattern that is too long', async () => {
    const formState = await setup('a'.repeat(MAX_OBSERVABLE_TYPE_VALUE_PATTERN_LENGTH + 1));
    const { isValid } = await formState!.submit();

    expect(isValid).toBe(false);
  });
});

describe('ObservableTypesForm value pattern length', () => {
  it('counts the spaces of the pattern', async () => {
    let formState: FormState<ObservableTypeFormValue> | undefined;
    renderWithTestingProviders(
      <ObservableTypesForm
        onChange={(state) => (formState = state)}
        initialValue={{ key: 'initial-key', label: 'initial label' }}
      />
    );
    await waitFor(() => expect(formState).not.toBeUndefined());
    fireEvent.change(await screen.findByTestId('observable-type-value-pattern-input'), {
      target: { value: `${'a'.repeat(MAX_OBSERVABLE_TYPE_VALUE_PATTERN_LENGTH)} ` },
    });

    const { isValid } = await formState!.submit();

    expect(isValid).toBe(false);
  });

  describe('fields to extract from', () => {
    let formState: FormState<ObservableTypeFormValue>;
    const onChangeState = (state: FormState<ObservableTypeFormValue>) => (formState = state);

    it('returns the fields of the initial value on submit', async () => {
      renderWithTestingProviders(
        <ObservableTypesForm
          onChange={onChangeState}
          initialValue={{
            key: 'initial-key',
            label: 'initial label',
            paths: [{ path: 'user.badge', enabled: true }],
          }}
        />
      );

      expect(await screen.findByTestId('observable-type-path-input-initial-key')).toBeVisible();

      await waitFor(() => expect(formState).not.toBeUndefined());
      const { data } = await formState.submit();

      expect(data.paths).toEqual([{ path: 'user.badge', enabled: true }]);
    });

    it('returns a field that the user adds before the save', async () => {
      renderWithTestingProviders(
        <ObservableTypesForm
          onChange={onChangeState}
          initialValue={{ key: 'initial-key', label: 'initial label' }}
        />
      );

      const input = within(await screen.findByTestId('observable-type-path-input-initial-key'));
      await userEvent.type(input.getByRole('combobox'), 'user.badge{Enter}');
      await waitFor(() =>
        expect(screen.getByTestId('observable-type-path-name')).toHaveTextContent('user.badge')
      );

      const { data } = await formState.submit();

      expect(data.paths).toEqual([{ path: 'user.badge', enabled: true }]);
    });

    it('does not show the fields when auto-extraction is not available', async () => {
      renderWithTestingProviders(
        <ObservableTypesForm
          onChange={onChangeState}
          initialValue={null}
          showValuePattern={false}
        />
      );

      expect(await screen.findByTestId('observable-types-form')).toBeInTheDocument();
      expect(screen.queryByTestId('observable-types-form-paths')).not.toBeInTheDocument();
    });
  });
});
