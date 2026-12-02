/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiText } from '@elastic/eui';
import type { AgentRow } from '../types';
import { NO_MACHINES_CLAUDE_CODE, NO_MACHINES_CURSOR } from '../translations';

/** In place of a dash: says why a cell has no value. */
export const EmptyReason = ({
  text,
  'data-test-subj': dataTestSubj = 'aiSecurityEmptyReason',
}: {
  readonly text: string;
  readonly 'data-test-subj'?: string;
}) => (
  <EuiText
    size="xs"
    color="subdued"
    className="eui-textTruncate"
    title={text}
    data-test-subj={dataTestSubj}
  >
    {text}
  </EuiText>
);

/** An agent with no machine is one no Defend event named, so only its vendor's telemetry saw it. */
export const getNoMachinesReason = ({ agentName }: Pick<AgentRow, 'agentName'>): string =>
  agentName === 'cursor' ? NO_MACHINES_CURSOR : NO_MACHINES_CLAUDE_CODE;
