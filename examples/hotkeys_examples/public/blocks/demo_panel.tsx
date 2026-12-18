/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { type ReactNode } from 'react';
import { EuiPanel, EuiSpacer, EuiText, EuiTitle } from '@elastic/eui';

export const DemoPanel = ({
  title,
  children,
  description,
  'data-test-subj': dataTestSubj,
}: {
  title: string;
  /** Paragraphs. They are wrapped in `EuiText`, so do not add one. */
  description: ReactNode;
  children: ReactNode;
  'data-test-subj'?: string;
}) => (
  <>
    <EuiPanel hasBorder data-test-subj={dataTestSubj}>
      <EuiTitle size="s">
        <h2>{title}</h2>
      </EuiTitle>
      <EuiSpacer size="s" />
      <EuiText size="s">{description}</EuiText>
      <EuiSpacer size="m" />
      {children}
    </EuiPanel>
    <EuiSpacer size="m" />
  </>
);
