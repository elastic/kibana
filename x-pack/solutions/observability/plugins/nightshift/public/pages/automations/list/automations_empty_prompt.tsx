/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getEbtProps } from '@kbn/ebt-click';
import React from 'react';
import { css } from '@emotion/react';
import {
  EuiButton,
  EuiEmptyPrompt,
  EuiIllustration,
  EuiSpacer,
  EuiText,
  EuiTitle,
  useEuiTheme,
} from '@elastic/eui';
import { detection } from '@elastic/eui-illustrations';
import { i18n } from '@kbn/i18n';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../../common/ebt_constants';
import { listLabels } from './translations';

export const heroLabels = {
  title: i18n.translate('xpack.nightshift.automations.templates.hero.title', {
    defaultMessage: 'Automate your investigations',
  }),
  subtitle: i18n.translate('xpack.nightshift.automations.templates.hero.subtitle', {
    defaultMessage:
      "Teach Nightshift once and let it run for you, so you don't have to do the same job twice.",
  }),
};

export const AutomationsEmptyPrompt = (): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  return (
    <div
      data-test-subj="automationsEmptyState"
      css={css`
        display: flex;
        flex-direction: column;
        align-items: center;
        text-align: center;
        margin-block: ${euiTheme.size.l} ${euiTheme.size.xl};
      `}
    >
      <div
        css={css`
          width: 120px;
        `}
      >
        <EuiIllustration type={detection} alt="" />
      </div>
      <EuiSpacer size="m" />
      <EuiTitle size="m">
        <h2>{heroLabels.title}</h2>
      </EuiTitle>
      <EuiSpacer size="s" />
      <EuiText
        color="subdued"
        css={css`
          max-width: 440px;
        `}
      >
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
