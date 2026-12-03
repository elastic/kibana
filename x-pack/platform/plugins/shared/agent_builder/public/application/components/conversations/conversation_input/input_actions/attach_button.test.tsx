/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { AttachButton } from './attach_button';

const BUTTON = 'agentBuilderConversationInputAttachButton';
const INPUT = 'agentBuilderConversationInputAttachInput';

describe('AttachButton', () => {
  const onFilesSelected = jest.fn();

  const renderButton = (props: Partial<React.ComponentProps<typeof AttachButton>> = {}) =>
    render(
      <AttachButton
        accept="image/png,.md"
        isDisabled={false}
        onFilesSelected={onFilesSelected}
        {...props}
      />,
      { wrapper: EuiProvider }
    );

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('is named for screen readers', () => {
    renderButton();

    expect(screen.getByTestId(BUTTON)).toHaveAccessibleName('Attach files');
  });

  it('opens the file picker, which takes several files of the accepted types', () => {
    renderButton();
    const input = screen.getByTestId(INPUT) as HTMLInputElement;
    const openPicker = jest.spyOn(input, 'click');

    fireEvent.click(screen.getByTestId(BUTTON));

    expect(openPicker).toHaveBeenCalledTimes(1);
    expect(input.multiple).toBe(true);
    expect(input.accept).toBe('image/png,.md');
  });

  it('passes on the picked files and clears the input so the same file can be picked again', () => {
    renderButton();
    const input = screen.getByTestId(INPUT) as HTMLInputElement;
    const files = [new File([''], 'a.png'), new File([''], 'b.png')];

    fireEvent.change(input, { target: { files } });

    expect(onFilesSelected).toHaveBeenCalledWith(files);
    expect(input.value).toBe('');
  });

  it('ignores a pick that has no files', () => {
    renderButton();

    fireEvent.change(screen.getByTestId(INPUT), { target: { files: [] } });

    expect(onFilesSelected).not.toHaveBeenCalled();
  });

  it('is disabled when asked to be', () => {
    renderButton({ isDisabled: true });

    expect(screen.getByTestId(BUTTON)).toBeDisabled();
  });
});
