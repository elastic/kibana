/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback } from 'react';
import { useAgentBuilderAvailability } from '../../../../../agent_builder/hooks/use_agent_builder_availability';
import { useKibana } from '../../../../../common/lib/kibana';
import { buildRiskSpikePrompt } from './risk_spike_prompt';
import type { RiskSpike } from './detect_risk_spikes';
import type { RiskSpikeDetailsState } from './use_risk_spike_details';

interface InvestigateRiskSpikeInput {
  spike: RiskSpike;
  startTimeLabel: string;
  endTimeLabel: string;
  state: RiskSpikeDetailsState;
}

/**
 * Opens a new Agent Builder conversation with the facts of a spike as the first message, ready for
 * the user to send. It is not available to a user who cannot use Agent Builder.
 */
export const useInvestigateRiskSpike = ({
  spike,
  startTimeLabel,
  endTimeLabel,
  state,
}: InvestigateRiskSpikeInput): { isAvailable: boolean; investigate: () => void } => {
  const { agentBuilder } = useKibana().services;
  const { isAgentBuilderEnabled } = useAgentBuilderAvailability();
  const isAvailable = isAgentBuilderEnabled && Boolean(agentBuilder?.openChat);

  const investigate = useCallback(() => {
    agentBuilder?.openChat?.({
      newConversation: true,
      initialMessage: buildRiskSpikePrompt({ spike, startTimeLabel, endTimeLabel, state }),
      autoSendInitialMessage: false,
      sessionTag: 'security',
    });
  }, [agentBuilder, spike, startTimeLabel, endTimeLabel, state]);

  return { isAvailable, investigate };
};
