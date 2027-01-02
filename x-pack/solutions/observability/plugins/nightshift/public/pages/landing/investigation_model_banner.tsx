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
import { KbnDangerCallout, KbnWarningCallout } from '@kbn/ui-callout';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../common/ebt_constants';
import { useKibana } from '../../hooks/use_kibana';
import {
  useInvestigationModelBanner,
  type InvestigationModelUnavailableReason,
} from './use_investigation_model_banner';

const TITLE = i18n.translate('xpack.nightshift.investigationModelBanner.title', {
  defaultMessage: 'Investigations use a model Nightshift is not tuned for',
});

const UNAVAILABLE_TITLE = i18n.translate(
  'xpack.nightshift.investigationModelBanner.unavailableTitle',
  {
    defaultMessage: 'Investigations have no available model',
  }
);

const OPEN_SETTINGS_LABEL = i18n.translate(
  'xpack.nightshift.investigationModelBanner.openSettingsButtonLabel',
  {
    defaultMessage: 'Open Feature settings',
  }
);

const getUnavailableDescription = ({
  reason,
  configuredModelName,
  recommendedModelName,
}: {
  reason: InvestigationModelUnavailableReason;
  configuredModelName?: string;
  recommendedModelName: string;
}): string => {
  if (reason === 'recommendedModelUnavailable') {
    return i18n.translate(
      'xpack.nightshift.investigationModelBanner.recommendedModelUnavailableDescription',
      {
        defaultMessage:
          '{recommendedModel}, the model Nightshift investigations are tuned for, is not available in this deployment, for example because it is not offered in your region or the region policy blocks it. Investigations fail until you pick another model for the Nightshift investigation step in Feature settings.',
        values: { recommendedModel: recommendedModelName },
      }
    );
  }
  if (configuredModelName) {
    return i18n.translate(
      'xpack.nightshift.investigationModelBanner.configuredModelBlockedDescription',
      {
        defaultMessage:
          'The region policy of this deployment blocks {configuredModel}, the model picked for the Nightshift investigation step in Feature settings, so investigations fail. Pick an available model in Feature settings.',
        values: { configuredModel: configuredModelName },
      }
    );
  }
  return i18n.translate(
    'xpack.nightshift.investigationModelBanner.configuredModelsMissingDescription',
    {
      defaultMessage:
        'None of the models picked for the Nightshift investigation step in Feature settings exist, so investigations fail. Pick an available model in Feature settings.',
    }
  );
};

/**
 * Banner shown on every Nightshift entry page about the investigation model: an error while
 * investigations have no usable model to run on, else a warning while they use a non-default model.
 */
export const InvestigationModelBanner = (): React.ReactElement | null => {
  const { application } = useKibana().services;
  const { isVisible, unavailableReason, configuredModelName, recommendedModelName, dismiss } =
    useInvestigationModelBanner();

  if (!isVisible) {
    return null;
  }

  const featureSettingsHref = application.getUrlForApp('management', {
    path: '/modelManagement/model_settings',
  });

  if (unavailableReason) {
    return (
      <>
        <KbnDangerCallout
          announceOnMount
          title={UNAVAILABLE_TITLE}
          text={getUnavailableDescription({
            reason: unavailableReason,
            configuredModelName,
            recommendedModelName,
          })}
          onDismiss={dismiss}
          actionProps={{
            primary: {
              children: OPEN_SETTINGS_LABEL,
              href: featureSettingsHref,
              ...getEbtProps({
                action: NIGHTSHIFT_EBT_ACTIONS.OPEN_FEATURE_SETTINGS,
                element: NIGHTSHIFT_EBT_ELEMENTS.INVESTIGATION_MODEL_UNAVAILABLE_BANNER,
              }),
              'data-test-subj': 'nightshiftInvestigationModelUnavailableBannerOpenSettingsButton',
            },
          }}
          data-test-subj="nightshiftInvestigationModelUnavailableBanner"
        />
        <EuiSpacer size="l" />
      </>
    );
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
            href: featureSettingsHref,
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
