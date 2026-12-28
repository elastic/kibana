/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFlexGroup, EuiFlexItem, EuiIcon, EuiText } from '@elastic/eui';

import * as i18n from '../translations';

/**
 * Shown in place of a workflow picker when listing workflows is forbidden, so the
 * user is told why no workflows are offered instead of seeing an empty state.
 */
export const WorkflowsReadPrivilegeRequired: React.FC = React.memo(() => (
  <EuiFlexGroup
    alignItems="center"
    data-test-subj="workflowsReadPrivilegeRequired"
    gutterSize="s"
    responsive={false}
  >
    <EuiFlexItem grow={false}>
      <EuiIcon color="subdued" size="s" type="lock" aria-hidden={true} />
    </EuiFlexItem>
    <EuiFlexItem grow={false}>
      <EuiText color="subdued" size="xs">
        {i18n.WORKFLOWS_READ_PRIVILEGE_REQUIRED_MESSAGE}
      </EuiText>
    </EuiFlexItem>
  </EuiFlexGroup>
));

WorkflowsReadPrivilegeRequired.displayName = 'WorkflowsReadPrivilegeRequired';
