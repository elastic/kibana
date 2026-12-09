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

  it('does not flag the fallback of a variable the connector has, which bash never expands', () => {
    const failures = detectFailures([
      envListing('es', ['CONNECTOR_CONFIG_URL', 'CONNECTOR_HEADER_AUTHORIZATION']),
      bash(
        'curl -sS "${CONNECTOR_CONFIG_URL:-$CONNECTOR_CONFIG_SERVERURL}/_cluster/health"',
        { stdout: '{"status":"green"}' },
        'es'
      ),
    ]);

    expect(failures).toEqual([]);
  });

  it('infers nothing about a variable a filtered listing would not show', () => {
    const failures = detectFailures([
      bash(
        'env | grep CONNECTOR_CONFIG_AUTH',
        { stdout: 'CONNECTOR_CONFIG_AUTH_TYPE=basic' },
        'es'
      ),
      bash('curl -sS "$CONNECTOR_CONFIG_URL/_cluster/health"', { stdout: '{}' }, 'es'),
      bash('curl -sS "${CONNECTOR_CONFIG_URL:-http://localhost:9200}/"', { stdout: '{}' }, 'es'),
    ]);

    expect(failures).toEqual([]);
  });

  it.each([
    ["grep -E '^CONNECTOR_.*URL'", 'a pattern that is not a literal'],
    ["grep -F '^CONNECTOR_'", 'a fixed string starting with a caret'],
  ])('reads nothing from a listing filtered with %s (%s)', (filter) => {
    const failures = detectFailures([
      bash(`env | ${filter} | cut -d= -f1`, { stdout: 'CONNECTOR_CONFIG_URL' }, 'es'),
      bash('curl -sS "${CONNECTOR_CONFIG_APIURL:-http://localhost:9200}/"', { stdout: '{}' }, 'es'),
    ]);

    expect(failures).toEqual([]);
  });

  it('does not blame a header variable for a malformed literal URL', () => {
    const failures = detectFailures([
      bash(
        'curl -sS -H "Authorization: $CONNECTOR_HEADER_AUTHORIZATION" "htps//example.com/x"',
        { exit_code: 3, stderr: 'curl: (3) URL rejected: No host part in the URL' },
        'es'
      ),
    ]);

    expect(failures).toEqual([{ call: 1, cause: 'unresolved_reference' }]);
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

  it('keeps an HTTP status the error body of another request in the command does not repeat', () => {
    const failures = detectFailures([
      bash(
        'curl --fail -sS "$CONNECTOR_CONFIG_URL/_security/_authenticate"; curl -sS "$CONNECTOR_CONFIG_URL/_query"',
        {
          exit_code: 22,
          stdout: '{"error":{"type":"parsing_exception","reason":"bad"},"status":400}',
          stderr: 'curl: (22) The requested URL returned error: 401',
        },
        'es'
      ),
    ]);

    expect(failures).toEqual([
      { call: 1, cause: 'auth' },
      { call: 1, cause: 'query_error' },
    ]);
  });

  it('tells a rate limit from a refusal', () => {
    const failures = detectFailures([
      bash(
        'curl --fail-with-body -sS "$CONNECTOR_CONFIG_APIURL/repos/o/r"',
        {
          exit_code: 22,
          stdout: '{"message":"API rate limit exceeded for installation ID 1.","status":"403"}',
          stderr: 'curl: (22) The requested URL returned error: 403',
        },
        'gh'
      ),
      {
        tool_id: 'platform.core.search',
        arguments: {},
        result: [{ type: 'error', data: { message: 'Too many requests, retry later' } }],
      },
    ]);

    expect(failures).toEqual([
      { call: 1, cause: 'rate_limited' },
      { call: 2, cause: 'rate_limited' },
    ]);
  });

  it('does not take authentication wording in the data of a call that worked for an error', () => {
    const failures = detectFailures([
      bash(
        `curl -sS "$CONNECTOR_CONFIG_APIURL/repos/o/r/commits" | jq -c '.[] | {message: .commit.message}'`,
        { stdout: '{"message":"Add authentication to checkout"}\n{"message":"Bump deps"}\n' },
        'gh'
      ),
      bash(
        'curl -sS "$CONNECTOR_CONFIG_APIURL/search/issues?q=x"',
        { stdout: '{"total_count":1,"items":[{"title":"Unauthorized after deploy"}]}' },
        'gh'
      ),
      bash(
        `q 'FROM logs-* | KEEP message'`,
        { stdout: 'message\n----\nMCP error: {"error":"unauthorized","error_description":"x"}\n' },
        'es'
      ),
    ]);

    expect(failures).toEqual([]);
  });

  it('finds an authentication error in each response a loop printed', () => {
    const failures = detectFailures([
      bash(
        `for u in issues/1 issues/2; do curl -sS "https://api.github.com/repos/o/r/$u" | jq '{message, title}'; echo ----; done`,
        {
          stdout:
            '{\n  "message": "Bad credentials",\n  "title": null\n}\n----\n{\n  "message": "Bad credentials",\n  "title": null\n}\n----\n',
        },
        'gh'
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
        arguments: { file_path: '/workspace/missing.md' },
        result: [{ type: 'error', data: { message: 'File not found: /workspace/missing.md' } }],
      },
      {
        tool_id: 'nightshift_sandbox_view_file',
        arguments: { file_path: '/workspace/wiki' },
        result: [{ type: 'error', data: { message: 'File not found: /workspace/wiki' } }],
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
      { call: 4, cause: 'missing_path' },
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

  it('keeps a timeout next to an error the command printed before it', () => {
    const failures = detectFailures([
      {
        tool_id: 'nightshift_sandbox_bash',
        arguments: { command: 'slow_query | jq .' },
        result: [
          {
            type: 'error',
            data: { message: 'Command timed out.\nstderr:\njq: error (at <stdin>:0): bad' },
          },
        ],
      },
    ]);

    expect(failures).toEqual([
      { call: 1, cause: 'timeout' },
      { call: 1, cause: 'query_error', subject: 'jq' },
    ]);
  });

  it('only traces a curl URL error to a variable when the URL has no host', () => {
    const failures = detectFailures([
      bash(
        'curl -sS "$CONNECTOR_CONFIG_URL/search/issues?q=is:open label:bug"',
        { exit_code: 3, stderr: 'curl: (3) URL rejected: Malformed input to a URL function' },
        'gh'
      ),
      bash(
        'curl -sS "$CONNECTOR_CONFIG_URL/x/[1-"',
        { exit_code: 3, stderr: 'curl: (3) bad range in URL position 13:' },
        'gh'
      ),
    ]);

    expect(failures).toEqual([
      { call: 1, cause: 'other_error' },
      { call: 2, cause: 'other_error' },
    ]);
  });

  it('reads `$A-$B` as two variables, not a fallback', () => {
    const failures = detectFailures([
      envListing('es', ['CONNECTOR_CONFIG_URL']),
      bash(
        'curl -sS "https://$CONNECTOR_CONFIG_REGION-$CONNECTOR_CONFIG_DOMAIN/_cluster/health"',
        { stdout: '{}' },
        'es'
      ),
    ]);

    expect(failures.map(({ subject }) => subject)).toEqual([
      'CONNECTOR_CONFIG_REGION',
      'CONNECTOR_CONFIG_DOMAIN',
    ]);
  });

  it('does not count a variable a test passed on as one the connector provides', () => {
    const failures = detectFailures([
      bash('test -z "$CONNECTOR_CONFIG_APIURL" && echo unset', { stdout: 'unset' }, 'gh'),
      bash(
        'curl -sS "$CONNECTOR_CONFIG_APIURL/repos/o/r"',
        { exit_code: 3, stderr: 'curl: (3) URL rejected: No host part in the URL' },
        'gh'
      ),
    ]);

    expect(failures.map(({ subject }) => subject)).toEqual(['CONNECTOR_CONFIG_APIURL']);
  });

  it("counts the variables the call's env argument set", () => {
    const failures = detectFailures([
      envListing('gh', ['CONNECTOR_CONFIG_URL', 'CONNECTOR_HEADER_AUTHORIZATION']),
      {
        tool_id: 'nightshift_sandbox_bash',
        arguments: {
          command: 'curl -sS "$CONNECTOR_CONFIG_APIURL/repos/o/r"',
          env: { CONNECTOR_CONFIG_APIURL: 'https://api.github.com' },
          connector_id: 'gh',
        },
        result: [{ type: 'other', data: { stdout: '{}', stderr: '', exit_code: 0 } }],
      },
    ]);

    expect(failures).toEqual([]);
  });

  it("reads the output Agent Builder's bash puts beside its error", () => {
    const failures = detectFailures([
      {
        tool_id: 'bash',
        arguments: { command: 'cat /workspace/connectors.md' },
        result: [
          {
            type: 'error',
            data: {
              message: 'Command exited with code 1',
              metadata: {
                stdout: '',
                stderr: 'cat: /workspace/connectors.md: No such file or directory',
                exit_code: 1,
              },
            },
          },
        ],
      },
    ]);

    expect(failures).toEqual([
      { call: 1, cause: 'missing_path', subject: '/workspace/connectors.md', subjectKind: 'path' },
    ]);
  });

  it('does not take a status in the data of a call that worked for an error', () => {
    const failures = detectFailures([
      {
        tool_id: 'nightshift_sandbox_view_file',
        arguments: { file_path: '/workspace/wiki/troubleshooting.md' },
        result: [{ type: 'other', data: { text: '1 | If the page is not found, check routing.' } }],
      },
      bash(
        `q 'FROM logs-* | STATS count=COUNT() BY status' | jq -c '.values[] | {status: .[1], count: .[0]}'`,
        { stdout: '{"status":404,"count":12}\n' },
        'es'
      ),
      bash(
        `curl -sS -w '\\n%{http_code}\\n' "$CONNECTOR_CONFIG_URL/_cat/indices?h=index,health"`,
        { stdout: 'logs-checkout 503\nlogs-cart 200\n200\n' },
        'es'
      ),
      bash(
        `curl -sS -w '\\n%{http_code} %{time_total}\\n' "$CONNECTOR_CONFIG_URL/_cat/indices?h=docs.count,index"`,
        { stdout: '503 logs-checkout\n\n200 0.120\n' },
        'es'
      ),
    ]);

    expect(failures).toEqual([]);
  });

  it('reads the status curl -w printed', () => {
    const failures = detectFailures([
      bash(
        `curl -sS -w '\\nHTTP %{http_code}\\n' "$CONNECTOR_CONFIG_URL/_cat/indices"`,
        { stdout: 'logs-checkout 200\nHTTP 503\n' },
        'es'
      ),
      bash(
        `curl -sS -o /dev/null -w '%{http_code}' "$CONNECTOR_CONFIG_URL/missing"`,
        { stdout: '404' },
        'es'
      ),
      bash(`curl -sSw '%{http_code}' -o /dev/null "$CONNECTOR_CONFIG_URL/missing"`, {
        stdout: '404',
      }),
      bash(`curl -sS -o /dev/null -w 'HTTP %{http_code} ' "$CONNECTOR_CONFIG_URL/x"`, {
        stdout: 'HTTP 503 ',
      }),
    ]);

    expect(failures).toEqual([
      { call: 1, cause: 'server_error' },
      { call: 2, cause: 'remote_not_found' },
      { call: 3, cause: 'remote_not_found' },
      { call: 4, cause: 'server_error' },
    ]);
  });

  it('marks a timeout a remote service reported', () => {
    const failures = detectFailures([
      bash(
        'curl --fail -sS "$CONNECTOR_CONFIG_URL/_search"',
        { exit_code: 22, stderr: 'curl: (22) The requested URL returned error: 504' },
        'es'
      ),
    ]);

    expect(failures).toEqual([{ call: 1, cause: 'timeout', remote: true }]);
  });

  it('tags an Elasticsearch queue rejection as a rate limit only', () => {
    const failures = detectFailures([
      bash(
        'curl --fail-with-body -sS "$CONNECTOR_CONFIG_URL/_search"',
        {
          exit_code: 22,
          stdout:
            '{"error":{"type":"es_rejected_execution_exception","reason":"rejected execution"},"status":429}',
          stderr: 'curl: (22) The requested URL returned error: 429',
        },
        'es'
      ),
    ]);

    expect(failures).toEqual([{ call: 1, cause: 'rate_limited' }]);
  });

  it('finds a rate limit in an error body without a status', () => {
    const failures = detectFailures([
      bash(
        `curl -sS "https://api.github.com/search/issues?q=x" | jq '.items[]'`,
        {
          exit_code: 5,
          stdout: '{"message":"API rate limit exceeded for 1.2.3.4.","documentation_url":"x"}',
          stderr: 'jq: error (at <stdin>:1): Cannot iterate over null (null)',
        },
        'gh'
      ),
      bash(
        `curl -sS "https://api.github.com/search/issues?q=y" | jq '.items[]'`,
        {
          exit_code: 5,
          stdout:
            '{"message":"You have exceeded a secondary rate limit. Please wait a few minutes before you try again."}',
          stderr: 'jq: error (at <stdin>:1): Cannot iterate over null (null)',
        },
        'gh'
      ),
    ]);

    expect(failures).toEqual([
      { call: 1, cause: 'query_error', subject: 'jq' },
      { call: 1, cause: 'rate_limited' },
      { call: 2, cause: 'query_error', subject: 'jq' },
      { call: 2, cause: 'rate_limited' },
    ]);
  });

  it('reads the variables inside a braced expansion', () => {
    const failures = detectFailures([
      envListing('gh', ['CONNECTOR_CONFIG_URL']),
      bash('curl -sS "${CONNECTOR_ID:+$CONNECTOR_CONFIG_APIURL}/x"', { stdout: '{}' }, 'gh'),
    ]);

    expect(failures.map(({ subject }) => subject)).toEqual(['CONNECTOR_CONFIG_APIURL']);
  });

  it('reads every status a curl -w ending a line printed, and the code beside other values', () => {
    const failures = detectFailures([
      bash(
        `for p in a b; do curl -sS -w '%{http_code}\\n' "$CONNECTOR_CONFIG_URL/$p"; done`,
        { stdout: '{"message":"Not Found"}404\n{"ok":true}200\nlogs-checkout 503\n' },
        'gh'
      ),
      bash(
        `curl -sS -w '\\n%{http_code} %{time_total}\\n' "$CONNECTOR_CONFIG_URL/x"`,
        { stdout: 'body\n503 0.120\n' },
        'es'
      ),
    ]);

    expect(failures).toEqual([
      { call: 1, cause: 'remote_not_found' },
      { call: 2, cause: 'server_error' },
    ]);
  });

  it('keeps a remote timeout next to the command timing out', () => {
    const failures = detectFailures([
      {
        tool_id: 'nightshift_sandbox_bash',
        arguments: { command: 'curl --fail -sS "$CONNECTOR_CONFIG_URL/_search"; sleep 400' },
        result: [
          {
            type: 'error',
            data: {
              message:
                'Command timed out.\nstderr:\ncurl: (22) The requested URL returned error: 504',
            },
          },
        ],
      },
    ]);

    expect(failures).toEqual([
      { call: 1, cause: 'timeout' },
      { call: 1, cause: 'timeout', remote: true },
    ]);
  });

  it('does not take a message that mentions rate limits for a rate limit', () => {
    const failures = detectFailures([
      bash(
        `curl -sS "https://api.github.com/repos/o/r/issues/1" | jq '.items[]'`,
        {
          exit_code: 5,
          stdout: '{"message":"Document how to configure the rate limit"}',
          stderr: 'jq: error (at <stdin>:1): Cannot iterate over null (null)',
        },
        'gh'
      ),
      bash(
        `curl -sS "https://api.github.com/repos/o/r/issues/2" | jq '.items[]'`,
        {
          exit_code: 5,
          stdout: '{"title":"x","message":"Document the secondary rate limit"}',
          stderr: 'jq: error (at <stdin>:1): Cannot iterate over null (null)',
        },
        'gh'
      ),
    ]);

    expect(failures).toEqual([
      { call: 1, cause: 'query_error', subject: 'jq' },
      { call: 2, cause: 'query_error', subject: 'jq' },
    ]);
  });

  it('does not take a SIGKILL for a timeout', () => {
    const failures = detectFailures([bash('python big.py', { exit_code: 137 })]);

    expect(failures).toEqual([{ call: 1, cause: 'other_error' }]);
  });
});
