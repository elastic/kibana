/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { uniq } from 'lodash';
import { elasticsearchServiceMock, loggingSystemMock } from '@kbn/core/server/mocks';
import type { EntityUpdateClient } from '@kbn/entity-store/server';
import { EntityType } from '../../../../../../common/entity_analytics/types';
import { createPageStepTimings } from '../instrumentation/page_step_timings';
import { ALL_ALIASES, calculateResolutionGroupScores, resolutionPages } from './resolution_scores';
import type { ResolutionScoring } from './resolution_scores';

type ListParams = Parameters<EntityUpdateClient['listEntityRiskInputs']>[0];

const aliasesOf = (groups: Array<[string, number]>) =>
  groups.flatMap(([target, count]) =>
    Array.from({ length: count }, (_, index) => ({
      entity: {
        id: `${target}-${index + 1}`,
        relationships: { resolution: { resolved_to: target } },
      },
    }))
  );

const setup = (aliases: ReturnType<typeof aliasesOf>, abortSignal: AbortSignal) => {
  const listEntityRiskInputs = jest.fn(async ({ size = 0, searchAfter }: ListParams) => {
    const start = searchAfter ? Number(searchAfter[0]) : 0;
    const entities = aliases.slice(start, start + size);
    return {
      entities,
      nextSearchAfter: entities.length > 0 ? [start + entities.length] : undefined,
      took: 1,
    };
  });
  const scoring: ResolutionScoring = {
    esClient: elasticsearchServiceMock.createElasticsearchClient(),
    crudClient: { listEntityRiskInputs } as unknown as EntityUpdateClient,
    pageTimings: createPageStepTimings(),
    logger: loggingSystemMock.createLogger(),
    abortSignal,
    entityType: EntityType.host,
    alertsIndex: '.alerts-security.alerts-default',
    alertFilters: [],
    pageSize: 3,
    sampleSize: 10,
    now: '2026-01-01T00:00:00.000Z',
    calculationRunId: 'run-1',
    watchlistConfigs: new Map(),
  };
  return { scoring, listEntityRiskInputs };
};

const targetsOf = (page: Array<{ targetId: string }>) => uniq(page.map(({ targetId }) => targetId));

describe('resolutionPages', () => {
  it.each([
    {
      name: 'a batch ends in the middle of a group',
      groups: [
        ['host:A', 2],
        ['host:B', 2],
        ['host:C', 1],
      ],
    },
    {
      name: 'one group has more aliases than one batch',
      groups: [
        ['host:A', 1],
        ['host:B', 5],
        ['host:C', 1],
      ],
    },
    {
      name: 'the store ends exactly at a batch boundary',
      groups: [
        ['host:A', 2],
        ['host:B', 2],
        ['host:C', 2],
      ],
    },
  ] satisfies Array<{ name: string; groups: Array<[string, number]> }>)(
    'puts every group whole on one page when $name',
    async ({ groups }) => {
      const aliases = aliasesOf(groups);
      const { scoring } = setup(aliases, new AbortController().signal);

      const pages = await Array.fromAsync(resolutionPages(scoring, ALL_ALIASES, 3));

      expect(pages.map(targetsOf)).toEqual(groups.map(([target]) => [target]));
      expect(pages.flat().map(({ alias }) => alias.entity.id)).toEqual(
        aliases.map(({ entity }) => entity.id)
      );
    }
  );

  it('stops after the page in progress when the abort signal turns on', async () => {
    const abortController = new AbortController();
    const { scoring, listEntityRiskInputs } = setup(
      aliasesOf([
        ['host:A', 2],
        ['host:B', 2],
        ['host:C', 1],
      ]),
      abortController.signal
    );

    const pages = await Array.fromAsync(resolutionPages(scoring, ALL_ALIASES, 3), (page) => {
      abortController.abort();
      return page;
    });

    expect(pages.map(targetsOf)).toEqual([['host:A']]);
    expect(listEntityRiskInputs).toHaveBeenCalledTimes(1);
  });
});

describe('calculateResolutionGroupScores', () => {
  it('yields per-page target and alias counts even when no alerts match', async () => {
    const aliases = aliasesOf([
      ['host:A', 2],
      ['host:B', 3],
    ]);
    const { scoring } = setup(aliases, new AbortController().signal);
    scoring.crudClient.latestIndexName = jest.fn().mockResolvedValue('.entities.v2.latest');
    (scoring.esClient.esql.query as jest.Mock).mockResolvedValue({ values: [], took: 1 });

    const pages = await Array.fromAsync(calculateResolutionGroupScores(scoring, ALL_ALIASES));

    expect(pages).toEqual([
      { scores: [], resolutionTargetsCount: 1, resolutionAliasesCount: 2 },
      { scores: [], resolutionTargetsCount: 1, resolutionAliasesCount: 3 },
    ]);
  });
});
