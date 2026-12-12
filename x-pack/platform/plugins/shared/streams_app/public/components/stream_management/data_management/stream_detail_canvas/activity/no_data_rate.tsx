/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiText, useEuiTheme } from '@elastic/eui';
import { formatEventsRate } from '../../../../../services/unit_stats_client/format_stats';
import { getStatNumberStyles } from '../nodes/node_card_styles';

interface NoDataRateProps {
  dataTestSubj: string;
  /** Shows the rate in the weight of the other numbers of the node. */
  emphasized?: boolean;
}

/** What a node shows for No data: a rate of zero, in a subdued color. */
export const NoDataRate = ({ dataTestSubj, emphasized = false }: NoDataRateProps) => {
  const { euiTheme } = useEuiTheme();

  return (
    <EuiText
      size="xs"
      color="subdued"
      css={emphasized ? getStatNumberStyles(euiTheme) : undefined}
      data-test-subj={dataTestSubj}
    >
      {formatEventsRate(0)}
    </EuiText>
  );
};
