/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parse } from 'yaml';
import { toValue } from 'liquidjs';
import type { ElasticsearchClient } from '@kbn/core/server';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import type { TestElasticsearchUtils } from '@kbn/core-test-helpers-kbn-server';
import { createTestServers } from '@kbn/core-test-helpers-kbn-server';
import { createWorkflowLiquidEngine } from '@kbn/workflows';
import {
  getManagedWorkflowDefinition,
  THREAT_INTEL_ENRICH_REPORT_WORKFLOW_ID,
} from '@kbn/workflows/managed';
import { THREAT_REPORTS_INDEX } from '../../../common/threat_intel/constants';
import { installIndexTemplates } from '../setup/index_templates';

const SPACE_A = 'space-a';
const SPACE_B = 'space-b';
const GLOBAL = '*';

const SHARED_IOCS = ['evil-one.example', 'evil-two.example', 'evil-three.example'];
const SHARED_HASH = 'shared-ioc-set-hash';

interface WorkflowStep {
  name?: string;
  steps?: WorkflowStep[];
  with?: Record<string, unknown>;
}

const findStepByName = (steps: WorkflowStep[] | undefined, name: string): WorkflowStep => {
  for (const step of steps ?? []) {
    if (step.name === name) return step;
    const nested = step.steps ? findStepByName(step.steps, name) : undefined;
    if (nested) return nested;
  }
  throw new Error(`step ${name} not found`);
};

type Engine = ReturnType<typeof createWorkflowLiquidEngine>;

// Mirrors `WorkflowTemplatingEngine.renderValueRecursively`, including the engine options the
// runtime uses and the `toValue` unwrapping of `${{ }}` results.
const render = (engine: Engine, value: unknown, context: Record<string, unknown>): unknown => {
  if (typeof value === 'string') {
    if (value.startsWith('${{') && value.endsWith('}}')) {
      const expression = value.substring(1);
      const open = expression.indexOf('{{');
      const close = expression.lastIndexOf('}}');
      return toValue(engine.evalValueSync(expression.substring(open + 2, close).trim(), context));
    }
    return engine.parseAndRenderSync(value, context);
  }
  if (Array.isArray(value)) return value.map((item) => render(engine, item, context));
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, render(engine, item, context)])
    );
  }
  return value;
};

interface ReportSpec {
  spaceId?: string;
  iocs: string[];
  hash: string;
}

const REPORTS: Record<string, ReportSpec> = {
  a1: { spaceId: SPACE_A, iocs: SHARED_IOCS, hash: SHARED_HASH },
  b1: { spaceId: SPACE_B, iocs: SHARED_IOCS, hash: SHARED_HASH },
  b2: { spaceId: SPACE_B, iocs: SHARED_IOCS, hash: SHARED_HASH },
  g1: { spaceId: GLOBAL, iocs: SHARED_IOCS, hash: SHARED_HASH },
  g2: { spaceId: GLOBAL, iocs: SHARED_IOCS, hash: SHARED_HASH },
  u1: { iocs: SHARED_IOCS, hash: SHARED_HASH },
  u2: { iocs: SHARED_IOCS, hash: SHARED_HASH },
  // Same space as b1 but nothing in common with it: never a hit.
  b3: {
    spaceId: SPACE_B,
    iocs: ['other-one.example', 'other-two.example', 'other-three.example'],
    hash: 'other-ioc-set-hash',
  },
};

interface Hits {
  ids: string[];
  total: number;
  scores: Record<string, number>;
}

describe('enrich workflow find_related_reports: space scoping against Elasticsearch', () => {
  let esServer: TestElasticsearchUtils;
  let esClient: ElasticsearchClient;
  const logger = loggingSystemMock.createLogger();
  const engine = createWorkflowLiquidEngine({ strictFilters: true, strictVariables: false });

  const definition = getManagedWorkflowDefinition(THREAT_INTEL_ENRICH_REPORT_WORKFLOW_ID);
  const workflow = parse(definition?.yaml ?? '') as { steps: WorkflowStep[] };
  const driverStep = findStepByName(workflow.steps, 'load_pending_reports');
  const relatedStep = findStepByName(workflow.steps, 'find_related_reports');
  const driverSource = driverStep.with?._source as string[];

  const items: Record<string, { _id: string; _index: string; _source: unknown }> = {};

  const renderQuery = (name: string) =>
    render(engine, relatedStep.with, {
      foreach: { item: items[name] },
      steps: {
        extract_iocs: { output: { ioc_set_hash: SHARED_HASH } },
        enrich_report_core: {
          output: { anchor_iocs: SHARED_IOCS.map((value) => ({ value })) },
        },
      },
    }) as {
      size: number;
      min_score: number;
      query: { bool: { filter?: Array<{ terms: { space_id: string[] } }> } };
    };

  const search = async (rendered: ReturnType<typeof renderQuery>): Promise<Hits> => {
    const response = await esClient.search({
      index: THREAT_REPORTS_INDEX,
      size: rendered.size,
      min_score: rendered.min_score,
      _source: false,
      query: rendered.query,
      track_total_hits: true,
      expand_wildcards: ['open', 'hidden'],
    });
    return {
      ids: response.hits.hits.map(({ _id }) => _id as string).sort(),
      total: (response.hits.total as { value: number }).value,
      scores: Object.fromEntries(
        response.hits.hits.map(({ _id, _score }) => [_id as string, _score as number])
      ),
    };
  };

  beforeAll(async () => {
    const { startES } = createTestServers({
      adjustTimeout: (timeout) => jest.setTimeout(timeout),
      settings: { es: { license: 'trial' } },
    });
    esServer = await startES();
    esClient = esServer.es.getClient() as unknown as ElasticsearchClient;

    await esClient.indices.delete(
      { index: [THREAT_REPORTS_INDEX], expand_wildcards: ['open', 'hidden'] },
      { ignore: [404] }
    );
    await installIndexTemplates({ esClient, logger });

    // No `content`, so no inference endpoint is needed.
    await esClient.bulk({
      refresh: true,
      operations: Object.entries(REPORTS).flatMap(([name, { spaceId, iocs, hash }]) => [
        { index: { _index: THREAT_REPORTS_INDEX, _id: name } },
        {
          ...(spaceId ? { space_id: spaceId } : {}),
          lineage: { extraction_method: 'enrich_workflow' },
          extracted: {
            ioc_set_hash: hash,
            iocs: iocs.map((value) => ({ type: 'domain', value })),
          },
        },
      ]),
    });

    // Fetch the items the way the driver does, with only the fields it requests.
    const stored = await esClient.search({
      index: THREAT_REPORTS_INDEX,
      size: 20,
      _source: driverSource,
      expand_wildcards: ['open', 'hidden'],
    });
    stored.hits.hits.forEach(({ _id, _index, _source }) => {
      items[_id as string] = { _id: _id as string, _index, _source };
    });
  });

  afterAll(async () => {
    await esServer?.stop();
  });

  it('loads every seeded report as a driver item', () => {
    expect(Object.keys(items).sort()).toEqual(Object.keys(REPORTS).sort());
  });

  it('scopes a space-B report to its own space and global reports', async () => {
    const rendered = renderQuery('b1');
    expect(rendered.query.bool.filter).toEqual([{ terms: { space_id: [SPACE_B, GLOBAL] } }]);

    const hits = await search(rendered);
    expect(hits.ids).toEqual(['b2', 'g1', 'g2']);
    expect(hits.total).toBe(3);
  });

  it('scopes a global report to global reports only', async () => {
    const rendered = renderQuery('g1');
    expect(rendered.query.bool.filter).toEqual([{ terms: { space_id: [GLOBAL, GLOBAL] } }]);

    const hits = await search(rendered);
    expect(hits.ids).toEqual(['g2']);
    expect(hits.total).toBe(1);
  });

  it('scopes a report with no space_id to global reports and never lists unstamped ones', async () => {
    const rendered = renderQuery('u1');
    expect(rendered.query.bool.filter).toEqual([{ terms: { space_id: [GLOBAL, GLOBAL] } }]);

    const hits = await search(rendered);
    expect(hits.ids).toEqual(['g1', 'g2']);
    expect(hits.total).toBe(2);
  });

  it('without the filter relates across spaces with the same scores', async () => {
    const scoped = renderQuery('b1');
    const unscoped = renderQuery('b1');
    delete unscoped.query.bool.filter;

    const withFilter = await search(scoped);
    const withoutFilter = await search(unscoped);

    expect(withoutFilter.ids).toEqual(['a1', 'b2', 'g1', 'g2', 'u1', 'u2']);
    Object.entries(withFilter.scores).forEach(([id, score]) => {
      expect(withoutFilter.scores[id]).toBe(score);
    });
  });
});
