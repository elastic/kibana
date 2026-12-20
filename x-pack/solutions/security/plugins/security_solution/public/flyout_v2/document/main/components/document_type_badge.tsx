/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FC } from 'react';
import React, { memo, useMemo } from 'react';
import { EuiBadge } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { DataTableRecord } from '@kbn/discover-utils';
import { getFieldValue } from '@kbn/discover-utils';
import { EVENT_KIND } from '@kbn/rule-data-utils';
import { EventKind } from '../constants/event_kinds';
import { TYPE_BADGE_TEST_ID } from './test_ids';

const ALERT_LABEL = i18n.translate('xpack.securitySolution.flyoutV2.document.header.alertBadge', {
  defaultMessage: 'Alert',
});
const EVENT_LABEL = i18n.translate('xpack.securitySolution.flyoutV2.document.header.eventBadge', {
  defaultMessage: 'Event',
});

export interface DocumentTypeBadgeProps {
  /**
   * The document to display
   */
  hit: DataTableRecord;
}

/**
 * Badge with an icon and a label saying what kind of document the flyout shows: "Alert" for
 * detection alerts, "Event" for everything else.
 */
export const DocumentTypeBadge: FC<DocumentTypeBadgeProps> = memo(({ hit }) => {
  const isAlert = useMemo(
    () => (getFieldValue(hit, EVENT_KIND) as string) === EventKind.signal,
    [hit]
  );
  const label = isAlert ? ALERT_LABEL : EVENT_LABEL;

  return (
    <EuiBadge
      aria-label={label}
      color="default"
      iconType={isAlert ? 'warning' : 'cube'}
      tabIndex={0}
      data-test-subj={TYPE_BADGE_TEST_ID}
    >
      {label}
    </EuiBadge>
  );
});

DocumentTypeBadge.displayName = 'DocumentTypeBadge';
