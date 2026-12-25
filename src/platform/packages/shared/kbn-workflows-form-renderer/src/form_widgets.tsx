/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  EuiCheckbox,
  EuiCheckboxGroup,
  EuiDatePicker,
  EuiFieldNumber,
  EuiFieldPassword,
  EuiFieldText,
  EuiFilePicker,
  EuiFormErrorText,
  EuiRange,
  EuiRadioGroup,
  EuiSelect,
  EuiSwitch,
  EuiText,
  EuiTextArea,
} from '@elastic/eui';
import type { UseEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import type {
  ErrorSchema,
  FieldProps,
  RegistryWidgetsType,
  RJSFSchema,
  WidgetProps,
} from '@rjsf/utils';
import moment from 'moment';
import React, { useEffect, useMemo, useState } from 'react';
import { i18n } from '@kbn/i18n';
import { WORKFLOW_FORM_FILE_MAX_BYTES } from '@kbn/workflows/common/forms';
import { FormValidator } from './form_validator';
import type { FormContext } from './form_templates';

// Ticks stay readable up to this many steps.
const MAX_RANGE_TICKS = 20;

/** Lays out the options of a radio or checkbox group in a row for `ui:options.inline`. */
const inlineGroupCss = ({ euiTheme }: UseEuiTheme) =>
  css({ flexDirection: 'row', flexWrap: 'wrap', columnGap: euiTheme.size.l });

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
    type={type}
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

/** A masked input for `format: password`. The browser does not fill in a saved password. */
export const PasswordWidget = ({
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
  <EuiFieldPassword
    id={id}
    value={toText(value)}
    placeholder={placeholder}
    disabled={disabled || readonly}
    autoFocus={autofocus}
    autoComplete="new-password"
    isInvalid={isInvalid(rawErrors)}
    fullWidth
    onChange={(event) =>
      onChange(event.target.value === '' ? options.emptyValue : event.target.value)
    }
    onBlur={(event) => onBlur(id, event.target.value)}
    onFocus={(event) => onFocus(id, event.target.value)}
  />
);

/** A URL input: the browser shows its URL keyboard. The form inputs check the value. */
export const UrlWidget = (props: WidgetProps) => <TextField {...props} type="url" />;

type DateMode = 'date' | 'date-time' | 'time';

/** The value each mode stores: the JSON Schema `format` of the same name. */
const DATE_VALUE_FORMATS: Record<DateMode, string | typeof moment.ISO_8601> = {
  date: 'YYYY-MM-DD',
  'date-time': moment.ISO_8601,
  time: 'HH:mm:ss',
};

const toMoment = (value: unknown, mode: DateMode): moment.Moment | null => {
  if (typeof value !== 'string' || value === '') {
    return null;
  }
  const parsed = moment(value, DATE_VALUE_FORMATS[mode], true);
  return parsed.isValid() ? parsed : null;
};

const toDateValue = (selected: moment.Moment, mode: DateMode): string =>
  mode === 'date-time'
    ? selected.toISOString()
    : selected.format(DATE_VALUE_FORMATS[mode] as string);

const DateField = ({
  id,
  value,
  placeholder,
  disabled,
  readonly,
  autofocus,
  rawErrors,
  options,
  onChange,
  mode,
}: WidgetProps & { mode: DateMode }) => (
  <EuiDatePicker
    id={id}
    selected={toMoment(value, mode)}
    placeholder={placeholder}
    disabled={disabled}
    readOnly={readonly}
    autoFocus={autofocus}
    isInvalid={isInvalid(rawErrors)}
    showTimeSelect={mode !== 'date'}
    showTimeSelectOnly={mode === 'time'}
    {...(mode === 'time' ? { dateFormat: 'HH:mm' } : {})}
    fullWidth
    onChange={(selected) => onChange(selected ? toDateValue(selected, mode) : options.emptyValue)}
  />
);

export const DateWidget = (props: WidgetProps) => <DateField {...props} mode="date" />;

export const DateTimeWidget = (props: WidgetProps) => <DateField {...props} mode="date-time" />;

export const TimeWidget = (props: WidgetProps) => <DateField {...props} mode="time" />;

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

const invalidJsonMessage = i18n.translate('workflowsFormRenderer.invalidJsonObject', {
  defaultMessage: 'Enter a JSON object',
});

const parseJsonObject = (text: string): Record<string, unknown> | undefined => {
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
};

const isJsonObjectText = (text: string): boolean =>
  text.trim() === '' || parseJsonObject(text) !== undefined;

/** The errors of the keys inside a map, such as `team: Expected string`. */
const getEntryErrors = (errorSchema: ErrorSchema | undefined, prefix: string[] = []): string[] =>
  Object.entries(errorSchema ?? {}).flatMap(([key, child]) => {
    if (key === '__errors') {
      return prefix.length && Array.isArray(child)
        ? child.map((message) => `${prefix.join('.')}: ${message}`)
        : [];
    }
    return getEntryErrors(child as ErrorSchema, [...prefix, key]);
  });

/**
 * An object that is a map, such as labels, is a JSON text area. Text that is not a JSON object
 * goes to the validator as an issue, so the form does not submit it.
 */
export const JsonObjectField = ({
  fieldPathId,
  formData,
  errorSchema,
  disabled,
  readonly,
  rawErrors,
  registry,
  onChange,
}: FieldProps) => {
  const [text, setText] = useState(() =>
    formData === undefined ? '' : JSON.stringify(formData, null, 2)
  );
  const validator = registry.schemaUtils.getValidator();
  const path = useMemo(() => fieldPathId.path.map(String), [fieldPathId.path]);
  const isTextValid = isJsonObjectText(text);
  // Runs again when a list item moves, because its path changes. Cleanup frees the old path.
  useEffect(() => {
    if (!(validator instanceof FormValidator)) {
      return;
    }
    validator.setFieldIssue(path, isTextValid ? undefined : invalidJsonMessage);
    return () => validator.setFieldIssue(path);
  }, [validator, path, isTextValid]);
  // The form row shows only the errors of the object itself.
  const entryErrors = getEntryErrors(errorSchema);
  return (
    <>
      <EuiTextArea
        id={fieldPathId.$id}
        value={text}
        placeholder="{}"
        disabled={disabled || readonly}
        isInvalid={isInvalid(rawErrors) || entryErrors.length > 0}
        rows={5}
        fullWidth
        onChange={(event) => {
          const { value } = event.target;
          setText(value);
          onChange(value.trim() === '' ? undefined : parseJsonObject(value), fieldPathId.path);
        }}
      />
      {entryErrors.map((message) => (
        <EuiFormErrorText key={message}>{message}</EuiFormErrorText>
      ))}
    </>
  );
};

/** A number input. The field's `minimum`, `maximum` and `multipleOf` bound its arrows. */
export const UpDownWidget = ({
  id,
  value,
  schema,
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
    min={schema.minimum}
    max={schema.maximum}
    step={schema.multipleOf}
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

/** A slider with a number input, from the field's `minimum` to its `maximum`. */
export const RangeWidget = ({
  id,
  value,
  schema,
  disabled,
  readonly,
  rawErrors,
  options,
  onChange,
}: WidgetProps) => {
  const { minimum = 0, maximum = 100, multipleOf = 1 } = schema;
  const showTicks = (maximum - minimum) / multipleOf <= MAX_RANGE_TICKS;
  return (
    <EuiRange
      id={id}
      min={minimum}
      max={maximum}
      step={multipleOf}
      value={typeof value === 'number' ? value : ''}
      disabled={disabled || readonly}
      isInvalid={isInvalid(rawErrors)}
      // Tick labels already show the bounds.
      showLabels={!showTicks}
      showValue
      showTicks={showTicks}
      fullWidth
      onChange={(event) => {
        const { value: next } = event.currentTarget;
        onChange(next === '' ? options.emptyValue : Number(next));
      }}
    />
  );
};

export const RadioWidget = ({ id, value, disabled, readonly, options, onChange }: WidgetProps) => {
  const enumOptions = options.enumOptions ?? [];
  const selectedIndex = enumOptions.findIndex((option) => option.value === value);
  return (
    <EuiRadioGroup
      name={id}
      css={options.inline ? inlineGroupCss : undefined}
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
      css={options.inline ? inlineGroupCss : undefined}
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

const formatBytes = (bytes: number): string =>
  bytes < 1024
    ? `${bytes} B`
    : bytes < 1024 * 1024
      ? `${(bytes / 1024).toFixed(1)} KB`
      : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

const fileTooLargeMessage = i18n.translate('workflowsFormRenderer.fileTooLarge', {
  defaultMessage: 'The file is larger than {max}.',
  values: { max: formatBytes(WORKFLOW_FORM_FILE_MAX_BYTES) },
});

const fileUploadFailedMessage = i18n.translate('workflowsFormRenderer.fileUploadFailed', {
  defaultMessage: 'The file did not upload. Try again.',
});

type FileUploadState =
  | { status: 'idle' }
  | { status: 'uploading'; name: string }
  | { status: 'uploaded'; name: string; size: number }
  | { status: 'failed'; message: string };

/**
 * A file field: `type: string, format: file`. The file uploads when the visitor picks it. The
 * field value is the token the upload returns, so the form submit stays JSON.
 */
export const FileWidget = ({
  id,
  value,
  disabled,
  readonly,
  rawErrors,
  options,
  registry,
  onChange,
}: WidgetProps<string, RJSFSchema, FormContext>) => {
  const [state, setState] = useState<FileUploadState>({ status: 'idle' });
  const { uploadFile } = registry.formContext;
  const onFiles = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) {
      setState({ status: 'idle' });
      onChange(options.emptyValue);
      return;
    }
    if (file.size > WORKFLOW_FORM_FILE_MAX_BYTES) {
      setState({ status: 'failed', message: fileTooLargeMessage });
      onChange(options.emptyValue);
      return;
    }
    if (!uploadFile) {
      setState({ status: 'failed', message: fileUploadFailedMessage });
      return;
    }
    setState({ status: 'uploading', name: file.name });
    onChange(options.emptyValue);
    try {
      const uploaded = await uploadFile(file);
      setState({ status: 'uploaded', name: uploaded.name, size: uploaded.size });
      onChange(uploaded.fileId);
    } catch {
      setState({ status: 'failed', message: fileUploadFailedMessage });
    }
  };
  return (
    <>
      <EuiFilePicker
        id={id}
        display="large"
        fullWidth
        disabled={disabled || readonly}
        isLoading={state.status === 'uploading'}
        isInvalid={isInvalid(rawErrors) || state.status === 'failed'}
        onChange={onFiles}
        data-test-subj="workflowFormFilePicker"
      />
      {state.status === 'uploaded' && typeof value === 'string' && (
        <EuiText size="xs" color="success" data-test-subj="workflowFormFileUploaded">
          {i18n.translate('workflowsFormRenderer.fileUploaded', {
            defaultMessage: 'Uploaded {name} ({size})',
            values: { name: state.name, size: formatBytes(state.size) },
          })}
        </EuiText>
      )}
      {state.status === 'failed' && <EuiFormErrorText>{state.message}</EuiFormErrorText>}
    </>
  );
};

/** The registry RJSF falls back to for a field without a resolved component. */
export const formWidgets: RegistryWidgetsType = {
  TextWidget,
  EmailWidget,
  PasswordWidget,
  URLWidget: UrlWidget,
  DateWidget,
  DateTimeWidget,
  TimeWidget,
  TextareaWidget,
  UpDownWidget,
  RangeWidget,
  RadioWidget,
  SelectWidget,
  CheckboxWidget,
  CheckboxesWidget,
  HiddenWidget,
  FileWidget,
};
