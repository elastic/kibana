/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';

import type { IndexTemplateEntry } from '../../../../types';

import { removeLegacyOtelTemplates } from './remove_legacy_otel';

const PKG = 'nginx_otel_integration';
const NEW_PATTERNS = ['logs-nginx.access.otel-*'];

const entry = (overrides: Partial<IndexTemplateEntry> = {}): IndexTemplateEntry =>
  ({
    templateName: 'logs-nginx.access.otel',
    legacyTemplateName: 'logs-nginx.access',
    indexTemplate: { index_patterns: NEW_PATTERNS },
    ...overrides,
  } as IndexTemplateEntry);

const indexTemplateRes = (owner: string | undefined, patterns: string[]) => ({
  index_templates: [
    {
      name: 'logs-nginx.access',
      index_template: {
        index_patterns: patterns,
        ...(owner ? { _meta: { package: { name: owner } } } : {}),
      },
    },
  ],
});

const componentTemplateRes = (owner: string | undefined) => ({
  component_templates: [
    {
      name: 'logs-nginx.access@package',
      component_template: {
        template: {},
        ...(owner ? { _meta: { package: { name: owner } } } : {}),
      },
    },
  ],
});

describe('removeLegacyOtelTemplates', () => {
  let esClient: ReturnType<typeof elasticsearchServiceMock.createElasticsearchClient>;
  const logger = loggerMock.create();

  const run = (templates: IndexTemplateEntry[] = [entry()]) =>
    removeLegacyOtelTemplates({ esClient, logger, packageName: PKG, templates });

  beforeEach(() => {
    jest.clearAllMocks();
    esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.indices.getIndexTemplate.mockResolvedValue({ index_templates: [] } as any);
    esClient.cluster.getComponentTemplate.mockResolvedValue({ component_templates: [] } as any);
  });

  it('deletes the old index template and @package of an OTel package that installed them', async () => {
    esClient.indices.getIndexTemplate.mockResolvedValue(
      indexTemplateRes(PKG, ['logs-nginx.access.otel-*']) as any
    );
    esClient.cluster.getComponentTemplate.mockResolvedValue(componentTemplateRes(PKG) as any);

    const refs = await run();

    expect(esClient.indices.deleteIndexTemplate).toHaveBeenCalledWith(
      { name: 'logs-nginx.access' },
      expect.anything()
    );
    expect(esClient.cluster.deleteComponentTemplate).toHaveBeenCalledWith(
      { name: 'logs-nginx.access@package' },
      expect.anything()
    );
    expect(refs).toEqual([
      { id: 'logs-nginx.access', type: 'index_template' },
      { id: 'logs-nginx.access@package', type: 'component_template' },
      { id: 'logs-nginx.access@custom', type: 'component_template' },
    ]);
  });

  it('deletes the index template before the @package component template it composes', async () => {
    esClient.indices.getIndexTemplate.mockResolvedValue(indexTemplateRes(PKG, NEW_PATTERNS) as any);
    esClient.cluster.getComponentTemplate.mockResolvedValue(componentTemplateRes(PKG) as any);

    await run();

    expect(esClient.indices.deleteIndexTemplate.mock.invocationCallOrder[0]).toBeLessThan(
      esClient.cluster.deleteComponentTemplate.mock.invocationCallOrder[0]
    );
  });

  it('never deletes @custom', async () => {
    esClient.indices.getIndexTemplate.mockResolvedValue(indexTemplateRes(PKG, NEW_PATTERNS) as any);
    esClient.cluster.getComponentTemplate.mockResolvedValue(componentTemplateRes(PKG) as any);

    await run();

    const deleted = esClient.cluster.deleteComponentTemplate.mock.calls.map(([req]) => req.name);
    expect(deleted).not.toContain('logs-nginx.access@custom');
  });

  it('keeps the ECS package template, which has the same name but another owner and pattern', async () => {
    esClient.indices.getIndexTemplate.mockResolvedValue(
      indexTemplateRes('nginx', ['logs-nginx.access-*']) as any
    );
    esClient.cluster.getComponentTemplate.mockResolvedValue(componentTemplateRes('nginx') as any);

    const refs = await run();

    expect(esClient.indices.deleteIndexTemplate).not.toHaveBeenCalled();
    expect(esClient.cluster.deleteComponentTemplate).not.toHaveBeenCalled();
    // not ours, so the stale refs go: a later uninstall must not delete them
    expect(refs).toEqual([
      { id: 'logs-nginx.access', type: 'index_template' },
      { id: 'logs-nginx.access@package', type: 'component_template' },
      { id: 'logs-nginx.access@custom', type: 'component_template' },
    ]);
  });

  it('does not delete a template with the same pattern that another package owns', async () => {
    esClient.indices.getIndexTemplate.mockResolvedValue(
      indexTemplateRes('other_otel', NEW_PATTERNS) as any
    );

    await run();

    expect(esClient.indices.deleteIndexTemplate).not.toHaveBeenCalled();
  });

  it('does not delete a template without package metadata', async () => {
    esClient.indices.getIndexTemplate.mockResolvedValue(
      indexTemplateRes(undefined, NEW_PATTERNS) as any
    );
    esClient.cluster.getComponentTemplate.mockResolvedValue(componentTemplateRes(undefined) as any);

    await run();

    expect(esClient.indices.deleteIndexTemplate).not.toHaveBeenCalled();
    expect(esClient.cluster.deleteComponentTemplate).not.toHaveBeenCalled();
  });

  it('keeps an own index template whose patterns differ and keeps its refs', async () => {
    esClient.indices.getIndexTemplate.mockResolvedValue(
      indexTemplateRes(PKG, ['logs-something.else-*']) as any
    );

    const refs = await run();

    expect(esClient.indices.deleteIndexTemplate).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('differ'));
    expect(refs).not.toContainEqual({ id: 'logs-nginx.access', type: 'index_template' });
  });

  it('checks the owner of @package separately from the index template', async () => {
    // partial install: the index template is ours, the component template is another package's
    esClient.indices.getIndexTemplate.mockResolvedValue(indexTemplateRes(PKG, NEW_PATTERNS) as any);
    esClient.cluster.getComponentTemplate.mockResolvedValue(componentTemplateRes('nginx') as any);

    await run();

    expect(esClient.indices.deleteIndexTemplate).toHaveBeenCalled();
    expect(esClient.cluster.deleteComponentTemplate).not.toHaveBeenCalled();
  });

  it('compares index patterns regardless of order', async () => {
    esClient.indices.getIndexTemplate.mockResolvedValue(
      indexTemplateRes(PKG, ['b-*', 'a-*']) as any
    );

    await run([entry({ indexTemplate: { index_patterns: ['a-*', 'b-*'] } as any })]);

    expect(esClient.indices.deleteIndexTemplate).toHaveBeenCalled();
  });

  it('does nothing when no old templates exist', async () => {
    const refs = await run();

    expect(esClient.indices.deleteIndexTemplate).not.toHaveBeenCalled();
    expect(esClient.cluster.deleteComponentTemplate).not.toHaveBeenCalled();
    expect(refs.map((ref) => ref.id)).toContain('logs-nginx.access');
  });

  it('skips data streams without a legacy template name', async () => {
    const refs = await run([entry({ legacyTemplateName: undefined })]);

    expect(esClient.indices.getIndexTemplate).not.toHaveBeenCalled();
    expect(refs).toEqual([]);
  });

  it('looks up the dot-prefixed name for hidden data streams', async () => {
    await run([entry({ legacyTemplateName: '.logs-nginx.access' })]);

    expect(esClient.indices.getIndexTemplate).toHaveBeenCalledWith(
      { name: '.logs-nginx.access' },
      expect.anything()
    );
    expect(esClient.cluster.getComponentTemplate).toHaveBeenCalledWith(
      { name: '.logs-nginx.access@package' },
      expect.anything()
    );
  });

  it('keeps the @package ref when it is still in use and can not be deleted', async () => {
    esClient.indices.getIndexTemplate.mockResolvedValue(indexTemplateRes(PKG, NEW_PATTERNS) as any);
    esClient.cluster.getComponentTemplate.mockResolvedValue(componentTemplateRes(PKG) as any);
    esClient.cluster.deleteComponentTemplate.mockRejectedValue(
      new Error('component templates [x] cannot be removed as they are still in use')
    );

    const refs = await run();

    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('Could not delete'));
    expect(refs).toEqual([{ id: 'logs-nginx.access', type: 'index_template' }]);
  });

  it('does not fail the install when Elasticsearch errors', async () => {
    esClient.indices.getIndexTemplate.mockRejectedValue(new Error('boom'));

    await expect(run()).resolves.toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('boom'));
  });
});
