/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiSpacer, EuiText, EuiTitle } from '@elastic/eui';
import React from 'react';
import { kiLabelCapitalizeCss } from '../../../../ki/shared/ki_type_display';

interface HoverCardHeaderProps {
  title: string;
  isTitleCapitalized?: boolean;
  subtitle: React.ReactNode;
}

export const HoverCardHeader = ({
  title,
  isTitleCapitalized = false,
  subtitle,
}: HoverCardHeaderProps): React.ReactElement => (
  <>
    <EuiTitle size="xxs" css={isTitleCapitalized ? kiLabelCapitalizeCss : undefined}>
      <p>{title}</p>
    </EuiTitle>
    <EuiSpacer size="xs" />
    <EuiText size="xs" color="subdued">
      {subtitle}
    </EuiText>
  </>
);
