/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart } from '@kbn/core/public';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../common/ebt_constants';

/** Tells the user Overview moved under More, and how to show it again. */
export const showOverviewHiddenToast = ({
  coreStart,
  onCustomizeNavigation,
}: {
  coreStart: CoreStart;
  onCustomizeNavigation: () => void;
}): void => {
  const { toasts } = coreStart.notifications;
  const toast = toasts.add({
    title: i18n.translate('xpack.nightshift.overviewNav.hiddenToastTitle', {
      defaultMessage: 'Overview is now under More',
    }),
    text: i18n.translate('xpack.nightshift.overviewNav.hiddenToastText', {
      defaultMessage:
        "Elastic nightshift is where you'll find problems and investigations. To show Overview again, go to More, then Customize navigation.",
    }),
    // Stays until closed: enabling Nightshift takes minutes, and a user who walked away would
    // otherwise come back to Overview gone with nothing saying where.
    toastLifeTimeMs: Infinity,
    'data-test-subj': 'nightshiftOverviewHiddenToast',
    actionProps: {
      primary: {
        children: i18n.translate('xpack.nightshift.overviewNav.customizeNavigationButton', {
          defaultMessage: 'Customize navigation',
        }),
        onClick: () => {
          toasts.remove(toast);
          onCustomizeNavigation();
        },
        'data-test-subj': 'nightshiftOverviewHiddenToastCustomizeButton',
        ...getEbtProps({
          action: NIGHTSHIFT_EBT_ACTIONS.CUSTOMIZE_NAVIGATION,
          element: NIGHTSHIFT_EBT_ELEMENTS.OVERVIEW_HIDDEN_TOAST,
        }),
      },
    },
  });
};
