/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';

import type { AggParamEditorProps } from '../agg_param_props';
import { RawJsonParamEditor } from './raw_json';

jest.mock('@kbn/code-editor', () => {
  const { createElement } = jest.requireActual('react');
  return {
    CodeEditor: (props: {
      value: string;
      onChange: (value: string) => void;
      'aria-describedby'?: string;
    }) =>
      createElement('textarea', {
        'data-test-subj': 'mockCodeEditor',
        'aria-describedby': props['aria-describedby'],
        value: props.value,
        onChange: (e: { target: { value: string } }) => props.onChange(e.target.value),
      }),
  };
});

describe('RawJsonParamEditor', () => {
  const setValue = jest.fn();
  const setValidity = jest.fn();
  const setTouched = jest.fn();

  const renderComponent = (showValidation: boolean) =>
    render(
      <RawJsonParamEditor
        {...({
          showValidation,
          value: '',
          setValue,
          setValidity,
          setTouched,
        } as unknown as AggParamEditorProps<string>)}
      />
    );

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('should show an error and link it to the editor when the JSON is invalid', () => {
    renderComponent(true);

    fireEvent.change(screen.getByTestId('mockCodeEditor'), { target: { value: '{' } });

    const error = screen.getByText('Invalid JSON format.');
    expect(setValidity).toHaveBeenLastCalledWith(false);
    expect(error.id).toBeTruthy();
    expect(screen.getByTestId('mockCodeEditor')).toHaveAttribute('aria-describedby', error.id);
  });

  it('should not show an error when validation is not requested', () => {
    renderComponent(false);

    fireEvent.change(screen.getByTestId('mockCodeEditor'), { target: { value: '{' } });

    expect(screen.queryByText('Invalid JSON format.')).not.toBeInTheDocument();
    expect(screen.getByTestId('mockCodeEditor')).not.toHaveAttribute('aria-describedby');
  });

  it('should not show an error for valid JSON', () => {
    renderComponent(true);

    fireEvent.change(screen.getByTestId('mockCodeEditor'), { target: { value: '{"a": 1}' } });

    expect(setValidity).toHaveBeenLastCalledWith(true);
    expect(screen.queryByText('Invalid JSON format.')).not.toBeInTheDocument();
  });
});
