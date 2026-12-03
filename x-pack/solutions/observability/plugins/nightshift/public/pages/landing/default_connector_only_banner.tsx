/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { KbnDangerCallout } from '@kbn/ui-callout';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../common/ebt_constants';

const TITLE = i18n.translate('xpack.nightshift.defaultConnectorOnlyBanner.title', {
  defaultMessage: 'Nightshift is blocked by the "Default connector only" setting',
});

const DESCRIPTION = i18n.translate('xpack.nightshift.defaultConnectorOnlyBanner.description', {
  defaultMessage:
    'This GenAI setting restricts every AI feature to the default connector. Nightshift runs each of its steps on a specific model, so detection and investigations fail while the setting is on. Turn it off in GenAI Settings to use Nightshift.',
});

const OPEN_SETTINGS_LABEL = i18n.translate(
  'xpack.nightshift.defaultConnectorOnlyBanner.openSettingsButtonLabel',
  {
    defaultMessage: 'Open GenAI Settings',
  }
);

export const DefaultConnectorOnlyBanner = ({
  genAiSettingsHref,
  onDismiss,
}: {
  genAiSettingsHref: string;
  onDismiss: () => void;
}): React.ReactElement => {
  return (
    <KbnDangerCallout
      announceOnMount
      title={TITLE}
      text={DESCRIPTION}
      onDismiss={onDismiss}
      actionProps={{
        primary: {
          children: OPEN_SETTINGS_LABEL,
          href: genAiSettingsHref,
          ...getEbtProps({
            action: NIGHTSHIFT_EBT_ACTIONS.OPEN_GEN_AI_SETTINGS,
            element: NIGHTSHIFT_EBT_ELEMENTS.DEFAULT_CONNECTOR_ONLY_BANNER,
          }),
          'data-test-subj': 'nightshiftDefaultConnectorOnlyBannerOpenSettingsButton',
        },
      }}
      data-test-subj="nightshiftDefaultConnectorOnlyBanner"
    />
  );
};
