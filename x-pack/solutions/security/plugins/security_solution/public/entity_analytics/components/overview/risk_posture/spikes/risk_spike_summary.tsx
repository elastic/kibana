/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiLink, EuiSkeletonText, EuiText, useEuiTheme } from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';
import { AiButton } from '@kbn/shared-ux-ai-components';
import type { RiskSpikeDetails, RiskSpikeMover } from '../queries/risk_spike_movers_query';
import {
  SPIKE_ENTITIES_FAILED,
  SPIKE_INVESTIGATE_BUTTON,
  SPIKE_ENTITIES_LOADING,
  SPIKE_NOT_SETTLED,
  SPIKE_WHAT_HAPPENED,
  getSpikeRiseSentence,
} from '../translations';
import type { RiskSpike } from './detect_risk_spikes';
import type { RiskSpikeDetailsState } from './use_risk_spike_details';

const NAMED_ENTITIES = 2;

interface RiskSpikeSummaryProps {
  spike: RiskSpike;
  startTimeLabel: string;
  endTimeLabel: string;
  state: RiskSpikeDetailsState;
  onOpenEntity: (mover: RiskSpikeMover) => void;
  onInvestigate?: () => void;
}

const renderEntities = (
  { movedIn, movers }: RiskSpikeDetails,
  onOpenEntity: (mover: RiskSpikeMover) => void
) => {
  const named = movers.slice(0, NAMED_ENTITIES);
  const rest = movedIn - named.length;
  const link = (mover: RiskSpikeMover) => (
    <EuiLink
      key={mover.entityId}
      onClick={() => onOpenEntity(mover)}
      css={{ overflowWrap: 'anywhere' }}
    >
      {mover.name}
    </EuiLink>
  );
  const getShape = () => {
    if (named.length === 1) return rest > 0 ? 'oneAndMore' : 'one';
    return rest > 0 ? 'twoAndMore' : 'two';
  };

  if (named.length === 0) return null;
  return (
    <FormattedMessage
      id="xpack.securitySolution.entityAnalytics.overview.riskPosture.spike.crossedInto"
      defaultMessage="{shape, select, one {{first} crossed into high or critical risk.} two {{first} and {second} crossed into high or critical risk.} oneAndMore {{first} and {rest, number} more crossed into high or critical risk.} other {{first}, {second} and {rest, number} more crossed into high or critical risk.}}"
      values={{
        shape: getShape(),
        first: link(named[0]),
        second: named[1] ? link(named[1]) : null,
        rest,
      }}
    />
  );
};

export const RiskSpikeSummary: React.FC<RiskSpikeSummaryProps> = ({
  spike,
  startTimeLabel,
  endTimeLabel,
  state,
  onOpenEntity,
  onInvestigate,
}) => {
  const { euiTheme } = useEuiTheme();

  return (
    <div css={{ maxWidth: 340 }}>
      <EuiText size="xs" color="subdued" textAlign="right" css={{ marginBottom: euiTheme.size.s }}>
        {endTimeLabel}
      </EuiText>
      <EuiText component='p' size='xs'>
        <strong>{SPIKE_WHAT_HAPPENED}</strong>{' '}
        {getSpikeRiseSentence(spike.countBefore, spike.countAfter, startTimeLabel, endTimeLabel)}
        {!spike.isSettled && ` ${SPIKE_NOT_SETTLED}`}
        {state.status === 'ready' && <> {renderEntities(state.details, onOpenEntity)}</>}
        {state.status === 'failed' && ` ${SPIKE_ENTITIES_FAILED}`}
      </EuiText>
      {state.status === 'loading' && (
        <EuiSkeletonText lines={2} size="s" isLoading contentAriaLabel={SPIKE_ENTITIES_LOADING} />
      )}
      {onInvestigate && (
        <AiButton
          variant="empty"
          size="xs"
          iconType="sparkles"
          flush="left"
          onClick={onInvestigate}
          css={{ marginTop: euiTheme.size.s }}
        >
          {SPIKE_INVESTIGATE_BUTTON}
        </AiButton>
      )}
    </div>
  );
}
