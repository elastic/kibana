/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { i18n } from '@kbn/i18n';
import type { SourceFailedView } from '../../../../../services/unit_stats_client/types';
import { SourceFailurePopoverSummary } from '../../../../streams_layout/sources/source_failure_popover_summary';
import { STATS_DEFAULT_WINDOW_MINUTES } from '../../../../unit_stats/state_management/constants';
import { FailureBadgePopover } from './failure_badge_popover';

/**
 * The badge that marks a source whose requests fail, such as refused credentials, and the popover
 * with its failures. It shows what the Map has loaded. See `FailureBadgePopover` for how it opens.
 */
export const SourceFailurePopover = ({
  failed,
  dataTestSubj,
}: {
  failed: SourceFailedView;
  dataTestSubj: string;
}) => (
  <FailureBadgePopover
    badgeLabel={i18n.translate('xpack.streams.canvas.sourceNode.failuresBadge', {
      defaultMessage: 'Failures',
    })}
    ariaLabel={i18n.translate('xpack.streams.canvas.sourceNode.failuresAriaLabel', {
      defaultMessage: 'Request failures',
    })}
    dataTestSubj={dataTestSubj}
  >
    <SourceFailurePopoverSummary failed={failed} minutes={STATS_DEFAULT_WINDOW_MINUTES} />
  </FailureBadgePopover>
);
