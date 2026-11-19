/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { EuiButtonIcon, EuiToolTip } from '@elastic/eui';
import type { AppHeaderMenuToggle } from './types';
import { asPlainText } from './as_plain_text';
import { APP_HEADER_TEST_SUBJECTS } from './test_subjects';

export const AppHeaderMenuToggleButton = ({ label, onClick }: AppHeaderMenuToggle) => {
  const plainLabel = asPlainText(label);

  return (
    <EuiToolTip content={plainLabel} disableScreenReaderOutput>
      <EuiButtonIcon
        aria-label={plainLabel}
        color="text"
        data-test-subj={APP_HEADER_TEST_SUBJECTS.menuToggle}
        iconType="menu"
        onClick={() => onClick()}
      />
    </EuiToolTip>
  );
};
