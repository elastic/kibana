/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { parse } from 'yaml';
import {
  WEB_CRAWLER_SCHEDULED_CRAWL_WORKFLOW,
  type WebCrawlerScheduledCrawlTemplateValues,
} from '.';

const baseValues: WebCrawlerScheduledCrawlTemplateValues = {
  url: 'https://www.elastic.co/docs',
  indexName: 'web-crawl-www.elastic.co',
  inferenceId: '.jina-reader',
  maxDepth: 2,
  maxDocuments: 500,
  every: 1,
  unit: 'd',
};

describe('WEB_CRAWLER_SCHEDULED_CRAWL_WORKFLOW', () => {
  it('renders a scheduled crawl workflow disabled by default with all crawl options in consts', () => {
    const parsed = parse(
      WEB_CRAWLER_SCHEDULED_CRAWL_WORKFLOW.yamlTemplate({
        ...baseValues,
        includePaths: ['/docs', '/blog'],
        excludePaths: ['/docs/internal'],
        seedUrls: ['https://www.elastic.co/blog'],
        sitemapUrls: ['https://www.elastic.co/sitemap.xml'],
        fileExtensions: ['pdf', 'docx'],
        every: 12,
        unit: 'h',
      })
    );

    expect(parsed).toEqual({
      version: '1',
      name: 'Web crawl: https://www.elastic.co/docs',
      description: 'Crawls https://www.elastic.co/docs every 12h.',
      enabled: false,
      tags: ['web-crawl'],
      consts: {
        url: 'https://www.elastic.co/docs',
        index_name: 'web-crawl-www.elastic.co',
        inference_id: '.jina-reader',
        include_paths: ['/docs', '/blog'],
        exclude_paths: ['/docs/internal'],
        seed_urls: ['https://www.elastic.co/blog'],
        sitemap_urls: ['https://www.elastic.co/sitemap.xml'],
        file_extensions: ['pdf', 'docx'],
      },
      triggers: [{ type: 'scheduled', with: { every: '12h' } }, { type: 'manual' }],
      steps: [
        {
          name: 'crawl',
          type: 'webCrawl.run',
          with: {
            url: '{{ consts.url }}',
            max_depth: 2,
            max_documents: 500,
            include_paths: '${{ consts.include_paths }}',
            exclude_paths: '${{ consts.exclude_paths }}',
            index_name: '{{ consts.index_name }}',
            inference_id: '{{ consts.inference_id }}',
            seed_urls: '${{ consts.seed_urls }}',
            sitemap_urls: '${{ consts.sitemap_urls }}',
            file_extensions: '${{ consts.file_extensions }}',
          },
        },
      ],
    });
  });

  it('defaults optional lists to empty arrays', () => {
    const parsed = parse(WEB_CRAWLER_SCHEDULED_CRAWL_WORKFLOW.yamlTemplate(baseValues));

    expect(parsed.consts).toEqual({
      url: 'https://www.elastic.co/docs',
      index_name: 'web-crawl-www.elastic.co',
      inference_id: '.jina-reader',
      include_paths: [],
      exclude_paths: [],
      seed_urls: [],
      sitemap_urls: [],
      file_extensions: [],
    });
  });

  it('keeps YAML special characters and balanced Liquid syntax literal via JSON tokens and consts', () => {
    const parsed = parse(
      WEB_CRAWLER_SCHEDULED_CRAWL_WORKFLOW.yamlTemplate({
        ...baseValues,
        url: 'https://example.com/?q={{ env }}&x="1"\nsteps: []',
        includePaths: ['/a: b', '/{{ path }}'],
        seedUrls: ['https://example.org/?q=[1,2]#top'],
      })
    );

    expect(parsed.consts.url).toBe('https://example.com/?q={{ env }}&x="1"\nsteps: []');
    expect(parsed.consts.include_paths).toEqual(['/a: b', '/{{ path }}']);
    expect(parsed.consts.seed_urls).toEqual(['https://example.org/?q=[1,2]#top']);
    expect(parsed.steps).toHaveLength(1);
  });
});
