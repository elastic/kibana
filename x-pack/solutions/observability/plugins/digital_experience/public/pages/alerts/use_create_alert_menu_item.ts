/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AppHeaderMenu } from '@kbn/app-header';
import { i18n } from '@kbn/i18n';
import { OS_NAMES_BY_PLATFORM } from '../../../common/mobile/fields';
import type { toMobileAlertScope } from '../../../common/mobile/mobile_filters';
import type { OverviewFilters } from '../../../common/overview_filters';
import {
  ALERT_WEB_VITALS,
  MOBILE_FREEZE_KINDS,
  RELEASE_REGRESSION_METRICS,
  TRAFFIC_DROP_METRICS,
} from '../../../common/types/alerts';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS } from '../../ebt_constants';
import { useAlertingRulesListHref } from '../../hooks/use_alerting_rule_href';
import { APPLICATION_TAB_LABELS, PAGE_LOADS_LABEL, SESSIONS_LABEL } from '../../labels';
import { VITAL_LABELS } from '../../utils/web_vitals';
import { ALERT_TEMPLATE_LABELS, getFreezeKindLabel } from './alert_template_meta';
import { useCreateAlert, type CreateAlertPrefill } from './create_alert_context';

type AppHeaderMenuItem = NonNullable<AppHeaderMenu['items']>[number];
type MenuItems = NonNullable<AppHeaderMenuItem['items']>;

type AlertScope = { serviceName: string; environment?: string } & (
  | {
      isMobile?: false;
      filters?: OverviewFilters;
      hasUnsupportedFilters?: boolean;
      kuery?: string;
    }
  | ({ isMobile: true } & ReturnType<typeof toMobileAlertScope>)
);

const getTemplateItems = (
  scope: AlertScope,
  openCreateAlert: (prefill: CreateAlertPrefill) => void
): MenuItems => {
  const template = (id: string, label: string, prefill: CreateAlertPrefill) => ({
    id,
    label,
    ebt: { action: DIGITAL_EXPERIENCE_EBT_ACTIONS.CREATE_ALERT },
    run: () => openCreateAlert(prefill),
  });

  if (scope.isMobile) {
    const { isMobile, ...mobile } = scope;
    const { osName } = mobile;
    return [
      template('mobile_crash_free_sessions', ALERT_TEMPLATE_LABELS.mobile_crash_free_sessions, {
        ...mobile,
        templateId: 'mobile_crash_free_sessions',
      }),
      ...MOBILE_FREEZE_KINDS.filter(
        (kind) =>
          !osName || OS_NAMES_BY_PLATFORM[kind === 'anr' ? 'android' : 'ios'].includes(osName)
      ).map((freezeKind) =>
        template(freezeKind, getFreezeKindLabel(freezeKind), {
          ...mobile,
          templateId: 'mobile_freeze_rate',
          freezeKind,
        })
      ),
    ];
  }

  return [
    {
      id: 'web_vital',
      label: ALERT_TEMPLATE_LABELS.web_vital,
      items: ALERT_WEB_VITALS.map((vital) =>
        template(vital, VITAL_LABELS[vital], { ...scope, templateId: 'web_vital', vital })
      ),
    },
    template('js_error_rate', ALERT_TEMPLATE_LABELS.js_error_rate, {
      ...scope,
      templateId: 'js_error_rate',
    }),
    template('error_group_spike', ALERT_TEMPLATE_LABELS.error_group_spike, {
      ...scope,
      templateId: 'error_group_spike',
    }),
    {
      id: 'traffic_drop',
      label: ALERT_TEMPLATE_LABELS.traffic_drop,
      items: TRAFFIC_DROP_METRICS.map((metric) =>
        template(metric, metric === 'sessions' ? SESSIONS_LABEL : PAGE_LOADS_LABEL, {
          ...scope,
          templateId: 'traffic_drop',
          metric,
        })
      ),
    },
    {
      id: 'release_regression',
      label: ALERT_TEMPLATE_LABELS.release_regression,
      // A release rule follows every release of the application, so the view's filters don't apply.
      items: RELEASE_REGRESSION_METRICS.map((metric) =>
        template(
          `release_regression_${metric}`,
          metric === 'js_error_rate' ? ALERT_TEMPLATE_LABELS.js_error_rate : VITAL_LABELS[metric],
          {
            serviceName: scope.serviceName,
            environment: scope.environment,
            templateId: 'release_regression',
            metric,
          }
        )
      ),
    },
  ];
};

export const useCreateAlertMenuItem = (
  scope: AlertScope | undefined
): AppHeaderMenuItem | undefined => {
  const { canReadRules, canManageRules, openCreateAlert } = useCreateAlert();
  const href = useAlertingRulesListHref();
  if (!scope || !canReadRules) {
    return undefined;
  }
  const items = canManageRules ? getTemplateItems(scope, openCreateAlert) : [];
  if (href) {
    items.push({
      id: 'manageRules',
      label: i18n.translate('xpack.digitalExperience.alerts.menu.manageRulesLabel', {
        defaultMessage: 'Manage rules',
      }),
      href,
      target: '_blank',
      separator: items.length ? 'above' : undefined,
    });
  }
  if (!items.length) {
    return undefined;
  }
  return {
    id: 'createAlert',
    order: 2,
    label: APPLICATION_TAB_LABELS.alerts,
    iconType: 'bell',
    testId: 'digitalExperienceHeaderCreateAlert',
    popoverTestId: 'digitalExperienceAlertsMenu',
    items,
  };
};
