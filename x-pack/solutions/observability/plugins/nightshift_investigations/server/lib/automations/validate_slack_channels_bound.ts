/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { badRequest, serverUnavailable } from '@hapi/boom';
import type { KibanaRequest } from '@kbn/core-http-server';
import { isSlackChannelId } from '../../../common';
import type { SlackChannelBindingChecker } from '../../types';
import { isElasticAppSlackChannelCompletion } from './slack_completion';
import type { NightshiftAutomationAttributes } from './types';

export const validateSlackChannelsBound = async ({
  automation,
  request,
  checker,
  storedDestinations = new Set<string>(),
}: {
  automation: Pick<NightshiftAutomationAttributes, 'completions'>;
  request: KibanaRequest;
  checker: SlackChannelBindingChecker | undefined;
  storedDestinations?: ReadonlySet<string>;
}): Promise<void> => {
  const channels = new Set<string>();
  for (const completion of automation.completions) {
    const channel = completion.destination?.trim();
    if (!isElasticAppSlackChannelCompletion(completion) || !channel) {
      continue;
    }
    if (isSlackChannelId(channel)) {
      channels.add(channel);
    } else if (!storedDestinations.has(channel)) {
      throw badRequest(
        i18n.translate('xpack.nightshiftInvestigations.automations.slackDestinationNotId', {
          defaultMessage: 'Slack destinations must be a channel ID, not a channel name.',
        })
      );
    }
  }
  if (channels.size === 0) return;
  if (!checker) {
    throw badRequest(
      i18n.translate('xpack.nightshiftInvestigations.automations.slackAppUnavailable', {
        defaultMessage: 'The Elastic Slack App is not available on this deployment.',
      })
    );
  }
  for (const channel of channels) {
    const isBound = await checker(request, channel).catch(() => {
      throw serverUnavailable(
        i18n.translate('xpack.nightshiftInvestigations.automations.slackChannelCheckFailed', {
          defaultMessage: 'Could not check that Slack channel {channel} is connected.',
          values: { channel },
        })
      );
    });
    if (!isBound) {
      throw badRequest(
        i18n.translate('xpack.nightshiftInvestigations.automations.slackChannelNotConnected', {
          defaultMessage: 'Slack channel {channel} is not connected to Nightshift.',
          values: { channel },
        })
      );
    }
  }
};
