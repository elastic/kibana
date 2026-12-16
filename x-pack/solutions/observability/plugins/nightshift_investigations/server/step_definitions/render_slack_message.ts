/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IsomerPluginStart } from '@kbn/isomer-plugin/server';
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import type { InvestigationLocator } from '../../common/locators';
import type { GetInvestigationsClient } from '../routes/types';
import { renderInvestigationSlackMessage } from '../lib/notifications/investigation_slack_composition';
import {
  renderSlackMessageStepCommonDefinition,
  renderSlackMessageStepInputSchema,
} from '../../common/workflows/steps/render_slack_message';

/**
 * Renders an investigation's lifecycle message for Slack the way Nightshift notifications do, for
 * workflows that post it themselves with `slack2.sendMessage` or `slack2.updateMessage`.
 */
export const renderSlackMessageStepDefinition = ({
  investigationLocator,
  getInvestigationsClient,
  getIsomerRuntime,
}: {
  investigationLocator: Pick<InvestigationLocator, 'getRedirectUrl'>;
  getInvestigationsClient: GetInvestigationsClient;
  getIsomerRuntime: IsomerPluginStart['getRuntime'];
}) =>
  createServerStepDefinition({
    ...renderSlackMessageStepCommonDefinition,
    handler: async (context) => {
      const {
        kibanaUrl,
        workflow: { spaceId },
      } = context.contextManager.getContext();
      const {
        investigation_id: investigationId,
        phase,
        reason,
      } = renderSlackMessageStepInputSchema.parse(context.input);
      const investigation = await getInvestigationsClient(
        context.contextManager.getFakeRequest(),
        spaceId
      ).getNotifiableInvestigation(investigationId);
      const { text, blocks, withoutNativeBlocks } = renderInvestigationSlackMessage({
          runtime: await getIsomerRuntime(),
          investigation,
          url: new URL(
            investigationLocator.getRedirectUrl({ investigationId }, { spaceId }),
            kibanaUrl
          ).toString(),
          phase,
          reason,
        });
      // The workflow posts this itself and can't resend a refused message, so it gets no native chart.
      return { output: { text, blocks: withoutNativeBlocks ?? blocks } };
    },
  });
