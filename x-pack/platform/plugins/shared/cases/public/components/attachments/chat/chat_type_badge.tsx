/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiBadge } from '@elastic/eui';
import { isInvestigationChat } from './helpers';
import * as i18n from './translations';

export interface ChatTypeBadgeProps {
  templateId?: string;
  'data-test-subj'?: string;
}

const ChatTypeBadgeComponent: React.FC<ChatTypeBadgeProps> = ({
  templateId,
  'data-test-subj': dataTestSubj,
}) => {
  const isInvestigation = isInvestigationChat({ templateId });

  return (
    <EuiBadge color={isInvestigation ? 'primary' : 'hollow'} data-test-subj={dataTestSubj}>
      {isInvestigation ? i18n.TYPE_BADGE_INVESTIGATION : i18n.TYPE_BADGE_CHAT}
    </EuiBadge>
  );
};

ChatTypeBadgeComponent.displayName = 'ChatTypeBadge';

export const ChatTypeBadge = React.memo(ChatTypeBadgeComponent);
