/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiProvider } from '@elastic/eui';
import { act, fireEvent, render } from '@testing-library/react';
import { useNotifyService } from '../../../services';
import { useImportWorkpad } from '../hooks';
import { UploadDropzone } from './upload_dropzone';

jest.mock('../../../services', () => ({ useNotifyService: jest.fn() }));
jest.mock('../hooks', () => ({ useImportWorkpad: jest.fn() }));

const mockUseNotifyService = useNotifyService as jest.Mock;
const mockUseImportWorkpad = useImportWorkpad as jest.Mock;

describe('UploadDropzone', () => {
  it('keeps workpad actions usable and ignores another drop during import', async () => {
    const uploadWorkpad = jest.fn();
    const onWorkpadAction = jest.fn();
    mockUseNotifyService.mockReturnValue({ warning: jest.fn() });
    mockUseImportWorkpad.mockReturnValue(uploadWorkpad);

    const { container, getByRole } = render(
      <EuiProvider colorMode="light">
        <UploadDropzone>
          <button onClick={onWorkpadAction}>Open workpad</button>
        </UploadDropzone>
      </EuiProvider>
    );
    const dropzone = container.querySelector('.canvasWorkpad__dropzone') as HTMLElement;
    const file = new File(['{}'], 'workpad.json', { type: 'application/json' });
    const dataTransfer = {
      files: [file],
      items: [{ kind: 'file', type: file.type, getAsFile: () => file }],
      types: ['Files'],
    };

    expect(dropzone).not.toHaveAttribute('tabindex');

    await act(async () => {
      fireEvent.drop(dropzone, { dataTransfer });
    });
    expect(uploadWorkpad).toHaveBeenCalledTimes(1);
    expect(uploadWorkpad).toHaveBeenCalledWith(file, expect.any(Function));

    fireEvent.click(getByRole('button', { name: 'Open workpad' }));
    expect(onWorkpadAction).toHaveBeenCalledTimes(1);
    expect(dropzone).not.toHaveAttribute('aria-disabled', 'true');

    await act(async () => {
      fireEvent.drop(dropzone, { dataTransfer });
    });
    expect(uploadWorkpad).toHaveBeenCalledTimes(1);
  });
});
