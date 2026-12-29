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
import { moreActionsLabel } from './menu_i18n';

export const MoreActionsButton = ({
  onClick,
  isDisabled,
  isExpanded,
}: {
  onClick?: () => void;
  isDisabled?: boolean;
  isExpanded?: boolean;
}) => (
  <EuiToolTip position="top" content={moreActionsLabel} disableScreenReaderOutput>
    <EuiButtonIcon
      iconType="ellipsis"
      size="xs"
      color="text"
      aria-label={moreActionsLabel}
      aria-haspopup="dialog"
      aria-expanded={isExpanded}
      data-test-subj="ESQLEditor-more-actions"
      onClick={onClick}
      isDisabled={isDisabled}
    />
  </EuiToolTip>
);
