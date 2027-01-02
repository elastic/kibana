/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FC } from 'react';
import React from 'react';
import { i18n } from '@kbn/i18n';
import { EuiCodeBlock, EuiFormRow } from '@elastic/eui';

interface Props {
  esqlQuery: string;
}

/** Full-width view of the job's ES|QL query. */
export const EsqlQueryDetails: FC<Props> = ({ esqlQuery }) => (
  <EuiFormRow
    label={i18n.translate('xpack.ml.newJob.wizard.summaryStep.esqlQueryDetails.title', {
      defaultMessage: 'ES|QL query',
    })}
    fullWidth={true}
    data-test-subj="mlJobWizardSummaryEsqlQuery"
  >
    <EuiCodeBlock language="esql" fontSize="s" paddingSize="s" isCopyable>
      {esqlQuery}
    </EuiCodeBlock>
  </EuiFormRow>
);
