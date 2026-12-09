/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import {
  ALERTS_UI_DETECTIONS_PRIVILEGE,
  RULES_UI_EXTERNAL_DETECTIONS_PRIVILEGE,
  ALERTS_UI_READ_PRIVILEGE,
} from '@kbn/security-solution-features/constants';
import {
  ALERT_DETECTIONS,
  ALERT_SUMMARY_PATH,
  ALERTS_PATH,
  ATTACK_DISCOVERY_FEATURE_ID,
  ATTACKS_PATH,
  DETONATE_PATH,
  THREAT_COMMANDS_PATH,
  THREAT_HUNTS_PATH,
  SecurityPageName,
} from '../../common/constants';
import { ALERT_SUMMARY, ALERTS, ATTACKS, DETONATE } from '../app/translations';
import type { LinkItem } from '../common/links/types';
import { IconAlerts } from '../common/icons/alerts';
import { IconAttacks } from '../common/icons/attacks';

export const alertsLink: LinkItem = {
  capabilities: [[ALERTS_UI_READ_PRIVILEGE, ALERTS_UI_DETECTIONS_PRIVILEGE]],
  globalNavPosition: 3,
  globalSearchKeywords: [
    i18n.translate('xpack.securitySolution.appLinks.alerts', {
      defaultMessage: 'Alerts',
    }),
  ],
  id: SecurityPageName.alerts,
  path: ALERTS_PATH,
  title: ALERTS,
};

const alertsSubLink: LinkItem = {
  ...alertsLink,
  globalNavPosition: undefined,
  description: i18n.translate('xpack.securitySolution.appLinks.alerts.description', {
    defaultMessage:
      'Review individual detections triggered by security rules and take immediate action.',
  }),
  landingIcon: IconAlerts,
};

const attacksSubLink: LinkItem = {
  capabilities: [[ALERTS_UI_READ_PRIVILEGE, `${ATTACK_DISCOVERY_FEATURE_ID}.attack-discovery`]],
  globalSearchKeywords: [
    i18n.translate('xpack.securitySolution.appLinks.attacks', {
      defaultMessage: 'Attacks',
    }),
  ],
  id: SecurityPageName.attacks,
  licenseType: 'enterprise',
  path: ATTACKS_PATH,
  title: ATTACKS,
  description: i18n.translate('xpack.securitySolution.appLinks.attacks.description', {
    defaultMessage:
      'View correlated alerts grouped into attack chains to understand scope, impact, and progression.',
  }),
  landingIcon: IconAttacks,
};

const detonateSubLink: LinkItem = {
  capabilities: [[ALERTS_UI_READ_PRIVILEGE, ALERTS_UI_DETECTIONS_PRIVILEGE]],
  globalSearchKeywords: [
    i18n.translate('xpack.securitySolution.appLinks.detonate', {
      defaultMessage: 'Detonate',
    }),
  ],
  hideTimeline: true,
  id: SecurityPageName.detonate,
  path: DETONATE_PATH,
  title: DETONATE,
  description: i18n.translate('xpack.securitySolution.appLinks.detonate.description', {
    defaultMessage:
      'Run suspicious files in an isolated sandbox and review their behavior reports.',
  }),
};

const placeholderThreatIntelLink = (
  id: SecurityPageName.threatHunts | SecurityPageName.threatCommands,
  path: string,
  title: string,
  description: string
): LinkItem => ({
  capabilities: [[ALERTS_UI_READ_PRIVILEGE, ALERTS_UI_DETECTIONS_PRIVILEGE]],
  globalSearchKeywords: [title],
  hideTimeline: true,
  id,
  path,
  title,
  description,
});

/** Prototype pages of the Threat Intel menu. They only show a placeholder. */
export const threatHuntsLink: LinkItem = placeholderThreatIntelLink(
  SecurityPageName.threatHunts,
  THREAT_HUNTS_PATH,
  i18n.translate('xpack.securitySolution.appLinks.threatHunts', {
    defaultMessage: 'Threat Intelligence Hunts',
  }),
  i18n.translate('xpack.securitySolution.appLinks.threatHunts.description', {
    defaultMessage: 'Hunt for threats in your data using the latest threat intelligence.',
  })
);

export const threatCommandsLink: LinkItem = placeholderThreatIntelLink(
  SecurityPageName.threatCommands,
  THREAT_COMMANDS_PATH,
  i18n.translate('xpack.securitySolution.appLinks.threatCommands', {
    defaultMessage: 'Threat Commands',
  }),
  i18n.translate('xpack.securitySolution.appLinks.threatCommands.description', {
    defaultMessage: 'Run commands to act on threats found with threat intelligence.',
  })
);

export const alertDetectionsLinks: LinkItem = {
  id: SecurityPageName.alertDetections,
  title: i18n.translate('xpack.securitySolution.appLinks.alertDetections.title', {
    defaultMessage: 'Detections',
  }),
  path: ALERT_DETECTIONS,
  capabilities: [
    [ALERTS_UI_READ_PRIVILEGE, ALERTS_UI_DETECTIONS_PRIVILEGE],
    [ALERTS_UI_READ_PRIVILEGE, `${ATTACK_DISCOVERY_FEATURE_ID}.attack-discovery`],
  ],
  globalNavPosition: 3,
  globalSearchKeywords: [
    i18n.translate('xpack.securitySolution.appLinks.alertDetections', {
      defaultMessage: 'Detections',
    }),
  ],
  links: [attacksSubLink, alertsSubLink, detonateSubLink],
  skipUrlState: true,
  categories: [
    {
      label: i18n.translate('xpack.securitySolution.appLinks.category.views', {
        defaultMessage: 'Views',
      }),
      linkIds: [SecurityPageName.attacks, SecurityPageName.alerts, SecurityPageName.detonate],
    },
  ],
};

export const alertSummaryLink: LinkItem = {
  capabilities: [[ALERTS_UI_READ_PRIVILEGE, RULES_UI_EXTERNAL_DETECTIONS_PRIVILEGE]],
  globalNavPosition: 3,
  globalSearchKeywords: [
    i18n.translate('xpack.securitySolution.appLinks.alertSummary', {
      defaultMessage: 'Alert summary',
    }),
  ],
  hideTimeline: true,
  id: SecurityPageName.alertSummary,
  path: ALERT_SUMMARY_PATH,
  title: ALERT_SUMMARY,
};
