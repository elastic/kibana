/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fireEvent, waitFor } from '@testing-library/react';
import React from 'react';
import type { StepImagePopoverProps } from './journey_screenshot_preview';
import { JourneyScreenshotPreview } from './journey_screenshot_preview';
import { render } from '../../../utils/testing';
import { THUMBNAIL_SCREENSHOT_SIZE } from '../screenshot/screenshot_size';

let dialogProps: Record<string, unknown> = {};
jest.mock('../screenshot/journey_screenshot_dialog', () => ({
  ...jest.requireActual('../screenshot/journey_screenshot_dialog'),
  JourneyScreenshotDialog: (props: {
    checkGroup: string | undefined;
    initialImgSrc: string | undefined;
    initialStepNumber: number;
    maxSteps: number | undefined;
    isOpen: boolean;
    onClose: () => void;
  }) => {
    dialogProps = props;
    return (
      <div>
        {props.isOpen ? <img alt="img-in-dialog" src={props.initialImgSrc} /> : null}
        <button onClick={props.onClose}>Close dialog</button>
      </div>
    );
  },
}));

describe('JourneyScreenshotPreview', () => {
  const testCheckGroup = 'test-check-group';
  const testImgUrl1 = 'https://localhost/test-img-url-1';
  let defaultProps: StepImagePopoverProps;

  beforeEach(() => {
    defaultProps = {
      checkGroup: testCheckGroup,
      stepName: 'First step',
      stepNumber: 1,
      imgSrc: testImgUrl1,
      maxSteps: 2,
      isStepFailed: false,
      isLoading: false,
      size: THUMBNAIL_SCREENSHOT_SIZE,
      unavailableMessage: undefined,
      borderRadius: 0,
    };

    dialogProps = {};
  });

  afterAll(() => {
    jest.clearAllMocks();
  });

  it('opens displays full-size image on click, hides after close is clicked', async () => {
    const { getByAltText, getByText, queryByAltText } = render(
      <JourneyScreenshotPreview {...defaultProps} />
    );
    const img = getByAltText('"First step", 1 of 2');
    fireEvent.click(img);
    expect(dialogProps.checkGroup).toEqual(defaultProps.checkGroup);
    expect(getByAltText('img-in-dialog')).not.toBeNull();
    fireEvent.click(getByText('Close dialog'));
    expect(queryByAltText('img-in-dialog')).toBeNull();
  });

  it('shows the popover when image is hovered', async () => {
    const { getByAltText, queryByRole, getByRole } = render(
      <JourneyScreenshotPreview {...defaultProps} />
    );

    const img = getByAltText('"First step", 1 of 2');
    expect(queryByRole('dialog', { name: 'Screenshot preview' })).toBeNull();
    fireEvent.mouseEnter(img);
    await waitFor(() =>
      expect(getByRole('dialog', { name: 'Screenshot preview' })).toBeInTheDocument()
    );
    fireEvent.mouseLeave(img);
    await waitFor(() => expect(queryByRole('dialog', { name: 'Screenshot preview' })).toBeNull());
  });

  it('keeps focus on thumbnail when popover opens on focus and closes on blur', async () => {
    const { getByAltText, getByRole, queryByRole } = render(
      <JourneyScreenshotPreview {...defaultProps} />
    );

    const img = getByAltText('"First step", 1 of 2');
    img.focus();
    await waitFor(() =>
      expect(getByRole('dialog', { name: 'Screenshot preview' })).toBeInTheDocument()
    );
    expect(img).toHaveFocus();

    const previewImg = getByRole('dialog', { name: 'Screenshot preview' }).querySelector('img');
    expect(previewImg).not.toHaveAttribute('tabindex');

    fireEvent.blur(img);
    await waitFor(() => expect(queryByRole('dialog', { name: 'Screenshot preview' })).toBeNull());
  });

  it('renders the correct image', () => {
    const { getByAltText } = render(<JourneyScreenshotPreview {...defaultProps} />);
    const img = getByAltText('"First step", 1 of 2');
    expect(img).toHaveAttribute('src', testImgUrl1);
  });
});
