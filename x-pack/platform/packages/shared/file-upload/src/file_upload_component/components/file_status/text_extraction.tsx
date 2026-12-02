/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FC } from 'react';
import React from 'react';
import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormFieldset,
  EuiRadio,
  EuiSelect,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { OcrModel, TextExtraction as TextExtractionSettings } from '@kbn/file-upload-common';

interface Props {
  index: number;
  /** Names the file the choice applies to. */
  legend: string;
  ocrModels: OcrModel[];
  textExtraction: TextExtractionSettings;
  setTextExtraction: (textExtraction: TextExtractionSettings) => void;
  disabled?: boolean;
}

/** Lets the user choose between OCR, with a model, and the attachment processor for a document file. */
export const TextExtraction: FC<Props> = ({
  index,
  legend,
  ocrModels,
  textExtraction,
  setTextExtraction,
  disabled = false,
}) => {
  const ids = {
    ocr: useGeneratedHtmlId({ prefix: 'fileUploadTextExtraction', suffix: 'ocr' }),
    attachment: useGeneratedHtmlId({ prefix: 'fileUploadTextExtraction', suffix: 'attachment' }),
    model: useGeneratedHtmlId({ prefix: 'fileUploadTextExtraction', suffix: 'model' }),
  };

  const { method, ocrInferenceId } = textExtraction;
  const selectedModel = ocrInferenceId ?? ocrModels[0]?.inferenceId ?? '';
  const modelOptions = ocrModels.map(({ inferenceId, name }) => ({
    value: inferenceId,
    text: name,
  }));

  return (
    <EuiFormFieldset
      legend={{ children: legend }}
      data-test-subj={`fileUploadTextExtraction-${index}`}
    >
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiRadio
            id={ids.ocr}
            name={`fileUploadTextExtraction-${index}`}
            label={i18n.translate('xpack.fileUpload.textExtraction.ocrLabel', {
              defaultMessage: 'OCR',
            })}
            checked={method === 'ocr'}
            disabled={disabled}
            onChange={() => setTextExtraction({ method: 'ocr', ocrInferenceId: selectedModel })}
            data-test-subj={`fileUploadTextExtractionOcr-${index}`}
          />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiSelect
            id={ids.model}
            compressed
            options={modelOptions}
            value={selectedModel}
            disabled={disabled || method !== 'ocr'}
            onChange={(e) => setTextExtraction({ method: 'ocr', ocrInferenceId: e.target.value })}
            aria-label={i18n.translate('xpack.fileUpload.textExtraction.modelAriaLabel', {
              defaultMessage: 'OCR model',
            })}
            data-test-subj={`fileUploadTextExtractionModel-${index}`}
          />
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiRadio
        id={ids.attachment}
        name={`fileUploadTextExtraction-${index}`}
        label={i18n.translate('xpack.fileUpload.textExtraction.attachmentLabel', {
          defaultMessage: 'Attachment processor',
        })}
        checked={method === 'attachment'}
        disabled={disabled}
        // keep the chosen model so switching back to OCR restores it
        onChange={() => setTextExtraction({ method: 'attachment', ocrInferenceId })}
        data-test-subj={`fileUploadTextExtractionAttachment-${index}`}
      />
    </EuiFormFieldset>
  );
};
