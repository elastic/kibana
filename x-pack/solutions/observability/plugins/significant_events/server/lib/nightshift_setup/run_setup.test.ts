/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import type { NightshiftSource } from '@kbn/nightshift-shared';
import { NightshiftNoModelAvailableError } from '@kbn/significant-events-schema';
import {
  NIGHTSHIFT_SETUP_STALE_AFTER_MS,
  createInitialNightshiftSetupState,
  type NightshiftSetupState,
} from '../../../common/nightshift_setup';
import { startNightshiftSetup, type NightshiftSetupDeps } from './run_setup';
import { withStaleRunFailed, type NightshiftSetupStateStore } from './state_store';

const toSource = (title: string, esql: string): NightshiftSource =>
  ({
    id: `id-${title}`,
    slug: title.toLowerCase(),
    title,
    esql,
    enabled: true,
  }) as NightshiftSource;

const answer = (...sources: Array<{ title: string; esql: string }>) =>
  JSON.stringify({ sources: sources.map((entry) => ({ ...entry, tags: [] })) });

const createHarness = (overrides: Partial<NightshiftSetupDeps> = {}) => {
  let saved: NightshiftSetupState = createInitialNightshiftSetupState();
  const store: NightshiftSetupStateStore = {
    get: async () => saved,
    claim: async (next) => {
      if (saved.status === 'running') return { claimed: false, state: saved };
      saved = { ...next, updatedAt: new Date().toISOString() };
      return { claimed: true, state: saved };
    },
    put: async (state) => (saved = { ...state, updatedAt: new Date().toISOString() }),
  };
  const catalog: NightshiftSource[] = [];
  const deps: NightshiftSetupDeps = {
    store,
    isAgentBuilderAvailable: true,
    logger: loggingSystemMock.createLogger(),
    listSources: jest.fn(async () => [...catalog]),
    createSource: jest.fn(async ({ title, esql }) => {
      const created = toSource(title, esql);
      catalog.push(created);
      return created;
    }),
    resolveConnectorId: jest.fn(async () => 'connector-1'),
    discover: jest.fn(async () => answer({ title: 'Nginx', esql: 'FROM nginx-*' })),
    scheduleOnboarding: jest.fn(async () => true),
    ...overrides,
  };
  const run = async () => {
    const { state, completion } = await startNightshiftSetup(deps);
    await completion;
    return { started: state, final: saved };
  };
  return {
    deps,
    catalog,
    run,
    getState: () => saved,
    setState: (s: NightshiftSetupState) => (saved = s),
  };
};

it('creates the discovered sources and starts generation for each one', async () => {
  const { deps, run } = createHarness({
    discover: jest.fn(async () =>
      answer({ title: 'Nginx', esql: 'FROM nginx-*' }, { title: 'Mongo', esql: 'FROM mongodb-*' })
    ),
  });

  const { final } = await run();

  expect(final.status).toBe('completed');
  expect(final.discovery.createdSourceIds).toEqual(['id-Nginx', 'id-Mongo']);
  expect(final.generation).toMatchObject({
    status: 'completed',
    scheduledSourceIds: ['id-Nginx', 'id-Mongo'],
  });
  expect(deps.scheduleOnboarding).toHaveBeenCalledTimes(2);
});

it('adds nothing when the space already has the sources the agent proposes', async () => {
  const { deps, catalog, run } = createHarness();
  catalog.push(toSource('Existing nginx', 'FROM nginx-*'));

  const { final } = await run();

  expect(deps.createSource).not.toHaveBeenCalled();
  expect(deps.scheduleOnboarding).not.toHaveBeenCalled();
  expect(final).toMatchObject({
    status: 'completed',
    discovery: { duplicateCount: 1, createdSourceIds: [] },
    generation: { status: 'skipped' },
  });
});

it('does not duplicate sources when the setup runs twice', async () => {
  const { deps, catalog, run } = createHarness();

  await run();
  await run();

  expect(catalog).toHaveLength(1);
  expect(deps.createSource).toHaveBeenCalledTimes(1);
  expect(deps.scheduleOnboarding).toHaveBeenCalledTimes(1);
});

it('follows a setup that is already running instead of starting another', async () => {
  const { deps, setState } = createHarness();
  setState({
    ...createInitialNightshiftSetupState(),
    status: 'running',
    updatedAt: new Date().toISOString(),
  });

  const { state, completion } = await startNightshiftSetup(deps);

  expect(completion).toBeUndefined();
  expect(state.status).toBe('running');
  expect(deps.discover).not.toHaveBeenCalled();
});

it('reports a missing model and creates nothing', async () => {
  const { deps, run } = createHarness({
    resolveConnectorId: jest.fn(async () => {
      throw new NightshiftNoModelAvailableError('discovery');
    }),
  });

  const { final } = await run();

  expect(final).toMatchObject({
    status: 'failed',
    discovery: { status: 'failed', error: { code: 'no_model' } },
    generation: { status: 'skipped' },
  });
  expect(deps.discover).not.toHaveBeenCalled();
});

it('reports that Agent Builder is missing', async () => {
  const { run } = createHarness({ isAgentBuilderAvailable: false });

  const { final } = await run();

  expect(final.discovery.error?.code).toBe('agent_builder_unavailable');
});

it('keeps the sources it could create when one proposal is refused', async () => {
  const { run } = createHarness({
    discover: jest.fn(async () =>
      answer({ title: 'Bad', esql: 'FROM missing-*' }, { title: 'Good', esql: 'FROM good-*' })
    ),
    createSource: jest.fn(async ({ title, esql }) => {
      if (title === 'Bad') throw new Error('Index has no @timestamp field');
      return toSource(title, esql);
    }),
  });

  const { final } = await run();

  expect(final.status).toBe('completed');
  expect(final.discovery.createdSourceIds).toEqual(['id-Good']);
  expect(final.discovery.rejected).toEqual([
    { title: 'Bad', reason: 'Index has no @timestamp field' },
  ]);
});

it('fails the generation step, with the sources it missed, when onboarding does not start', async () => {
  const { run } = createHarness({ scheduleOnboarding: jest.fn(async () => false) });

  const { final } = await run();

  expect(final).toMatchObject({
    status: 'failed',
    discovery: { status: 'completed' },
    generation: { status: 'failed', failedSourceIds: ['id-Nginx'], error: { code: 'paused' } },
  });
});

describe('withStaleRunFailed', () => {
  it('reports a run that stopped moving as interrupted, and leaves a recent one alone', () => {
    const now = Date.parse('2026-01-01T12:00:00Z');
    const running = (updatedAt: string): NightshiftSetupState => ({
      ...createInitialNightshiftSetupState(),
      status: 'running',
      updatedAt,
      discovery: { ...createInitialNightshiftSetupState().discovery, status: 'running' },
    });

    expect(
      withStaleRunFailed(
        running(new Date(now - NIGHTSHIFT_SETUP_STALE_AFTER_MS - 1).toISOString()),
        now
      )
    ).toMatchObject({
      status: 'failed',
      discovery: { status: 'failed', error: { code: 'interrupted' } },
    });
    expect(withStaleRunFailed(running(new Date(now - 1000).toISOString()), now).status).toBe(
      'running'
    );
  });
});

it('lets only one of two simultaneous starts run the setup', async () => {
  const { deps } = createHarness();

  const [first, second] = await Promise.all([
    startNightshiftSetup(deps),
    startNightshiftSetup(deps),
  ]);
  await first.completion;

  expect([first.completion, second.completion].filter(Boolean)).toHaveLength(1);
  expect(deps.discover).toHaveBeenCalledTimes(1);
});
