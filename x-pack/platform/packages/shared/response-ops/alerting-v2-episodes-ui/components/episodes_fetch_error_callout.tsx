/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { KbnDangerCallout } from '@kbn/ui-callout';
import { EPISODES_FETCH_ERROR_RETRY } from './translations';

export interface EpisodesFetchErrorCallOutProps {
  title: string;
  onRetry: () => void;
  'data-test-subj'?: string;
}

/** Small inline error for a section of the alerts page that failed to load. */
export const EpisodesFetchErrorCallOut = ({
  title,
  onRetry,
  'data-test-subj': dataTestSubj,
}: EpisodesFetchErrorCallOutProps) => (
  <KbnDangerCallout
    announceOnMount
    data-test-subj={dataTestSubj}
    title={title}
    size="s"
    actionProps={{
      primary: {
        children: EPISODES_FETCH_ERROR_RETRY,
        onClick: () => onRetry(),
        'data-test-subj': `${dataTestSubj}-retry`,
      },
    }}
  />
);
