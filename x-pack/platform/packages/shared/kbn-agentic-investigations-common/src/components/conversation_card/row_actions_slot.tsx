/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFlexItem } from '@elastic/eui';

/**
 * Hosts a page-supplied control beside a row's built-in actions. Click and keydown stop here,
 * so a control inside it never also opens the row. Renders nothing when there is no content.
 */
export const RowActionsSlot = ({ children }: { children?: React.ReactNode }) =>
  children ? (
    <EuiFlexItem
      grow={false}
      data-test-subj="conversationRowActions"
      onClick={(event: React.MouseEvent) => event.stopPropagation()}
      onKeyDown={(event: React.KeyboardEvent) => event.stopPropagation()}
    >
      {children}
    </EuiFlexItem>
  ) : null;
