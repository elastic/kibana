/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiText } from '@elastic/eui';

/** In place of a dash: says why a cell has no value. */
export const EmptyReason = ({
  text,
  'data-test-subj': dataTestSubj = 'aiSecurityEmptyReason',
}: {
  readonly text: string;
  readonly 'data-test-subj'?: string;
}) => (
  <EuiText
    size="xs"
    color="subdued"
    className="eui-textTruncate"
    title={text}
    data-test-subj={dataTestSubj}
  >
    {text}
  </EuiText>
);
