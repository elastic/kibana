/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { i18n } from '@kbn/i18n';
import type { DestinationFailedView } from '../../../../../services/unit_stats_client/types';
import { DestinationFailurePopoverSummary } from '../../../../streams_layout/destinations/destination_failure_popover_summary';
import { STATS_DEFAULT_WINDOW_MINUTES } from '../../../../unit_stats/state_management/constants';
import { FailureBadgePopover } from './failure_badge_popover';

/**
 * The badge that marks a destination that is rejecting what it is sent, such as refused
 * credentials, and the popover with its failures. See `FailureBadgePopover` for how it opens.
 */
export const DestinationFailurePopover = ({
  failed,
  onOpenChange,
  dataTestSubj,
}: {
  failed: DestinationFailedView;
  onOpenChange?: (isOpen: boolean) => void;
  dataTestSubj: string;
}) => (
  <FailureBadgePopover
    badgeLabel={i18n.translate('xpack.streams.canvas.destinationNode.failuresBadge', {
      defaultMessage: 'Failures',
    })}
    ariaLabel={i18n.translate('xpack.streams.canvas.destinationNode.failuresAriaLabel', {
      defaultMessage: 'Delivery failures',
    })}
    onOpenChange={onOpenChange}
    dataTestSubj={dataTestSubj}
  >
    <DestinationFailurePopoverSummary failed={failed} minutes={STATS_DEFAULT_WINDOW_MINUTES} />
  </FailureBadgePopover>
);
