/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { AutomationRequirement } from './types';

export const DIMMED_OPACITY = 0.5;

export const REQUIREMENT_ICON: Record<AutomationRequirement, string> = {
  slack: 'logoSlack',
  github: 'logoGithub',
};

export const getRequirementName = (requirement: AutomationRequirement): string =>
  requirement === 'slack'
    ? i18n.translate('xpack.nightshift.automations.connections.slackName', {
        defaultMessage: 'Slack',
      })
    : i18n.translate('xpack.nightshift.automations.connections.githubName', {
        defaultMessage: 'GitHub',
      });
