/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useCallback, useState } from 'react';
import { EuiCodeBlock, EuiText } from '@elastic/eui';

/** Remembers the last few things that happened, newest first. */
export const useFiredLog = (size = 4) => {
  const [entries, setEntries] = useState<string[]>([]);
  const log = useCallback(
    (message: string) => {
      const time = new Date().toLocaleTimeString();
      setEntries((previous) => [`${time}  ${message}`, ...previous].slice(0, size));
    },
    [size]
  );
  return { entries, log };
};

export const FiredLog = ({
  entries,
  'data-test-subj': dataTestSubj,
}: {
  entries: string[];
  'data-test-subj'?: string;
}) => (
  <EuiText size="s" color="subdued" data-test-subj={dataTestSubj}>
    {entries.length === 0 ? (
      <p>Nothing has fired yet.</p>
    ) : (
      <EuiCodeBlock language="text" fontSize="m" paddingSize="m">
        {entries.map((entry) => `${entry}\n`)}
      </EuiCodeBlock>
    )}
  </EuiText>
);
