/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { screen, fireEvent } from '@testing-library/react';
import { renderWithI18n } from '@kbn/test-jest-helpers';
import type { OcrModel, TextExtraction as TextExtractionSettings } from '@kbn/file-upload-common';
import { TextExtraction } from './text_extraction';

const JINA_ID = '.jina-ocr-v1-chat_completion';
const OTHER_ID = '.other-ocr-chat_completion';
const ocrModels: OcrModel[] = [
  { inferenceId: JINA_ID, name: 'Jina OCR v1' },
  { inferenceId: OTHER_ID, name: 'Another OCR model' },
];

const renderTextExtraction = (textExtraction: TextExtractionSettings) => {
  const setTextExtraction = jest.fn();
  renderWithI18n(
    <TextExtraction
      index={0}
      legend="scan.pdf"
      ocrModels={ocrModels}
      textExtraction={textExtraction}
      setTextExtraction={setTextExtraction}
    />
  );
  return { setTextExtraction };
};

const getOcrRadio = () => screen.getByRole<HTMLInputElement>('radio', { name: 'OCR' });
const getAttachmentRadio = () =>
  screen.getByRole<HTMLInputElement>('radio', { name: 'Attachment processor' });
const getModelSelect = () =>
  screen.getByTestId('fileUploadTextExtractionModel-0') as HTMLSelectElement;

describe('TextExtraction', () => {
  it('shows OCR selected with the chosen model', () => {
    renderTextExtraction({ method: 'ocr', ocrInferenceId: JINA_ID });

    expect(screen.getByRole('group', { name: 'scan.pdf' })).toBeInTheDocument();
    expect(getOcrRadio().checked).toBe(true);
    expect(getAttachmentRadio().checked).toBe(false);
    expect(getModelSelect().value).toBe(JINA_ID);
    expect(getModelSelect().disabled).toBe(false);
    expect(screen.getByRole('option', { name: 'Another OCR model' })).toBeInTheDocument();
  });

  it('switches to the attachment processor and keeps the chosen model', () => {
    const { setTextExtraction } = renderTextExtraction({
      method: 'ocr',
      ocrInferenceId: OTHER_ID,
    });

    fireEvent.click(getAttachmentRadio());

    expect(setTextExtraction).toHaveBeenCalledWith({
      method: 'attachment',
      ocrInferenceId: OTHER_ID,
    });
  });

  it('disables the model dropdown when the attachment processor is chosen', () => {
    renderTextExtraction({ method: 'attachment', ocrInferenceId: null });

    expect(getAttachmentRadio().checked).toBe(true);
    expect(getModelSelect().disabled).toBe(true);
  });

  it('switches back to OCR with the default model when none was chosen', () => {
    const { setTextExtraction } = renderTextExtraction({
      method: 'attachment',
      ocrInferenceId: null,
    });

    fireEvent.click(getOcrRadio());

    expect(setTextExtraction).toHaveBeenCalledWith({ method: 'ocr', ocrInferenceId: JINA_ID });
  });

  it('selects another OCR model', () => {
    const { setTextExtraction } = renderTextExtraction({
      method: 'ocr',
      ocrInferenceId: JINA_ID,
    });

    fireEvent.change(getModelSelect(), { target: { value: OTHER_ID } });

    expect(setTextExtraction).toHaveBeenCalledWith({ method: 'ocr', ocrInferenceId: OTHER_ID });
  });
});
