/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { EuiButtonIcon, EuiToolTip } from '@elastic/eui';
import React from 'react';

interface WorkflowGraphDisclosureProps {
  label: string;
  expanded: boolean;
  onToggle: () => void;
  testSubj: string;
}

export const WorkflowGraphDisclosure = ({
  label,
  expanded,
  onToggle,
  testSubj,
}: WorkflowGraphDisclosureProps) => (
  <span
    css={{ display: 'flex', flex: '0 0 auto' }}
    onMouseDown={(event) => event.stopPropagation()}
    onClick={(event) => event.stopPropagation()}
    onKeyDown={(event) => event.stopPropagation()}
    role="presentation"
  >
    <EuiToolTip content={label} disableScreenReaderOutput>
      <EuiButtonIcon
        iconType={expanded ? 'chevronSingleDown' : 'chevronSingleRight'}
        size="s"
        color="text"
        aria-label={label}
        aria-expanded={expanded}
        onClick={onToggle}
        data-test-subj={testSubj}
      />
    </EuiToolTip>
  </span>
);
