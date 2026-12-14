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
import { KbnDangerCallout } from '@kbn/ui-callout';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../common/ebt_constants';
import { useKibana } from '../../hooks/use_kibana';
import { useDefaultConnectorOnlyBanner } from './use_default_connector_only_banner';

const TITLE = i18n.translate('xpack.nightshift.defaultConnectorOnlyBanner.title', {
  defaultMessage: 'Nightshift is blocked by the "Default connector only" setting',
});

const DESCRIPTION = i18n.translate('xpack.nightshift.defaultConnectorOnlyBanner.description', {
  defaultMessage:
    'This GenAI setting restricts every AI feature to the default connector. Nightshift detection runs each of its steps on a specific model, so it fails while the setting is on, and investigations run on the default connector instead of the model they are tuned for. Turn the setting off in GenAI Settings to use Nightshift.',
});

const OPEN_SETTINGS_LABEL = i18n.translate(
  'xpack.nightshift.defaultConnectorOnlyBanner.openSettingsButtonLabel',
  {
    defaultMessage: 'Open GenAI Settings',
  }
);

/** Error banner shown on every Nightshift entry page while "Default connector only" is on. */
export const DefaultConnectorOnlyBanner = (): React.ReactElement | null => {
  const { application } = useKibana().services;
  const { isVisible, dismiss } = useDefaultConnectorOnlyBanner();

  if (!isVisible) {
    return null;
  }

  return (
    <>
      <KbnDangerCallout
        announceOnMount
        title={TITLE}
        text={DESCRIPTION}
        onDismiss={dismiss}
        actionProps={{
          primary: {
            children: OPEN_SETTINGS_LABEL,
            href: application.getUrlForApp('management', { path: '/ai/genAiSettings' }),
            ...getEbtProps({
              action: NIGHTSHIFT_EBT_ACTIONS.OPEN_GEN_AI_SETTINGS,
              element: NIGHTSHIFT_EBT_ELEMENTS.DEFAULT_CONNECTOR_ONLY_BANNER,
            }),
            'data-test-subj': 'nightshiftDefaultConnectorOnlyBannerOpenSettingsButton',
          },
        }}
        data-test-subj="nightshiftDefaultConnectorOnlyBanner"
      />
      <EuiSpacer size="l" />
    </>
  );
};
