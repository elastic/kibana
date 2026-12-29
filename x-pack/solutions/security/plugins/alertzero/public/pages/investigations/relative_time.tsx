/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import moment from 'moment';
import { EuiToolTip } from '@elastic/eui';
import { TABLE } from './translations';

/** Below this age a time reads "Just now" rather than "a few seconds ago". */
const JUST_NOW_MS = 45 * 1000;

/** The exact time, Kibana style and in UTC: Jul 13, 2026 @ 14:32:00. */
const EXACT_FORMAT = 'MMM D, YYYY @ HH:mm:ss';

export const formatExactTime = (value: string): string => moment.utc(value).format(EXACT_FORMAT);

/** "Just now" under 45 seconds, then Kibana's relative time ("a minute ago", "3 days ago"). */
export const formatRelativeTime = (value: string, now: number = Date.now()): string =>
  now - new Date(value).getTime() < JUST_NOW_MS ? TABLE.justNow : moment(value).from(now);

/** A relative time, with the exact time in a tooltip above it. */
export const RelativeTime: React.FC<{ value: string; 'data-test-subj'?: string }> = ({
  value,
  'data-test-subj': dataTestSubj,
}) => (
  <EuiToolTip content={formatExactTime(value)} position="top">
    <span tabIndex={0} data-test-subj={dataTestSubj}>
      {formatRelativeTime(value)}
    </span>
  </EuiToolTip>
);
