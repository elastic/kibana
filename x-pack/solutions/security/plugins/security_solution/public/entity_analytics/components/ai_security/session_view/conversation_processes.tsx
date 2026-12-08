/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { EuiText, useEuiTheme } from '@elastic/eui';
import { shortenCommand } from '../utils';
import type { ProcessLines } from './conversation_steps';
import { collapseRepeats, getMostCommonName } from './timeline_rows';
import * as t from './conversation_translations';

export const PROCESS_LINES_TEST_ID = 'aiConversationProcesses';

const Line = ({ commandLine, count }: { commandLine: string; count: number }) => {
  const { euiTheme } = useEuiTheme();
  return (
    <div css={{ display: 'flex', gap: euiTheme.size.s, minWidth: 0 }}>
      <code
        title={commandLine}
        className="eui-textTruncate"
        css={{
          fontFamily: euiTheme.font.familyCode,
          fontSize: euiTheme.size.m,
          color: euiTheme.colors.textSubdued,
        }}
      >
        {shortenCommand(commandLine)}
      </code>
      {count > 1 && (
        <EuiText size="xs" color="subdued" css={{ whiteSpace: 'nowrap' }}>
          {`× ${count}`}
        </EuiText>
      )}
    </div>
  );
};

/**
 * The processes Elastic Defend saw between two steps: small, grey, in the code font. A run of them is one line with its count,
 * and a command repeated is one line with how many times.
 */
export const ProcessLinesView = ({ lines }: { lines: ProcessLines }) => {
  const { entry } = lines;
  const processes = useMemo(
    () => (entry.kind === 'fold' ? entry.processes : [entry.step]),
    [entry]
  );
  const repeats = useMemo(() => collapseRepeats(processes), [processes]);
  const name = getMostCommonName(processes);
  return (
    <div data-test-subj={PROCESS_LINES_TEST_ID}>
      {entry.kind === 'fold' && (
        <EuiText size="xs" color="subdued">
          {name ? t.PROCESSES_MOSTLY(processes.length, name) : t.PROCESSES_COUNT(processes.length)}
        </EuiText>
      )}
      {repeats.map(({ commandLine, count }) => (
        <Line key={commandLine} commandLine={commandLine} count={count} />
      ))}
    </div>
  );
};
