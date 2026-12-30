/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { KbnDangerCallout, KbnWarningCallout } from '@kbn/ui-callout';
import { TagRuleIdsLimitError } from '../utils/fetch_tag_rule_ids';
import { EPISODES_FETCH_ERROR_RETRY } from './translations';

export interface EpisodesFetchErrorCallOutProps {
  title: string;
  queryError: unknown;
  sourceErrors: ReadonlyArray<{ error: unknown }>;
  onRetry: () => void;
  'data-test-subj'?: string;
}

const findTagRuleIdsLimitError = (
  queryError: unknown,
  sourceErrors: ReadonlyArray<{ error: unknown }>
): TagRuleIdsLimitError | undefined =>
  [queryError, ...sourceErrors.map(({ error }) => error)].find(
    (error): error is TagRuleIdsLimitError => error instanceof TagRuleIdsLimitError
  );

/**
 * Small inline error for a section of the alerts page that failed to load. When the selected tags
 * match too many rules, a retry fails again, so it tells the user how to narrow the tags instead.
 */
export const EpisodesFetchErrorCallOut = ({
  title,
  queryError,
  sourceErrors,
  onRetry,
  'data-test-subj': dataTestSubj,
}: EpisodesFetchErrorCallOutProps) => {
  const tagRuleIdsLimitError = findTagRuleIdsLimitError(queryError, sourceErrors);
  if (tagRuleIdsLimitError) {
    return (
      <KbnWarningCallout
        announceOnMount
        data-test-subj={dataTestSubj}
        title={title}
        text={tagRuleIdsLimitError.message}
        size="s"
      />
    );
  }

  return (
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
};
