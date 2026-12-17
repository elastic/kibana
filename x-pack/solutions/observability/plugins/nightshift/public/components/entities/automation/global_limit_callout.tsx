/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { getEbtProps } from '@kbn/ebt-click';
import { KbnWarningCallout } from '@kbn/ui-callout';
import { i18n } from '@kbn/i18n';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../../common/ebt_constants';
import type { AutomationBlockingLimit } from '../../../data/run_quotas/automation_blocking_limit';

const globalLimitLabels = {
  getTitle: (limit: number) =>
    i18n.translate('xpack.nightshift.automations.globalLimitBannerTitle', {
      defaultMessage: 'Automations reached a daily run limit of {limit} for this deployment',
      values: { limit },
    }),
  body: i18n.translate('xpack.nightshift.automations.globalLimitBannerBody', {
    defaultMessage:
      'Further triggers will be skipped until the limit resets at midnight (UTC). Already started investigations will continue.',
  }),
  zeroBody: i18n.translate('xpack.nightshift.automations.globalLimitBannerZeroBody', {
    defaultMessage:
      'Further triggers will be skipped until the limit is changed or enforcement is turned off. Already started investigations will continue.',
  }),
  zeroTotalBody: i18n.translate('xpack.nightshift.automations.totalLimitBannerZeroBody', {
    defaultMessage:
      'The limit covers automatic and manual investigations together. Further triggers will be skipped until the limit is changed or enforcement is turned off. Already started investigations will continue.',
  }),
  getTotalTitle: (limit: number) =>
    i18n.translate('xpack.nightshift.automations.totalLimitBannerTitle', {
      defaultMessage: 'Investigations reached a daily limit of {limit} for this deployment',
      values: { limit },
    }),
  totalBody: i18n.translate('xpack.nightshift.automations.totalLimitBannerBody', {
    defaultMessage:
      'The limit covers automatic and manual investigations together. Further triggers will be skipped until it resets at midnight (UTC). Already started investigations will continue.',
  }),
  goToSettings: i18n.translate('xpack.nightshift.automations.globalLimitBannerGoToSettings', {
    defaultMessage: 'Open settings',
  }),
};

const getBody = (group: AutomationBlockingLimit, limit: number): string => {
  if (group === 'total_investigation') {
    return limit === 0 ? globalLimitLabels.zeroTotalBody : globalLimitLabels.totalBody;
  }
  return limit === 0 ? globalLimitLabels.zeroBody : globalLimitLabels.body;
};

export const GlobalLimitCallout = ({
  group,
  limit,
  settingsHref,
}: {
  group: AutomationBlockingLimit;
  limit: number;
  settingsHref?: string;
}) => (
  <KbnWarningCallout
    announceOnMount
    size="s"
    title={
      group === 'total_investigation'
        ? globalLimitLabels.getTotalTitle(limit)
        : globalLimitLabels.getTitle(limit)
    }
    text={getBody(group, limit)}
    actionProps={
      settingsHref
        ? {
            primary: {
              children: globalLimitLabels.goToSettings,
              href: settingsHref,
              'data-test-subj': 'automationsGlobalLimitSettingsLink',
              ...getEbtProps({
                action: NIGHTSHIFT_EBT_ACTIONS.VIEW_SETTINGS,
                element: NIGHTSHIFT_EBT_ELEMENTS.AUTOMATIONS_LIST,
              }),
            },
          }
        : undefined
    }
    data-test-subj="automationsGlobalLimitBanner"
  />
);
