/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getEbtProps } from '@kbn/ebt-click';
import React from 'react';
import { css } from '@emotion/react';
import { EuiButton, EuiEmptyPrompt, EuiSpacer, EuiText, EuiTitle, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../../common/ebt_constants';
import { listLabels } from './translations';

export const heroLabels = {
  title: i18n.translate('xpack.nightshift.automations.templates.hero.title', {
    defaultMessage: 'Automate your investigations',
  }),
  subtitle: i18n.translate('xpack.nightshift.automations.templates.hero.subtitle', {
    defaultMessage:
      'Teach Nightshift once and let it run for you, so you never do the same job twice.',
  }),
};

export const AutomationsEmptyPrompt = (): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  return (
    <div
      data-test-subj="automationsEmptyState"
      css={css`
        margin-block-end: ${euiTheme.size.l};
      `}
    >
      <EuiTitle size="m">
        <h2>{heroLabels.title}</h2>
      </EuiTitle>
      <EuiSpacer size="xs" />
      <EuiText color="subdued">
        <p>{heroLabels.subtitle}</p>
      </EuiText>
    </div>
  );
};

export const FilteredEmptyPrompt = ({ onClearFilters }: { onClearFilters: () => void }) => (
  <EuiEmptyPrompt
    title={<h2>{listLabels.filteredEmptyTitle}</h2>}
    body={<p>{listLabels.filteredEmptyBody}</p>}
    actions={
      <EuiButton
        data-test-subj="nightshiftAutomationsPageButton"
        onClick={onClearFilters}
        {...getEbtProps({
          action: NIGHTSHIFT_EBT_ACTIONS.CLEAR_AUTOMATION_FILTERS,
          element: NIGHTSHIFT_EBT_ELEMENTS.AUTOMATIONS_LIST,
        })}
      >
        {listLabels.clearSearchAndFilters}
      </EuiButton>
    }
  />
);
