/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiLoadingSpinner, EuiText, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import React, { memo, useEffect, useRef, useState } from 'react';
import { i18n } from '@kbn/i18n';
import {
  type ExecutionStatus,
  TerminalExecutionStatuses,
  type WorkflowStepExecutionDto,
} from '@kbn/workflows/types/latest';
import type { StepLogEntry, StepLogsApi, StepLogsConfig } from '@kbn/workflows-extensions/public';

const INITIAL_POLL_INTERVAL_MS = 500;
const MAX_POLL_INTERVAL_MS = 5000;
/** Extra polls after the step is already terminal so late-indexed engine logs can appear. */
const POST_TERMINAL_RETRIES = 3;

// Classic VGA ANSI palette tuned for a dark terminal surface.
const ANSI_FG: Record<number, string> = {
  30: '#000000',
  31: '#cd3131',
  32: '#0dbc79',
  33: '#e5e510',
  34: '#2472c8',
  35: '#bc3fbc',
  36: '#11a8cd',
  37: '#e5e5e5',
  90: '#666666',
  91: '#f14c4c',
  92: '#23d18b',
  93: '#f5f543',
  94: '#3b8eea',
  95: '#d670d6',
  96: '#29b8db',
  97: '#e5e5e5',
};

const ansi256ToHex = (n: number): string => {
  if (n < 16) return ANSI_FG[n < 8 ? n + 30 : n + 82] ?? '#ffffff';
  if (n < 232) {
    const i = n - 16;
    const toHex = (v: number) => (v === 0 ? 0 : 55 + 40 * v).toString(16).padStart(2, '0');
    return `#${toHex(Math.floor(i / 36))}${toHex(Math.floor((i % 36) / 6))}${toHex(i % 6)}`;
  }
  const v = (8 + (n - 232) * 10).toString(16).padStart(2, '0');
  return `#${v}${v}${v}`;
};

interface AnsiState {
  fg?: string;
  bg?: string;
  bold: boolean;
}

const applyExtendedColor = (
  codes: number[],
  i: number,
  isFg: boolean,
  state: AnsiState
): { state: AnsiState; advance: number } | null => {
  if (codes[i + 1] === 5 && codes[i + 2] !== undefined) {
    const color = ansi256ToHex(codes[i + 2]);
    return {
      state: isFg ? { ...state, fg: color } : { ...state, bg: color },
      advance: 3,
    };
  }
  if (codes[i + 1] === 2 && codes[i + 4] !== undefined) {
    const color = `rgb(${codes[i + 2]},${codes[i + 3]},${codes[i + 4]})`;
    return {
      state: isFg ? { ...state, fg: color } : { ...state, bg: color },
      advance: 5,
    };
  }
  return null;
};

/** @internal exported for unit tests */
export const applyAnsiCode = (
  codes: number[],
  i: number,
  state: AnsiState,
  rawParam: string
): { state: AnsiState; advance: number } => {
  const c = codes[i];
  if (c === 0 || (rawParam === '' && codes.length === 1))
    return { state: { bold: false }, advance: 1 };
  if (c === 1) return { state: { ...state, bold: true }, advance: 1 };
  if (c === 22) return { state: { ...state, bold: false }, advance: 1 };
  if (c === 39) return { state: { ...state, fg: undefined }, advance: 1 };
  if (c === 49) return { state: { ...state, bg: undefined }, advance: 1 };
  if ((c >= 30 && c <= 37) || (c >= 90 && c <= 97))
    return { state: { ...state, fg: ANSI_FG[c] }, advance: 1 };
  if ((c >= 40 && c <= 47) || (c >= 100 && c <= 107))
    return { state: { ...state, bg: ANSI_FG[c - 10] }, advance: 1 };
  if (c === 38 || c === 48) {
    const extended = applyExtendedColor(codes, i, c === 38, state);
    if (extended) return extended;
  }
  return { state, advance: 1 };
};

/** @internal exported for unit tests */
export const ansiToSpans = (text: string): React.ReactNode[] => {
  const result: React.ReactNode[] = [];
  let state: AnsiState = { bold: false };
  let last = 0;
  let idx = 0;
  const re = /\x1b\[([0-9;]*)m/g;
  let m: RegExpExecArray | null;

  const flush = (end: number) => {
    if (end <= last) return;
    const chunk = text.slice(last, end);
    const style: React.CSSProperties = {};
    if (state.fg) style.color = state.fg;
    if (state.bg) style.backgroundColor = state.bg;
    if (state.bold) style.fontWeight = 'bold';
    result.push(
      <span key={idx++} style={style}>
        {chunk}
      </span>
    );
  };

  while ((m = re.exec(text)) !== null) {
    flush(m.index);
    last = m.index + m[0].length;
    const codes = m[1].split(';').map(Number);
    let i = 0;
    while (i < codes.length) {
      const { state: next, advance } = applyAnsiCode(codes, i, state, m[1]);
      state = next;
      i += advance;
    }
  }
  flush(text.length);
  return result;
};

const entriesEqual = (a: StepLogEntry[], b: StepLogEntry[]): boolean => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (
      a[i].message !== b[i].message ||
      a[i].timestamp !== b[i].timestamp ||
      a[i].level !== b[i].level
    ) {
      return false;
    }
  }
  return true;
};

/** Keep chronological order when entries carry timestamps; otherwise preserve resolver order. */
const sortLogEntries = (entries: StepLogEntry[]): StepLogEntry[] => {
  if (entries.length < 2 || !entries.some((e) => e.timestamp)) {
    return entries;
  }
  return [...entries].sort((a, b) => {
    if (!a.timestamp && !b.timestamp) return 0;
    if (!a.timestamp) return 1;
    if (!b.timestamp) return -1;
    return a.timestamp.localeCompare(b.timestamp);
  });
};

const TerminalLogsView = memo<{ entries: StepLogEntry[] }>(({ entries }) => {
  const { euiTheme } = useEuiTheme();
  // Ink/ghost keep ANSI black/white readable in both Kibana color modes.
  const terminalCss = css({
    fontFamily: 'monospace',
    fontSize: 12,
    lineHeight: 1.5,
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-all',
    backgroundColor: euiTheme.colors.ink,
    color: euiTheme.colors.ghost,
    padding: `${euiTheme.size.s} ${euiTheme.size.m}`,
    borderRadius: euiTheme.border.radius.medium,
    maxHeight: 320,
    overflow: 'auto',
  });
  return (
    <div css={terminalCss} data-test-subj="workflowExecutionStepLogsTerminal">
      {entries.map((entry, i) => {
        const color =
          entry.level === 'error'
            ? euiTheme.colors.danger
            : entry.level === 'warn'
              ? euiTheme.colors.warning
              : undefined;
        return (
          <div key={i} style={color ? { color } : undefined}>
            {ansiToSpans(entry.message)}
          </div>
        );
      })}
    </div>
  );
});
TerminalLogsView.displayName = 'TerminalLogsView';

interface StepLogsViewProps {
  stepExecution: WorkflowStepExecutionDto;
  config: StepLogsConfig;
  logsApi: StepLogsApi;
}

const resolveLogs = (
  stepExecution: WorkflowStepExecutionDto,
  config: StepLogsConfig,
  logsApi: StepLogsApi
): Promise<StepLogEntry[]> => {
  const { getLogs } = config;
  const promise = getLogs
    ? Promise.resolve(getLogs({ stepExecution, logsApi }))
    : logsApi.fetchLogs().then((raw) =>
        raw.map((e) => ({
          message: e.message,
          timestamp: e.timestamp,
          level:
            e.level === 'info' || e.level === 'warn' || e.level === 'error' ? e.level : undefined,
        }))
      );
  return promise.then(sortLogEntries);
};

export const StepLogsView: React.FC<StepLogsViewProps> = ({ stepExecution, config, logsApi }) => {
  const [entries, setEntries] = useState<StepLogEntry[] | null>(null);
  const [hasError, setHasError] = useState(false);

  // Refs so the poll loop always reads the latest values without restarting on every parent re-render.
  const stepExecutionRef = useRef(stepExecution);
  stepExecutionRef.current = stepExecution;
  const configRef = useRef(config);
  configRef.current = config;

  const applyResult = (result: StepLogEntry[]) => {
    setEntries((prev) => (prev && entriesEqual(prev, result) ? prev : result));
    setHasError(false);
  };

  useEffect(() => {
    let cancelled = false;
    let delay = INITIAL_POLL_INTERVAL_MS;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    let postTerminalRemaining = POST_TERMINAL_RETRIES;

    const isTerminal = () =>
      TerminalExecutionStatuses.includes(stepExecutionRef.current.status as ExecutionStatus);

    const poll = async () => {
      if (cancelled) return;
      // Stop only when the step was already terminal before this fetch started, so there is
      // always one last fetch after the step finishes and late-indexed logs are not missed.
      const wasTerminal = isTerminal();
      try {
        const result = await resolveLogs(stepExecutionRef.current, configRef.current, logsApi);
        if (!cancelled) {
          applyResult(result);
        }
      } catch {
        // keep previous entries on fetch error, keep polling while the step is running
        if (!cancelled) setHasError(true);
      }
      if (cancelled) return;
      if (!wasTerminal) {
        // Back off gradually so long-running steps do not poll at full rate forever.
        delay = Math.min(delay * 1.5, MAX_POLL_INTERVAL_MS);
        timeoutId = setTimeout(poll, delay);
        return;
      }
      // Bounded retries after completion — engine logs can still be indexing.
      if (postTerminalRemaining > 0) {
        postTerminalRemaining -= 1;
        delay = Math.min(delay * 1.5, MAX_POLL_INTERVAL_MS);
        timeoutId = setTimeout(poll, delay);
      }
    };

    poll();
    return () => {
      cancelled = true;
      if (timeoutId) clearTimeout(timeoutId);
    };
  }, [logsApi]); // logsApi is memoized on stepExecution.id — restarts only when the step changes

  const { getLogs } = config;
  const { status: stepStatus, output: stepOutput, input: stepInput } = stepExecution;

  // When a custom getLogs resolver depends on final step I/O, refresh once that payload arrives
  // after polling has already stopped for a terminal status.
  useEffect(() => {
    if (!getLogs) return;
    if (!TerminalExecutionStatuses.includes(stepStatus as ExecutionStatus)) return;

    let cancelled = false;
    resolveLogs(stepExecutionRef.current, configRef.current, logsApi)
      .then((result) => {
        if (!cancelled) applyResult(result);
      })
      .catch(() => {
        if (!cancelled) setHasError(true);
      });

    return () => {
      cancelled = true;
    };
  }, [logsApi, getLogs, stepStatus, stepOutput, stepInput]);

  if (entries === null) {
    if (hasError) {
      return (
        <EuiText color="danger" size="s">
          <p data-test-subj="workflowExecutionStepLogsError">
            {i18n.translate('workflows.executionFlyout.stepDetail.logsFetchErrorMessage', {
              defaultMessage: 'Failed to load logs.',
            })}
          </p>
        </EuiText>
      );
    }
    return <EuiLoadingSpinner size="m" />;
  }

  return (
    <>
      {hasError && (
        <EuiText color="danger" size="s" css={{ marginBottom: 8 }}>
          <p data-test-subj="workflowExecutionStepLogsError">
            {i18n.translate('workflows.executionFlyout.stepDetail.logsRefreshErrorMessage', {
              defaultMessage: 'Failed to refresh logs. Showing the last successful load.',
            })}
          </p>
        </EuiText>
      )}
      {entries.length === 0 ? (
        <EuiText color="subdued" size="s">
          <p>
            {i18n.translate('workflows.executionFlyout.stepDetail.logsEmptyDescription', {
              defaultMessage: 'No logs.',
            })}
          </p>
        </EuiText>
      ) : (
        <TerminalLogsView entries={entries} />
      )}
    </>
  );
};
