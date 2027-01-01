/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { toProjectItem } from './project_items';
import type { ProjectItem } from './project_items';

/** Maps an entry that must parse, so a test fails clearly when it does not. */
const itemOf = (raw: object): ProjectItem => {
  const item = toProjectItem(raw);
  if (!item) {
    throw new Error('Expected the entry to map to an item');
  }
  return item;
};

const user = (login: string) => ({
  login,
  id: 1,
  node_id: 'U_1',
  avatar_url: 'https://avatars.githubusercontent.com/u/1',
  url: `https://api.github.com/users/${login}`,
  html_url: `https://github.com/${login}`,
  type: 'User',
});

const statusField = {
  id: 121696951,
  name: 'Status',
  data_type: 'single_select',
  value: { id: '47fc9ee4', name: { raw: 'In progress', html: 'In progress' }, color: 'YELLOW' },
};

const itemBase = {
  id: 134393458,
  node_id: 'PVTI_1',
  project_url: 'https://api.github.com/orgs/elastic/projectsV2/1628',
  item_url: 'https://api.github.com/orgs/elastic/projectsV2/1628/items/134393458',
  creator: user('dkirchan'),
  created_at: '2026-01-02T10:00:00Z',
  updated_at: '2026-02-03T11:00:00Z',
  archived_at: null,
  fields: [statusField],
};

describe('toProjectItem', () => {
  it('summarizes an issue and keeps the field values as GitHub returns them', () => {
    const item = itemOf({
      ...itemBase,
      content_type: 'Issue',
      content: {
        id: 99,
        node_id: 'I_1',
        number: 185,
        title: '[Epic] Tenex Phase 1',
        state: 'open',
        state_reason: null,
        body: 'A very long body that is not returned',
        html_url: 'https://github.com/elastic/kibana/issues/185',
        url: 'https://api.github.com/repos/elastic/kibana/issues/185',
        repository_url: 'https://api.github.com/repos/elastic/kibana',
        repository: { id: 7, full_name: 'elastic/kibana', owner: user('elastic') },
        user: user('octocat'),
        assignees: [user('dev-one'), user('dev-two')],
        labels: [{ id: 1, name: 'Team:QA', color: 'fff' }, 'bug'],
        milestone: { id: 3, title: '9.7', creator: user('octocat') },
        reactions: { total_count: 3 },
        created_at: '2025-12-01T09:00:00Z',
        updated_at: '2026-02-03T11:00:00Z',
        closed_at: null,
      },
    });

    expect(item).toEqual({
      id: 134393458,
      content_type: 'Issue',
      creator: 'dkirchan',
      created_at: '2026-01-02T10:00:00Z',
      updated_at: '2026-02-03T11:00:00Z',
      archived_at: null,
      content: {
        number: 185,
        title: '[Epic] Tenex Phase 1',
        state: 'open',
        state_reason: null,
        html_url: 'https://github.com/elastic/kibana/issues/185',
        repository: 'elastic/kibana',
        user: 'octocat',
        assignees: ['dev-one', 'dev-two'],
        labels: ['Team:QA', 'bug'],
        milestone: '9.7',
        created_at: '2025-12-01T09:00:00Z',
        updated_at: '2026-02-03T11:00:00Z',
        closed_at: null,
      },
      fields: [statusField],
    });
  });

  it('takes the repository of an issue from repository_url when repository is missing', () => {
    const { content } = itemOf({
      ...itemBase,
      content_type: 'Issue',
      content: { number: 1, repository_url: 'https://api.github.com/repos/elastic/sep_horde' },
    });

    expect(content?.repository).toBe('elastic/sep_horde');
  });

  it('summarizes a pull request, with its repository from base.repo', () => {
    const { content } = itemOf({
      ...itemBase,
      content_type: 'PullRequest',
      content: {
        number: 56,
        title: 'Disable autoprovisioning insecure kubelet read-only port',
        state: 'closed',
        draft: true,
        html_url: 'https://github.com/elastic/sep_horde/pull/56',
        user: user('cavokz'),
        base: { ref: 'main', sha: 'abc', repo: { full_name: 'elastic/sep_horde' } },
        head: { ref: 'feature', sha: 'def', repo: { full_name: 'cavokz/sep_horde' } },
        _links: { self: { href: 'https://api.github.com/repos/elastic/sep_horde/pulls/56' } },
        requested_reviewers: [user('reviewer')],
        merged_at: '2026-01-05T00:00:00Z',
        closed_at: '2026-01-05T00:00:00Z',
      },
    });

    expect(content).toEqual({
      number: 56,
      title: 'Disable autoprovisioning insecure kubelet read-only port',
      state: 'closed',
      draft: true,
      html_url: 'https://github.com/elastic/sep_horde/pull/56',
      repository: 'elastic/sep_horde',
      user: 'cavokz',
      closed_at: '2026-01-05T00:00:00Z',
      merged_at: '2026-01-05T00:00:00Z',
    });
  });

  it('summarizes a draft issue', () => {
    const { content_type: contentType, content } = itemOf({
      ...itemBase,
      content_type: 'DraftIssue',
      content: {
        id: 5,
        node_id: 'DI_1',
        title: 'Investigate flaky test',
        body: 'Notes',
        user: user('dkirchan'),
        created_at: '2026-01-02T10:00:00Z',
        updated_at: '2026-01-02T10:00:00Z',
      },
    });

    expect(contentType).toBe('DraftIssue');
    expect(content).toEqual({
      title: 'Investigate flaky test',
      user: 'dkirchan',
      created_at: '2026-01-02T10:00:00Z',
      updated_at: '2026-01-02T10:00:00Z',
    });
  });

  it('drops the fields with an unexpected type and keeps the item', () => {
    const item = itemOf({
      id: 7,
      content_type: 'Issue',
      creator: 'not-an-object',
      fields: 'not-an-array',
      content: { number: 'seven', title: 'Kept', labels: [42], assignees: [{ id: 1 }] },
    });

    expect(item).toEqual({
      id: 7,
      content_type: 'Issue',
      content: { title: 'Kept', assignees: [] },
    });
  });

  it('returns an item without content when GitHub sends none', () => {
    expect(itemOf({ id: 8, content_type: 'Issue', content: null })).toEqual({
      id: 8,
      content_type: 'Issue',
    });
  });

  it.each([
    ['an array', []],
    ['a string', 'item'],
    ['a number', 42],
  ])('returns undefined for %s, so the entry is dropped', (_name, raw) => {
    expect(toProjectItem(raw as object)).toBeUndefined();
  });

  it('leaves the repository out when repository_url is not a repository URL', () => {
    const { content } = itemOf({
      content: { number: 1, repository_url: 'https://api.github.com/orgs/elastic' },
    });

    expect(content).toEqual({ number: 1 });
  });

  it('prefers repository over repository_url and base.repo', () => {
    const { content } = itemOf({
      content: {
        repository: { full_name: 'elastic/kibana' },
        repository_url: 'https://api.github.com/repos/elastic/other',
        base: { repo: { full_name: 'elastic/third' } },
      },
    });

    expect(content?.repository).toBe('elastic/kibana');
  });

  it('skips labels and assignees without a name', () => {
    const { content } = itemOf({
      content: {
        labels: [{ name: 'bug' }, { name: null }, { color: 'fff' }, ''],
        assignees: [{ login: 'dev' }, { login: null }],
      },
    });

    expect(content).toEqual({ labels: ['bug'], assignees: ['dev'] });
  });
});
