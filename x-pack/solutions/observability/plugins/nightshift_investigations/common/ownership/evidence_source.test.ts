/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  inferEvidenceSourceFromText,
  inferEvidenceSourceFromUrl,
  normalizeEvidenceSource,
  ownerFileUrl,
} from '.';

describe('normalizeEvidenceSource', () => {
  it.each([
    ['GitHub', 'github'],
    ['  Pager-Duty ', 'pagerduty'],
    ['.pagerduty_mcp', 'pagerduty'],
    ['Rootly', 'rootly'],
    ['Elasticsearch', 'elasticsearch'],
    ['telemetry', 'elasticsearch'],
    ['SLACK', 'slack'],
  ])('maps %s to %s', (raw, id) => {
    expect(normalizeEvidenceSource(raw)).toBe(id);
  });

  it('returns nothing for an unknown id, a blank or nothing, so the page falls back', () => {
    expect(normalizeEvidenceSource('my-internal-wiki')).toBeUndefined();
    expect(normalizeEvidenceSource('  ')).toBeUndefined();
    expect(normalizeEvidenceSource(undefined)).toBeUndefined();
  });
});

describe('inferEvidenceSourceFromUrl', () => {
  it.each([
    ['https://github.com/elastic/x/blob/main/CODEOWNERS', 'github'],
    ['https://raw.githubusercontent.com/elastic/x/main/CODEOWNERS', 'github'],
    ['https://acme.pagerduty.com/service-directory/P1', 'pagerduty'],
    ['https://rootly.com/account/teams/x', 'rootly'],
    ['https://acme.slack.com/archives/C1/p1', 'slack'],
  ])('maps %s to %s', (url, id) => {
    expect(inferEvidenceSourceFromUrl(url)).toBe(id);
  });

  it('ignores other hosts, other schemes and junk', () => {
    expect(inferEvidenceSourceFromUrl('https://example.com/x')).toBeUndefined();
    expect(inferEvidenceSourceFromUrl('https://notgithub.com/x')).toBeUndefined();
    expect(inferEvidenceSourceFromUrl('javascript:github.com')).toBeUndefined();
    expect(inferEvidenceSourceFromUrl('not a url')).toBeUndefined();
    expect(inferEvidenceSourceFromUrl(undefined)).toBeUndefined();
  });
});

describe('inferEvidenceSourceFromText', () => {
  it('names the system mentioned first in the evidence', () => {
    expect(inferEvidenceSourceFromText('PagerDuty service checkout owns …')).toBe('pagerduty');
    expect(inferEvidenceSourceFromText('CODEOWNERS on GitHub lists Commerce')).toBe('github');
    expect(inferEvidenceSourceFromText('Rootly incident #12 linked checkout')).toBe('rootly');
  });

  it('returns nothing when no known system is named', () => {
    expect(inferEvidenceSourceFromText('the team said so')).toBeUndefined();
    expect(inferEvidenceSourceFromText(undefined)).toBeUndefined();
  });
});

describe('ownerFileUrl', () => {
  it('links the owner file the text names in its repository', () => {
    expect(ownerFileUrl('catalog-info.yaml in elastic/agentless-controller')).toBe(
      'https://github.com/elastic/agentless-controller/blob/HEAD/catalog-info.yaml'
    );
    expect(ownerFileUrl('CODEOWNERS of elastic/kibana')).toBe(
      'https://github.com/elastic/kibana/blob/HEAD/CODEOWNERS'
    );
  });

  it('gives nothing when no file or no repository is named', () => {
    expect(ownerFileUrl('PagerDuty service EIS')).toBeUndefined();
    expect(ownerFileUrl('catalog-info.yaml')).toBeUndefined();
    expect(ownerFileUrl(undefined)).toBeUndefined();
  });
});
