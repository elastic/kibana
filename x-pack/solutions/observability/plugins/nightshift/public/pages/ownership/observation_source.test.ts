/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { resolveObservationSource } from './observation_source';

const agent = 'nightshift-agent';

describe('resolveObservationSource', () => {
  it('prefers the evidence source the reporter named, over the link and the text', () => {
    expect(
      resolveObservationSource({
        source: agent,
        evidence_source: 'Rootly',
        evidence: 'GitHub elastic/repo https://github.com/elastic/repo',
      })
    ).toMatchObject({
      id: 'rootly',
      label: 'Rootly',
      origin: 'explicit',
      viaAgent: 'Nightshift agent',
    });
  });

  it('ignores an evidence source it does not know and goes on to the link', () => {
    expect(
      resolveObservationSource({
        source: agent,
        evidence_source: 'my-wiki',
        evidence: 'see https://acme.pagerduty.com/service-directory/P1',
      })
    ).toMatchObject({ id: 'pagerduty', label: 'PagerDuty', origin: 'url' });
  });

  it('keeps a remote Elasticsearch connector name instead of the shared elasticsearch brand', () => {
    expect(
      resolveObservationSource({
        source: 'my-otel-demo-cluster',
        evidence_source: 'elasticsearch',
      })
    ).toMatchObject({
      id: 'my-otel-demo-cluster',
      label: 'my-otel-demo-cluster',
      origin: 'explicit',
    });
    expect(
      resolveObservationSource({
        source: 'my-otel-demo-cluster',
        evidence_source: 'my-otel-demo-cluster',
      })
    ).toMatchObject({
      id: 'my-otel-demo-cluster',
      label: 'my-otel-demo-cluster',
      origin: 'explicit',
    });
  });

  it.each([
    ['https://github.com/elastic/repo/blob/main/services.yaml', 'github'],
    ['https://elastic.pagerduty.com/service-directory/PNWS05J', 'pagerduty'],
    ['https://rootly.com/account/teams', 'rootly'],
    ['https://elastic.slack.com/archives/C1', 'slack'],
  ])('reads the system from the host of %s', (url, id) => {
    expect(resolveObservationSource({ source: agent, evidence: `Read it at (${url})` }).id).toBe(
      id
    );
    expect(resolveObservationSource({ source: agent, url }).origin).toBe('url');
  });

  it('reads the system from the evidence text when there is no link', () => {
    expect(
      resolveObservationSource({
        source: agent,
        evidence: 'Telemetry: traces-generic.otel-default (my Elasticsearch connector), ES|QL',
      })
    ).toMatchObject({ id: 'elasticsearch', label: 'Elasticsearch', origin: 'text' });
    expect(
      resolveObservationSource({ source: agent, evidence: 'service.name lookup, last 7 days' }).id
    ).toBe('elasticsearch');
    expect(resolveObservationSource({ source: agent, evidence: 'Posted in Slack #sre' }).id).toBe(
      'slack'
    );
    expect(
      resolveObservationSource({ source: agent, evidence: 'the Rootly page says so' }).id
    ).toBe('rootly');
  });

  it('takes the system the text names first', () => {
    expect(
      resolveObservationSource({
        source: agent,
        evidence: 'GitHub CODEOWNERS lists the #payments Slack channel',
      }).id
    ).toBe('github');
  });

  it('falls back to the reporter only when nothing else says, and the agent is then the source', () => {
    expect(resolveObservationSource({ source: 'PagerDuty' })).toMatchObject({
      id: 'pagerduty',
      origin: 'reporter',
    });
    expect(resolveObservationSource({ source: 'pagerduty-import' }).id).toBe('pagerduty');
    expect(resolveObservationSource({ source: agent, evidence: 'it was mentioned' })).toEqual({
      id: 'nightshift-agent',
      label: 'Not recorded',
      viaAgent: 'Nightshift agent',
      origin: 'reporter',
    });
    expect(resolveObservationSource({ source: 'Acme sync' })).toMatchObject({
      id: 'acme sync',
      label: 'Acme sync',
    });
  });

  it('only tags "via Nightshift agent" when an agent reported it', () => {
    expect(
      resolveObservationSource({ source: 'Rootly', evidence_source: 'rootly' }).viaAgent
    ).toBeUndefined();
    expect(resolveObservationSource({ source: agent, evidence_source: 'github' }).viaAgent).toBe(
      'Nightshift agent'
    );
  });
});

describe('a reporter that is a run, not a place', () => {
  it('is never the source: it says the system was not recorded', () => {
    expect(resolveObservationSource({ source: 'investigation' })).toMatchObject({
      id: 'unknown',
      label: 'Not recorded',
    });
    expect(resolveObservationSource({ source: 'nightshift-agent' }).label).toBe('Not recorded');
  });

  it('uses the stored link before anything else', () => {
    expect(
      resolveObservationSource({
        source: 'nightshift-agent',
        url: 'https://github.com/elastic/ai-sre-astroshop-shipping/blob/main/OWNERS.yaml',
      })
    ).toMatchObject({ id: 'github', origin: 'url' });
  });
});
