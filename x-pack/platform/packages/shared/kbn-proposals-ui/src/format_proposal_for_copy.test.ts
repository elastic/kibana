/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import moment from 'moment';
import type { IBasePath } from '@kbn/core-http-browser';
import { formatProposalForCopy, formatProposalForCopyAsHtml } from './format_proposal_for_copy';
import { DATE_TIME_FORMAT } from './proposal_helpers';
import type { ApprovalProposal } from './types';

const ORIGIN = 'https://kibana.example';

const basePath = {
  serverBasePath: '/kbn',
  prepend: (path: string) => `/kbn${path}`,
} as unknown as IBasePath;

const pendingProposal: ApprovalProposal = {
  title: 'Block IP 10.0.0.4',
  impact: 'critical',
  category: 'respond',
  comment: 'Isolate the compromised host.\n\n- It talks to a known C2 server',
  status: 'pending',
};

describe('formatProposalForCopy', () => {
  it('starts with the title, then the status and details, then the description', () => {
    expect(formatProposalForCopy(pendingProposal)).toBe(
      [
        'Block IP 10.0.0.4',
        'Status: Needs review\nDetails: Respond • Critical impact',
        'Description:\nIsolate the compromised host.\n\n- It talks to a known C2 server',
      ].join('\n\n')
    );
  });

  it('omits sections the proposal has nothing for', () => {
    expect(
      formatProposalForCopy({
        title: 'Check the pool size',
        comment: '',
        impact: 'low',
        status: 'superseded',
      })
    ).toBe('Check the pool size\n\nDetails: Low impact');
  });

  it('makes in-app links in the description absolute, leaving external links alone', () => {
    const text = formatProposalForCopy(
      {
        ...pendingProposal,
        comment: 'See [the alert](/app/security/alerts?id=1) and [docs](https://elastic.co/x).',
      },
      { basePath, origin: ORIGIN }
    );
    expect(text).toContain(
      'See [the alert](https://kibana.example/kbn/app/security/alerts?id=1) and [docs](https://elastic.co/x).'
    );
  });

  it('names the workflow with a link, the execution, and the input in a JSON code block', () => {
    const text = formatProposalForCopy(
      {
        ...pendingProposal,
        actionWorkflowId: 'wf-1',
        actionExecutionId: 'exec-1',
        actionInput: { ip: '10.0.0.4' },
        action: {
          name: 'Block an IP',
          impact: 'critical',
          reversible: true,
          category: 'respond',
          approvalPolicy: 'always-gate',
        },
      },
      { basePath, origin: ORIGIN }
    );
    expect(text).toContain(
      [
        'Workflow: Block an IP (https://kibana.example/kbn/app/workflows/wf-1)',
        'Execution: https://kibana.example/kbn/app/workflows/wf-1?tab=executions&executionId=exec-1',
      ].join('\n')
    );
    expect(text).toContain('Input parameters:\n```json\n{\n  "ip": "10.0.0.4"\n}\n```');
  });

  it('says who decided, when, and why', () => {
    const decidedAt = '2026-10-20T14:36:00.000Z';
    const text = formatProposalForCopy({
      ...pendingProposal,
      status: 'no_action',
      decision: 'dismissed',
      decidedBy: { username: 'jdoe', fullName: 'Jane Doe', email: null },
      decidedAt,
      dismissReason: 'other',
      rationale: 'Already blocked upstream',
    });
    expect(text).toContain('Status: Declined');
    expect(text).toContain(
      `Decision: Jane Doe on ${moment(decidedAt).format(
        DATE_TIME_FORMAT
      )} — Other — Already blocked upstream`
    );
    expect(text).not.toContain('Needs review');
  });

  it('gives an expired proposal its reason but no decider', () => {
    const text = formatProposalForCopy({
      ...pendingProposal,
      status: 'expired',
      rationale: 'Nobody answered in time',
    });
    expect(text).toContain('Status: Expired');
    expect(text).toContain('Decision: Nobody answered in time');
  });

  it('gives an aborted proposal the error that stopped its gate, as its callout does', () => {
    const text = formatProposalForCopy({
      ...pendingProposal,
      status: 'aborted',
      executionError: 'The gate workflow was cancelled',
      rationale: 'Superseded by a newer run',
    });
    expect(text).toContain('Status: Aborted');
    expect(text).toContain('Decision: The gate workflow was cancelled');
  });

  it('falls back to the rationale for an aborted proposal without an error', () => {
    const text = formatProposalForCopy({
      ...pendingProposal,
      status: 'aborted',
      rationale: 'Superseded by a newer run',
    });
    expect(text).toContain('Decision: Superseded by a newer run');
  });

  describe('as HTML', () => {
    it('bolds the title and renders fenced blocks as code blocks, for Slack and documents', () => {
      const html = formatProposalForCopyAsHtml({
        ...pendingProposal,
        title: 'Roll back api-gateway to v2.8.0',
        comment:
          'Restores the session cache.\n\n```\nkubectl rollout undo deployment/api-gateway -n edge\n```',
      });
      expect(html).toBe(
        [
          '<p><strong>Roll back api-gateway to v2.8.0</strong></p>',
          '<p>Status: Needs review<br>Details: Respond • Critical impact</p>',
          '<p>Description:<br>Restores the session cache.</p>',
          '<pre><code>kubectl rollout undo deployment/api-gateway -n edge\n</code></pre>\n',
        ].join('<p><br></p>')
      );
    });

    it('keeps the lines of a code block and list items as they are', () => {
      const html = formatProposalForCopyAsHtml({
        ...pendingProposal,
        comment: 'Steps:\n\n- one\n- two\n\n```\na\nb\n```',
      });
      expect(html).toContain(
        '<ul>\n<li>one</li>\n<li>two</li>\n</ul><p><br></p><pre><code>a\nb\n</code></pre>'
      );
    });

    it('keeps in-app links absolute and escapes raw HTML from the title and description', () => {
      const html = formatProposalForCopyAsHtml(
        {
          ...pendingProposal,
          title: 'Block <b>everything</b>',
          comment: '<img src=x onerror=alert(1)> See [the alert](/app/security/alerts)',
        },
        { basePath, origin: ORIGIN }
      );
      expect(html).toContain('<strong>Block &lt;b&gt;everything&lt;/b&gt;</strong>');
      expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
      expect(html).toContain(
        '<a href="https://kibana.example/kbn/app/security/alerts">the alert</a>'
      );
    });

    it('links the workflow and execution URLs, but not bare domain names', () => {
      const html = formatProposalForCopyAsHtml(
        {
          ...pendingProposal,
          comment: 'Blocked at example.com.',
          actionWorkflowId: 'wf-1',
          actionExecutionId: 'exec-1',
        },
        { basePath, origin: ORIGIN }
      );
      expect(html).toContain(
        'Workflow: wf-1 (<a href="https://kibana.example/kbn/app/workflows/wf-1">https://kibana.example/kbn/app/workflows/wf-1</a>)'
      );
      expect(html).toContain(
        'Execution: <a href="https://kibana.example/kbn/app/workflows/wf-1?tab=executions&amp;executionId=exec-1">'
      );
      expect(html).toContain('Blocked at example.com.');
    });
  });
});
