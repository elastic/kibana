/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render as rtlRender, screen } from '@testing-library/react';
import { EuiThemeProvider } from '@elastic/eui';
import { UploadingImagePill } from './uploading_image_pill';

const render = (ui: React.ReactElement) => rtlRender(<EuiThemeProvider>{ui}</EuiThemeProvider>);

describe('UploadingImagePill', () => {
  it('shows an uploading status with the image name for screen readers', () => {
    render(<UploadingImagePill name="shot.png" />);

    expect(screen.getByTestId('agentBuilderUploadingPill-shot.png')).toBeInTheDocument();
    expect(screen.getByRole('status', { name: 'Uploading shot.png' })).toBeInTheDocument();
  });

  it('shows the file type taken from the name, so tiles tell apart', () => {
    render(<UploadingImagePill name="photo.jpeg" />);

    expect(screen.getByText('JPEG')).toBeInTheDocument();
  });

  it('shows no type when the name has no extension', () => {
    render(<UploadingImagePill name="photo" />);

    expect(screen.queryByText(/^[A-Z]{2,4}$/)).not.toBeInTheDocument();
  });

  it('cancels the upload from the remove button', () => {
    const onRemove = jest.fn();
    render(<UploadingImagePill name="shot.png" onRemove={onRemove} />);

    fireEvent.click(screen.getByRole('button', { name: 'Remove attachment' }));

    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it('has no remove button when it cannot be cancelled', () => {
    render(<UploadingImagePill name="shot.png" />);

    expect(screen.queryByRole('button', { name: 'Remove attachment' })).not.toBeInTheDocument();
  });
});
