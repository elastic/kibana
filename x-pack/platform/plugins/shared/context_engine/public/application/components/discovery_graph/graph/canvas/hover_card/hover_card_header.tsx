/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiSpacer, EuiText, EuiTitle } from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';
import React from 'react';
import { kiLabelCapitalizeCss } from '../../../../ki/shared/ki_type_display';
import { LEVELS, type LevelId } from '../../levels';

interface DocumentCountProps {
  documentCount: number;
}

export const DocumentCount = ({ documentCount }: DocumentCountProps): React.ReactElement => (
  <FormattedMessage
    id="xpack.contextEngine.discoveryGraph.hoverCard.documentCountDescription"
    defaultMessage="{documentCount, plural, one {# document} other {# documents}}"
    values={{ documentCount }}
  />
);

interface HoverCardHeaderProps {
  title: string;
  level: LevelId;
  subtitle?: React.ReactNode;
}

export const HoverCardHeader = ({
  title,
  level,
  subtitle,
}: HoverCardHeaderProps): React.ReactElement => {
  const { isLabelCapitalized } = LEVELS[level];

  return (
    <>
      <EuiTitle size="xxs" css={isLabelCapitalized ? kiLabelCapitalizeCss : undefined}>
        <p>{title}</p>
      </EuiTitle>
      {subtitle !== undefined ? (
        <>
          <EuiSpacer size="xs" />
          <EuiText size="xs" color="subdued">
            {subtitle}
          </EuiText>
        </>
      ) : null}
    </>
  );
};
