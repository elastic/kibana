/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { EuiCodeBlock } from '@elastic/eui';

/** A copyable block of example code. */
export const CodeExample = ({
  code,
  language = 'tsx',
  'data-test-subj': dataTestSubj,
}: {
  code: string;
  language?: 'ts' | 'tsx';
  'data-test-subj'?: string;
}) => (
  <EuiCodeBlock
    language={language}
    fontSize="s"
    paddingSize="m"
    isCopyable
    data-test-subj={dataTestSubj}
  >
    {code}
  </EuiCodeBlock>
);
