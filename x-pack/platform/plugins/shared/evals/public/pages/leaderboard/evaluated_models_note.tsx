/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiText } from '@elastic/eui';
import { joinList } from './leaderboard_helpers';
import * as i18n from './translations';

const list = (items: string[]) => joinList(items, i18n.LIST_SEPARATOR, i18n.LIST_LAST_SEPARATOR);

/** States that the table lists every evaluated model, so a missing model reads as not evaluated. */
export const EvaluatedModelsNote: React.FC<{
  suites: string[];
  evaluatedModels: string[];
  availableModels: string[];
}> = ({ suites, evaluatedModels, availableModels }) => {
  const evaluated = new Set(evaluatedModels);
  const elsewhere = availableModels.filter((modelId) => !evaluated.has(modelId));
  return (
    <EuiText size="s" color="subdued" data-test-subj="evalsLeaderboardEvaluatedModels">
      <p>
        {i18n.getEvaluatedModels(evaluatedModels.length, list(suites))}
        {elsewhere.length > 0 && <> {i18n.getEvaluatedElsewhere(list(elsewhere))}</>}
      </p>
    </EuiText>
  );
};
