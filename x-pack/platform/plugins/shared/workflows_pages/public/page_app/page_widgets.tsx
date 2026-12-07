/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiCheckbox,
  EuiCheckboxGroup,
  EuiFieldNumber,
  EuiFieldText,
  EuiRadioGroup,
  EuiSelect,
  EuiSwitch,
  EuiTextArea,
} from '@elastic/eui';
import type { RegistryWidgetsType, WidgetProps } from '@rjsf/utils';
import React from 'react';

const isInvalid = (rawErrors?: string[]): boolean => Boolean(rawErrors?.length);

const toText = (value: unknown): string =>
  value === undefined || value === null ? '' : String(value);

const optionPrefix = (id: string): string => `${id}-option-`;

const optionId = (id: string, index: number): string => `${optionPrefix(id)}${index}`;

const optionIndex = (id: string, selectedId: string): number =>
  Number(selectedId.slice(optionPrefix(id).length));

const TextField = ({
  id,
  value,
  placeholder,
  disabled,
  readonly,
  autofocus,
  rawErrors,
  options,
  onChange,
  onBlur,
  onFocus,
  type,
}: WidgetProps) => (
  <EuiFieldText
    id={id}
    type={type === 'email' ? 'email' : 'text'}
    value={toText(value)}
    placeholder={placeholder}
    disabled={disabled || readonly}
    autoFocus={autofocus}
    isInvalid={isInvalid(rawErrors)}
    fullWidth
    onChange={(event) =>
      onChange(event.target.value === '' ? options.emptyValue : event.target.value)
    }
    onBlur={(event) => onBlur(id, event.target.value)}
    onFocus={(event) => onFocus(id, event.target.value)}
  />
);

export const TextWidget = (props: WidgetProps) => <TextField {...props} type="text" />;

export const EmailWidget = (props: WidgetProps) => <TextField {...props} type="email" />;

export const TextareaWidget = ({
  id,
  value,
  placeholder,
  disabled,
  readonly,
  autofocus,
  rawErrors,
  options,
  onChange,
  onBlur,
  onFocus,
}: WidgetProps) => (
  <EuiTextArea
    id={id}
    value={toText(value)}
    placeholder={placeholder}
    disabled={disabled || readonly}
    autoFocus={autofocus}
    isInvalid={isInvalid(rawErrors)}
    rows={typeof options.rows === 'number' ? options.rows : 5}
    fullWidth
    onChange={(event) =>
      onChange(event.target.value === '' ? options.emptyValue : event.target.value)
    }
    onBlur={(event) => onBlur(id, event.target.value)}
    onFocus={(event) => onFocus(id, event.target.value)}
  />
);

export const UpDownWidget = ({
  id,
  value,
  placeholder,
  disabled,
  readonly,
  autofocus,
  rawErrors,
  options,
  onChange,
  onBlur,
  onFocus,
}: WidgetProps) => (
  <EuiFieldNumber
    id={id}
    value={typeof value === 'number' ? value : ''}
    placeholder={placeholder}
    disabled={disabled || readonly}
    autoFocus={autofocus}
    isInvalid={isInvalid(rawErrors)}
    fullWidth
    onChange={(event) =>
      onChange(event.target.value === '' ? options.emptyValue : Number(event.target.value))
    }
    onBlur={(event) => onBlur(id, event.target.value)}
    onFocus={(event) => onFocus(id, event.target.value)}
  />
);

export const RadioWidget = ({ id, value, disabled, readonly, options, onChange }: WidgetProps) => {
  const enumOptions = options.enumOptions ?? [];
  const selectedIndex = enumOptions.findIndex((option) => option.value === value);
  return (
    <EuiRadioGroup
      name={id}
      disabled={disabled || readonly}
      idSelected={selectedIndex >= 0 ? optionId(id, selectedIndex) : undefined}
      options={enumOptions.map((option, index) => ({
        id: optionId(id, index),
        label: option.label,
      }))}
      onChange={(selectedId) => onChange(enumOptions[optionIndex(id, selectedId)]?.value)}
    />
  );
};

export const SelectWidget = ({
  id,
  label,
  value,
  disabled,
  readonly,
  rawErrors,
  options,
  onChange,
}: WidgetProps) => {
  const enumOptions = options.enumOptions ?? [];
  const selectedIndex = enumOptions.findIndex((option) => option.value === value);
  return (
    <EuiSelect
      id={id}
      aria-label={label}
      disabled={disabled || readonly}
      isInvalid={isInvalid(rawErrors)}
      hasNoInitialSelection
      fullWidth
      value={selectedIndex >= 0 ? String(selectedIndex) : ''}
      options={enumOptions.map((option, index) => ({ value: String(index), text: option.label }))}
      onChange={(event) =>
        onChange(
          event.target.value === ''
            ? options.emptyValue
            : enumOptions[Number(event.target.value)]?.value
        )
      }
    />
  );
};

export const CheckboxWidget = ({ id, value, label, disabled, readonly, onChange }: WidgetProps) => (
  <EuiCheckbox
    id={id}
    label={label}
    checked={Boolean(value)}
    disabled={disabled || readonly}
    onChange={(event) => onChange(event.target.checked)}
  />
);

/** An EUI switch. The form row shows the field label, so the switch label stays for screen readers. */
export const ToggleWidget = ({ id, value, label, disabled, readonly, onChange }: WidgetProps) => (
  <EuiSwitch
    id={id}
    label={label}
    showLabel={false}
    checked={Boolean(value)}
    disabled={disabled || readonly}
    onChange={(event) => onChange(event.target.checked)}
  />
);

/** A multiple-choice list: an array whose items are an `enum` or `oneOf` of `const` values. */
export const CheckboxesWidget = ({
  id,
  value,
  options,
  disabled,
  readonly,
  onChange,
}: WidgetProps) => {
  const choices = options.enumOptions ?? [];
  const selected = new Set(Array.isArray(value) ? value.map(toText) : []);
  return (
    <EuiCheckboxGroup
      idToSelectedMap={Object.fromEntries(
        choices.map((choice, index) => [optionId(id, index), selected.has(toText(choice.value))])
      )}
      options={choices.map((choice, index) => ({ id: optionId(id, index), label: choice.label }))}
      disabled={disabled || readonly}
      onChange={(selectedId) => {
        const choice = choices[optionIndex(id, selectedId)];
        if (!choice) {
          return;
        }
        const isOn = selected.has(toText(choice.value));
        // Keep the order of the choices, not the order of the clicks.
        const next = choices.filter((candidate) =>
          candidate === choice ? !isOn : selected.has(toText(candidate.value))
        );
        onChange(next.map((candidate) => candidate.value));
      }}
    />
  );
};

/** Renders nothing. RJSF keeps the value in the form data. */
export const HiddenWidget = () => null;

/** The registry RJSF falls back to for a field without a resolved component. */
export const pageWidgets: RegistryWidgetsType = {
  TextWidget,
  EmailWidget,
  TextareaWidget,
  UpDownWidget,
  RadioWidget,
  SelectWidget,
  CheckboxWidget,
  CheckboxesWidget,
  HiddenWidget,
};
