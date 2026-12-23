/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiSpacer } from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { KbnWarningCallout } from '@kbn/ui-callout';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../common/ebt_constants';
import { useKibana } from '../../hooks/use_kibana';
import { useInvestigationModelBanner } from './use_investigation_model_banner';

const TITLE = i18n.translate('xpack.nightshift.investigationModelBanner.title', {
  defaultMessage: 'Investigations use a model Nightshift is not tuned for',
});

const OPEN_SETTINGS_LABEL = i18n.translate(
  'xpack.nightshift.investigationModelBanner.openSettingsButtonLabel',
  {
    defaultMessage: 'Open Feature settings',
  }
);

/** Warning banner shown on every Nightshift entry page while investigations use a non-default model. */
export const InvestigationModelBanner = (): React.ReactElement | null => {
  const { application } = useKibana().services;
  const { isVisible, configuredModelName, recommendedModelName, dismiss } =
    useInvestigationModelBanner();

  if (!isVisible) {
    return null;
  }

  return (
    <>
      <KbnWarningCallout
        title={TITLE}
        text={i18n.translate('xpack.nightshift.investigationModelBanner.description', {
          defaultMessage:
            'Investigations run on {configuredModel} instead of {recommendedModel}, the model Nightshift is tuned for, so they might not work as well. Pick the model of the Nightshift investigation step in Feature settings.',
          values: {
            configuredModel: configuredModelName,
            recommendedModel: recommendedModelName,
          },
        })}
        onDismiss={dismiss}
        actionProps={{
          primary: {
            children: OPEN_SETTINGS_LABEL,
            href: application.getUrlForApp('management', {
              path: '/modelManagement/model_settings',
            }),
            ...getEbtProps({
              action: NIGHTSHIFT_EBT_ACTIONS.OPEN_FEATURE_SETTINGS,
              element: NIGHTSHIFT_EBT_ELEMENTS.INVESTIGATION_MODEL_BANNER,
            }),
            'data-test-subj': 'nightshiftInvestigationModelBannerOpenSettingsButton',
          },
        }}
        data-test-subj="nightshiftInvestigationModelBanner"
      />
      <EuiSpacer size="l" />
    </>
  );
};
