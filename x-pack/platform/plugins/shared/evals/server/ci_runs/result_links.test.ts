/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parseResultLinks } from './result_links';

const KIBANA = 'https://kbn-evals-serverless-ed035a.kb.us-central1.gcp.elastic.cloud';

describe('parseResultLinks', () => {
  it('reads suite, model, shard and URL from the experiment links annotation', () => {
    const bodyHtml = `<ul>
      <li> <a href="${KIBANA}/app/management/ai/evals/experiments/d9ab?execution_id=bk-1%3A%3Anightshift-investigations%3A%3Agoogle-gemini-4-argon&amp;x=1">View eval results</a> · <strong>nightshift-investigations</strong> · model <code>google-gemini-4-argon</code> · shard <code>reinforcement</code> </li>
      <li> <a href="${KIBANA}/app/management/ai/evals/experiments/ac56">View eval results</a> · <strong>nightshift-investigations</strong> · model <code>google-gemini-4-argon</code> </li>
    </ul>`;

    expect(
      parseResultLinks([
        { context: 'ctx-gobld-metrics', body_html: '<a href="https://example.com">metrics</a>' },
        { context: 'kbn-evals-experiments-nightshift-investigations', body_html: bodyHtml },
      ])
    ).toEqual([
      {
        suite_id: 'nightshift-investigations',
        model: 'google-gemini-4-argon',
        shard_id: 'reinforcement',
        url: `${KIBANA}/app/management/ai/evals/experiments/d9ab?execution_id=bk-1%3A%3Anightshift-investigations%3A%3Agoogle-gemini-4-argon&x=1`,
      },
      {
        suite_id: 'nightshift-investigations',
        model: 'google-gemini-4-argon',
        url: `${KIBANA}/app/management/ai/evals/experiments/ac56`,
      },
    ]);
  });

  it('drops links that are not HTTPS links to an experiment page', () => {
    const bodyHtml = `<ul>
      <li><a href="javascript:alert(1)">x</a> · <strong>s</strong> · model <code>m</code></li>
      <li><a href="http://kibana/app/management/ai/evals/experiments/1">x</a> · model <code>m</code></li>
      <li><a href="https://evil.example/elsewhere">x</a> · model <code>m</code></li>
    </ul>`;

    expect(parseResultLinks([{ context: 'kbn-evals-experiments-s', body_html: bodyHtml }])).toEqual(
      []
    );
  });
});
