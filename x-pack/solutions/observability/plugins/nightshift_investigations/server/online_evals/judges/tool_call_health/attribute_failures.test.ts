/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ALLOWED_SCORE_TAGS } from '../../score_tags';
import { attributeFailures, FAILURE_TAGS, failureTags } from './attribute_failures';
import { findWarningsAbout, OUR_AGENT_TEXT, type AgentText } from './agent_text';

const ourText: AgentText[] = [
  {
    source: 'connectors.md',
    text: 'Then call the service:\n```bash\ncurl "$CONNECTOR_CONFIG_APIURL/..."\n```\nRun `python3 script.py`.',
  },
  {
    source: 'elastic.md',
    text: '- Common mistakes: `first` and `last` are reserved; without `LIMIT`, results stop at 1000 rows.',
  },
];

const sandboxCalls = (count: number) =>
  Array.from({ length: count }, () => ({
    tool_id: 'nightshift_sandbox_bash',
    arguments: { command: 'true', connector_id: 'es' },
    result: [],
  }));

describe('attributeFailures', () => {
  it('points at our text when it names the variable the sandbox lacked', () => {
    const [failure] = attributeFailures(
      [
        {
          call: 2,
          cause: 'unresolved_reference',
          subject: 'CONNECTOR_CONFIG_APIURL',
          subjectKind: 'variable',
        },
      ],
      sandboxCalls(2),
      ourText
    );

    expect(failure).toMatchObject({ source: 'our_text', foundIn: ['connectors.md'] });
  });

  it("doesn't blame our text for a connector variable when the call didn't pass the connector", () => {
    const missing = {
      cause: 'unresolved_reference' as const,
      subject: 'CONNECTOR_CONFIG_APIURL',
      subjectKind: 'variable' as const,
    };
    const withoutConnector = {
      tool_id: 'nightshift_sandbox_bash',
      arguments: { command: 'curl' },
      result: [],
    };
    const skill = {
      tool_id: 'load_skill',
      result: [{ type: 'other', data: { content: 'Run `curl "$CONNECTOR_CONFIG_APIURL/x"`.' } }],
    };

    const [fromOurs] = attributeFailures([{ call: 1, ...missing }], [withoutConnector], ourText);
    const [fromSkill] = attributeFailures(
      [{ call: 2, ...missing }],
      [skill, withoutConnector],
      ourText
    );

    expect(fromOurs.source).toBe('agent');
    expect(fromSkill.source).toBe('customer_text');
  });

  it('puts a timeout a remote service reported on the environment, and its own on the agent', () => {
    const failures = attributeFailures(
      [
        { call: 1, cause: 'timeout', remote: true },
        { call: 2, cause: 'timeout' },
      ],
      sandboxCalls(2),
      ourText
    );

    expect(failures.map(({ source }) => source)).toEqual(['environment', 'agent']);
  });

  it('puts a sandbox path tried with Agent Builder bash on the environment, not our text', () => {
    const failures = attributeFailures(
      [
        {
          call: 1,
          cause: 'missing_path',
          subject: '/workspace/connectors.md',
          subjectKind: 'path',
        },
        { call: 1, cause: 'missing_path', subject: '/workspace/wiki/a.md', subjectKind: 'path' },
        { call: 1, cause: 'missing_path', subject: '/workspace/./wiki/a.md', subjectKind: 'path' },
        { call: 1, cause: 'missing_path', subject: '/workspace/notes.md', subjectKind: 'path' },
        { call: 1, cause: 'missing_path', subject: '/workspace//notes.md', subjectKind: 'path' },
        { call: 1, cause: 'missing_path', subject: '/tmp/out.json', subjectKind: 'path' },
      ],
      [{ tool_id: 'bash', result: [] }],
      [
        {
          source: 'investigator.md',
          text: 'Files live under `/workspace/`. Read `/workspace/connectors.md`, then search `/workspace/wiki/`.',
        },
      ]
    );

    // The agent may have written `/workspace/notes.md` in Agent Builder's own workspace.
    expect(failures.map(({ source }) => source)).toEqual([
      'environment',
      'environment',
      'environment',
      'agent',
      'agent',
      'agent',
    ]);
  });

  it('knows the sandbox files our memory instructions name', () => {
    const [failure] = attributeFailures(
      [
        {
          call: 1,
          cause: 'missing_path',
          subject: '/workspace/memories/.index.json',
          subjectKind: 'path',
        },
      ],
      [{ tool_id: 'bash', result: [] }]
    );

    expect(failure.source).toBe('environment');
  });

  it('points at a skill for a path it names, whichever tool read it', () => {
    const failures = attributeFailures(
      [
        { call: 2, cause: 'missing_path', subject: '/skills/payments/ref.md', subjectKind: 'path' },
        { call: 2, cause: 'missing_path', subject: '/skills/payments/old.md', subjectKind: 'path' },
      ],
      [
        {
          tool_id: 'load_skill',
          result: [
            {
              type: 'other',
              data: { content: 'See `/skills/payments/ref.md` or `/skills/payments/old.md.bak`.' },
            },
          ],
        },
        { tool_id: 'read_file', result: [] },
      ],
      ourText
    );

    expect(failures.map(({ source }) => source)).toEqual(['customer_text', 'agent']);
  });

  it('only counts a missing command our text runs as a command', () => {
    const failures = attributeFailures(
      [
        { call: 1, cause: 'command_not_found', subject: 'python3', subjectKind: 'command' },
        { call: 2, cause: 'command_not_found', subject: 'script.py', subjectKind: 'command' },
      ],
      sandboxCalls(2),
      ourText
    );

    expect(failures.map(({ source }) => source)).toEqual(['our_text', 'agent']);
  });

  it('separates a word our text warns about from one it only uses', () => {
    const failures = attributeFailures(
      [
        { call: 1, cause: 'query_error', subject: 'first', subjectKind: 'query_word' },
        { call: 2, cause: 'query_error', subject: 'LIMIT', subjectKind: 'query_word' },
      ],
      [],
      ourText
    );

    expect(failures.map(({ source }) => source)).toEqual(['our_warning', 'agent']);
  });

  it('points at a skill the agent loaded when only the customer text names it', () => {
    const [failure] = attributeFailures(
      [
        {
          call: 2,
          cause: 'missing_path',
          subject: '/workspace/runbooks/payments.md',
          subjectKind: 'path',
        },
      ],
      [
        {
          tool_id: 'load_skill',
          result: [
            {
              type: 'other',
              data: {
                skill: { id: 'payments' },
                content: 'Start with `cat /workspace/runbooks/payments.md`.',
              },
            },
          ],
        },
        ...sandboxCalls(1),
      ],
      ourText
    );

    expect(failure).toMatchObject({ source: 'customer_text', foundIn: ['skill payments'] });
  });

  it('does not point at a skill the agent loaded after the failed call', () => {
    const [failure] = attributeFailures(
      [
        {
          call: 1,
          cause: 'missing_path',
          subject: '/workspace/runbooks/payments.md',
          subjectKind: 'path',
        },
      ],
      [
        { tool_id: 'nightshift_sandbox_bash', result: [] },
        {
          tool_id: 'load_skill',
          result: [
            {
              type: 'other',
              data: { content: 'Start with `cat /workspace/runbooks/payments.md`.' },
            },
          ],
        },
      ],
      ourText
    );

    expect(failure.source).toBe('agent');
  });

  it('puts remote failures on the environment, whatever the command', () => {
    const [failure] = attributeFailures([{ call: 1, cause: 'auth' }], [], ourText);

    expect(failure.source).toBe('environment');
  });

  it('tags each cause with its source once, from the allowed vocabulary', () => {
    const failures = attributeFailures(
      [
        { call: 1, cause: 'auth' },
        { call: 2, cause: 'auth' },
        { call: 3, cause: 'query_error', subject: 'first', subjectKind: 'query_word' },
        { call: 4, cause: 'query_error', subject: 'LIMIT', subjectKind: 'query_word' },
      ],
      [],
      ourText
    );

    expect(failureTags(failures)).toEqual([
      'failure:auth:environment',
      'failure:query_error:our_warning',
      'failure:query_error:agent',
    ]);
    expect(FAILURE_TAGS.every((tag) => ALLOWED_SCORE_TAGS.has(tag))).toBe(true);
  });
});

describe('OUR_AGENT_TEXT', () => {
  it('includes the connector manifest, the bash tool description and the connector guides', () => {
    const sources = OUR_AGENT_TEXT.map(({ source }) => source);

    expect(sources).toEqual(
      expect.arrayContaining([
        '/workspace/connectors.md',
        'nightshift_sandbox_bash description',
        '/workspace/.connector-docs/elastic.md',
      ])
    );
    expect(findWarningsAbout(OUR_AGENT_TEXT, 'first')).toContain(
      '/workspace/.connector-docs/elastic.md'
    );
  });
});
