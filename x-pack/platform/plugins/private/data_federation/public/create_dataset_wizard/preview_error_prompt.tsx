/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';

import { createDatasetWizardStrings } from './create_dataset_wizard_i18n';
import { ErrorPrompt } from './error_prompt';
import { getEsErrorDetails } from './es_error_details';
import { useErrorAiHelp } from './prototype_error_ai_help';

export interface PreviewErrorPromptProps {
  error: unknown;
  /** Renders in the `data-test-subj` of the prompt and, as a prefix, of the error message parts. */
  dataTestSubj: string;
}

/** Shows why a preview failed to load, with the type and reason of an Elasticsearch error. */
export const PreviewErrorPrompt = ({ error, dataTestSubj }: PreviewErrorPromptProps) => {
  const details = getEsErrorDetails(error) ?? { reason: String(error) };
  const aiHelp = useErrorAiHelp({ error: details, testSubjPrefix: dataTestSubj });

  return (
    <ErrorPrompt
      testSubj={dataTestSubj}
      testSubjPrefix={dataTestSubj}
      icon="error"
      tone="danger"
      title={createDatasetWizardStrings.previewErrorTitle}
      esError={details}
      aiHelp={aiHelp}
    />
  );
};
