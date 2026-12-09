/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { BASELINE_PIPELINE_SLUGS, findBaseline } from './run_scores';

describe('findBaseline', () => {
  const options = { suiteId: 'smoke', modelId: 'gpt', spaceId: 'default' };

  it('only uses scheduled daily or weekly runs on main as the baseline', async () => {
    const search = jest.fn().mockResolvedValue({
      hits: {
        hits: [
          {
            _source: {
              '@timestamp': '2026-12-08T03:00:00Z',
              metadata: {
                execution_id: 'bk-9::smoke::gpt',
                ci: {
                  pipeline_slug: 'kibana-evals-weekly-llm-evals',
                  build_url:
                    'https://buildkite.com/elastic/kibana-evals-weekly-llm-evals/builds/123',
                },
              },
            },
          },
        ],
      },
    });

    const baseline = await findBaseline({ search }, options);

    expect(baseline).toEqual({
      execution_id: 'bk-9::smoke::gpt',
      schedule: 'weekly',
      build_number: 123,
      build_url: 'https://buildkite.com/elastic/kibana-evals-weekly-llm-evals/builds/123',
      created_at: '2026-12-08T03:00:00Z',
    });
    const [{ query }] = search.mock.calls[0];
    expect(query.bool.filter).toEqual(
      expect.arrayContaining([
        { term: { 'metadata.git.branch': 'main' } },
        { terms: { 'metadata.ci.pipeline_slug': [...BASELINE_PIPELINE_SLUGS] } },
      ])
    );
    expect(BASELINE_PIPELINE_SLUGS).toEqual([
      'kibana-evals-daily-llm-evals',
      'kibana-evals-weekly-llm-evals',
    ]);
  });

  it('returns undefined when no scheduled run exists', async () => {
    const search = jest.fn().mockResolvedValue({ hits: { hits: [] } });
    await expect(findBaseline({ search }, options)).resolves.toBeUndefined();
  });
});
