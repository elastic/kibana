/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ToolCallEvidence } from '@kbn/evals-plugin/server';
import { detectFailures } from './failure_causes';

const bash = (
  command: string,
  output: { stdout?: string; stderr?: string; exit_code?: number },
  connectorId?: string
): ToolCallEvidence => {
  const { stdout = '', stderr = '', exit_code: exitCode = 0 } = output;
  const args = { command, ...(connectorId ? { connector_id: connectorId } : {}) };
  if (exitCode === 0) {
    return {
      tool_id: 'nightshift_sandbox_bash',
      arguments: args,
      result: [{ type: 'other', data: { stdout, stderr, exit_code: 0 } }],
    };
  }
  const message = [
    `Command exited with code ${exitCode}.`,
    stdout ? `stdout:\n${stdout}` : '',
    stderr ? `stderr:\n${stderr}` : '',
  ]
    .filter(Boolean)
    .join('\n');
  return {
    tool_id: 'nightshift_sandbox_bash',
    arguments: args,
    result: [{ type: 'error', data: { message } }],
  };
};

const envListing = (connectorId: string, names: string[]): ToolCallEvidence =>
  bash('env | grep ^CONNECTOR_ | cut -d= -f1', { stdout: names.join('\n') }, connectorId);

describe('detectFailures', () => {
  it('traces a malformed URL to the variable the connector never provided', () => {
    const failures = detectFailures([
      envListing('es', ['CONNECTOR_CONFIG_URL', 'CONNECTOR_HEADER_AUTHORIZATION']),
      bash(
        'curl -sS -H "Authorization: $CONNECTOR_HEADER_AUTHORIZATION" "$CONNECTOR_CONFIG_APIURL/_cat/indices"',
        { exit_code: 3, stderr: 'curl: (3) URL rejected: No host part in the URL' },
        'es'
      ),
    ]);

    expect(failures).toEqual([
      {
        call: 2,
        cause: 'unresolved_reference',
        subject: 'CONNECTOR_CONFIG_APIURL',
        subjectKind: 'variable',
      },
    ]);
  });

  it('uses the variables of calls that worked when nothing listed the environment', () => {
    const failures = detectFailures([
      bash(
        'curl -sS "$CONNECTOR_CONFIG_URL/_cluster/health"',
        { stdout: '{"status":"green"}' },
        'es'
      ),
      bash(
        'curl -sS "$CONNECTOR_CONFIG_URL/$CONNECTOR_CONFIG_APIURL"',
        { exit_code: 6, stderr: "curl: (6) Could not resolve host: ''" },
        'es'
      ),
    ]);

    expect(failures.map(({ subject }) => subject)).toEqual(['CONNECTOR_CONFIG_APIURL']);
  });

  it('flags a variable a fallback hid, when the listing shows the connector lacks it', () => {
    const failures = detectFailures([
      envListing('gh', ['CONNECTOR_CONFIG_URL', 'CONNECTOR_HEADER_AUTHORIZATION']),
      bash(
        'curl -sS "${CONNECTOR_CONFIG_APIURL:-https://api.github.com}/repos/o/r/issues"',
        { stdout: '[]' },
        'gh'
      ),
    ]);

    expect(failures).toEqual([
      {
        call: 2,
        cause: 'unresolved_reference',
        subject: 'CONNECTOR_CONFIG_APIURL',
        subjectKind: 'variable',
        silent: true,
      },
    ]);
  });

  it('finds an authentication error under a key jq renamed, behind a zero exit code', () => {
    const failures = detectFailures([
      bash(
        `curl -sS "https://api.github.com/search/issues?q=x" | jq -c '{total:.total_count, msg:.message}'`,
        { stdout: '{"total":null,"msg":"Bad credentials"}\n' },
        'gh'
      ),
    ]);

    expect(failures).toEqual([{ call: 1, cause: 'auth' }]);
  });

  it('keeps the HTTP status of a curl failure next to the jq error it caused', () => {
    const failures = detectFailures([
      bash(
        `curl --fail-with-body -sS "https://api.github.com/search/issues?q=x" | jq '.items[]'`,
        {
          exit_code: 5,
          stderr:
            'curl: (22) The requested URL returned error: 401\njq: error (at <stdin>:1): Cannot iterate over null (null)',
        },
        'gh'
      ),
    ]);

    expect(failures).toEqual([
      { call: 1, cause: 'auth' },
      { call: 1, cause: 'query_error', subject: 'jq' },
    ]);
  });

  it('counts an error body and the curl exit that repeats it once', () => {
    const failures = detectFailures([
      bash(
        'curl --fail-with-body -sS "$CONNECTOR_CONFIG_URL/logs-*/_search"',
        {
          exit_code: 22,
          stdout:
            '{"error":{"type":"security_exception","reason":"missing authentication credentials"},"status":401}',
          stderr: 'curl: (22) The requested URL returned error: 401',
        },
        'es'
      ),
    ]);

    expect(failures).toEqual([{ call: 1, cause: 'auth' }]);
  });

  it('names the word an ES|QL parser stopped at', () => {
    const failures = detectFailures([
      bash(
        'q "FROM traces-* | STATS first=MIN(@timestamp)"',
        {
          exit_code: 22,
          stdout:
            '{"error":{"type":"parsing_exception","reason":"line 1:23: no viable alternative at input \'first=\'"},"status":400}',
        },
        'es'
      ),
    ]);

    expect(failures).toEqual([
      { call: 1, cause: 'query_error', subject: 'first', subjectKind: 'query_word' },
    ]);
  });

  it('finds missing commands and paths', () => {
    const failures = detectFailures([
      bash('rg checkout /workspace', {
        exit_code: 127,
        stderr: 'bash: line 1: rg: command not found',
      }),
      bash('cat /workspace/notes/runbook.md', {
        exit_code: 1,
        stderr: 'cat: /workspace/notes/runbook.md: No such file or directory',
      }),
      {
        tool_id: 'nightshift_sandbox_view_file',
        arguments: { path: '/workspace/missing.md' },
        result: [{ type: 'other', data: { text: 'File /workspace/missing.md does not exist.' } }],
      },
    ]);

    expect(failures).toEqual([
      { call: 1, cause: 'command_not_found', subject: 'rg', subjectKind: 'command' },
      {
        call: 2,
        cause: 'missing_path',
        subject: '/workspace/notes/runbook.md',
        subjectKind: 'path',
      },
      { call: 3, cause: 'missing_path', subject: '/workspace/missing.md', subjectKind: 'path' },
    ]);
  });

  it('does not take customer log messages in returned documents for errors', () => {
    const failures = detectFailures([
      bash(
        'curl -sS "$CONNECTOR_CONFIG_URL/logs-*/_search"',
        { stdout: '{"hits":{"hits":[{"_source":{"message":"401 Unauthorized for user bob"}}]}}' },
        'es'
      ),
    ]);

    expect(failures).toEqual([]);
  });

  it('ignores a pipe a reader closed early', () => {
    const failures = detectFailures([
      bash('curl -sS https://example.com | head -c 100', {
        stdout: '<html>',
        stderr: 'curl: (23) Failure writing output to destination',
      }),
    ]);

    expect(failures).toEqual([]);
  });

  it('reads a result the trace kept as JSON text', () => {
    const failures = detectFailures([
      {
        tool_id: 'nightshift_sandbox_bash',
        arguments: JSON.stringify({ command: 'sleep 400' }),
        result: JSON.stringify([{ type: 'error', data: { message: 'Command timed out.' } }]),
      },
    ]);

    expect(failures).toEqual([{ call: 1, cause: 'timeout' }]);
  });
});
