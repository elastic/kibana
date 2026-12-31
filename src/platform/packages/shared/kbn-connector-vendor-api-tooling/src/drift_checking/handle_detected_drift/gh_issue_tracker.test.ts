/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { RunGhApi } from './gh_issue_tracker';
import { createGhIssueTracker } from './gh_issue_tracker';

describe('createGhIssueTracker', () => {
  it('lists the labelled issues of every page, one per line', async () => {
    const ghApi: RunGhApi = jest.fn(
      async () =>
        '{"number":1,"state":"open","title":"t1","body":"a","html_url":"u1","labels":[{"name":"connector-validation"},{"name":"Team:A"}]}\n{"number":2,"state":"closed","title":"t2","body":null,"html_url":"u2","labels":[]}\n'
    );
    const issues = await createGhIssueTracker('elastic/kibana', ghApi).list();

    expect(issues).toEqual([
      {
        number: 1,
        state: 'open',
        title: 't1',
        body: 'a',
        url: 'u1',
        labels: ['connector-validation', 'Team:A'],
      },
      { number: 2, state: 'closed', title: 't2', body: '', url: 'u2', labels: [] },
    ]);
    expect(ghApi).toHaveBeenCalledWith([
      '--paginate',
      'repos/elastic/kibana/issues?labels=connector-validation&state=all&per_page=100',
      '--jq',
      '.[] | select(.pull_request == null) | {number, state, title, body, html_url, labels}',
    ]);
  });

  it.each(['elastic', 'elastic/kibana/issues', '../user', 'elastic/..', 'elastic/kibana?x=1'])(
    'refuses %s as the repository, since it goes into API paths',
    (repo) => {
      expect(() => createGhIssueTracker(repo, jest.fn())).toThrow(/owner\/name/);
    }
  );

  it('creates, updates, comments and labels with a JSON body', async () => {
    const ghApi: RunGhApi = jest.fn(
      async () =>
        '{"number":5,"state":"open","title":"t","body":"b","html_url":"u5","labels":[{"name":"l"}]}'
    );
    const tracker = createGhIssueTracker('elastic/kibana', ghApi);

    await expect(tracker.create({ title: 't', body: 'b', labels: ['l'] })).resolves.toEqual({
      number: 5,
      state: 'open',
      title: 't',
      body: 'b',
      url: 'u5',
      labels: ['l'],
    });
    await tracker.update(5, { state: 'closed' });
    await tracker.comment(5, 'c');
    await tracker.addLabels(5, ['Team:A']);

    expect(ghApi).toHaveBeenCalledWith(['-X', 'POST', 'repos/elastic/kibana/issues'], {
      title: 't',
      body: 'b',
      labels: ['l'],
    });
    expect(ghApi).toHaveBeenCalledWith(['-X', 'PATCH', 'repos/elastic/kibana/issues/5'], {
      state: 'closed',
    });
    expect(ghApi).toHaveBeenCalledWith(['-X', 'POST', 'repos/elastic/kibana/issues/5/comments'], {
      body: 'c',
    });
    expect(ghApi).toHaveBeenCalledWith(['-X', 'POST', 'repos/elastic/kibana/issues/5/labels'], {
      labels: ['Team:A'],
    });
  });
});
