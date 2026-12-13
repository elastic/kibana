/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { AGENT_SESSIONS_INDEX_PATH } from '../../common/agent_sessions';
import type { AuditedSandboxSession } from '../sandbox_audit';
import { getAgentSessionsWindow, materializeAgentSessions } from './materialize';

const ids = ['a'.repeat(32), 'b'.repeat(32), 'c'.repeat(32)];

const createEs = (spansPerSession: Record<string, number>) => ({
  search: jest.fn(async (request: { aggs?: unknown; query: { terms?: { trace_id: string[] } } }) =>
    request.aggs
      ? {
          aggregations: {
            sessions: {
              buckets: Object.entries(spansPerSession).map(([key, doc_count]) => ({
                key,
                doc_count,
              })),
            },
          },
        }
      : {
          hits: {
            hits: (request.query.terms?.trace_id ?? []).flatMap((traceId) =>
              Array.from({ length: spansPerSession[traceId] }, (_, index) => ({
                _source: {
                  trace_id: traceId,
                  '@timestamp': `2026-12-01T10:00:0${index}Z`,
                  name: `span ${index}`,
                },
                sort: [index],
              }))
            ),
          },
        }
  ),
});

const createSession = ({ isReset = false, catalog }: { isReset?: boolean; catalog?: object }) => {
  const written: string[] = [];
  const session = {
    isReset,
    mkdirs: jest.fn(async () => [true]),
    statFiles: jest.fn(async () => [{ exists: Boolean(catalog), is_dir: false }]),
    readFiles: jest.fn(async () => [
      { success: true, content: Buffer.from(JSON.stringify(catalog ?? {})) },
    ]),
    writeFiles: jest.fn(async (files: Array<{ path: string }>) => {
      written.push(...files.map(({ path }) => path));
      return files.map(() => ({ success: true, bytes_written: 1 }));
    }),
  };
  return { session: session as unknown as AuditedSandboxSession, written };
};

const run = (
  session: AuditedSandboxSession,
  es: ReturnType<typeof createEs>,
  writeBudgetBytes?: number
) =>
  materializeAgentSessions({
    session,
    esClient: es as never,
    logger: loggingSystemMock.createLogger(),
    window: { until: new Date('2026-12-08T00:00:00Z') },
    writeBudgetBytes,
  });

describe('materializeAgentSessions', () => {
  const spans = { [ids[0]]: 3, [ids[1]]: 2, [ids[2]]: 4 };

  it('writes only sessions that are new or have more spans than the pod holds', async () => {
    const { session, written } = createSession({ catalog: { [ids[0]]: 3, [ids[1]]: 1 } });

    const result = await run(session, createEs(spans));

    expect(written.filter((path) => path !== AGENT_SESSIONS_INDEX_PATH).sort()).toEqual([
      `/workspace/agent_sessions/${ids[1]}.txt`,
      `/workspace/agent_sessions/${ids[2]}.txt`,
    ]);
    expect(result).toMatchObject({ sessionCount: 3, writtenCount: 2, pendingCount: 0 });
  });

  it('rewrites every session on a reset pod, ignoring the catalog left behind', async () => {
    const { session, written } = createSession({ isReset: true, catalog: { [ids[0]]: 3 } });

    const result = await run(session, createEs(spans));

    expect(result.writtenCount).toBe(3);
    expect(written).toContain(`/workspace/agent_sessions/${ids[0]}.txt`);
  });

  it('stops at the write budget and leaves the remaining sessions pending for the next round', async () => {
    const many = Object.fromEntries(
      Array.from({ length: 45 }, (_, index) => [String(index).padStart(32, '0'), 2])
    );
    const { session } = createSession({});

    // The budget is checked between waves of four batches of ten sessions, so the first wave is always written.
    const result = await run(session, createEs(many), 1);

    expect(result).toMatchObject({ sessionCount: 45, writtenCount: 40, pendingCount: 5 });
  });
});

describe('getAgentSessionsWindow', () => {
  afterEach(() => {
    delete process.env.NIGHTSHIFT_AGENT_SESSIONS_NOW;
  });

  it('keeps the last month in production and everything up to the frozen time in evals', () => {
    const now = new Date('2026-12-08T00:00:00Z');
    expect(getAgentSessionsWindow(now)).toEqual({
      since: new Date('2026-11-08T00:00:00Z'),
      until: now,
    });

    process.env.NIGHTSHIFT_AGENT_SESSIONS_NOW = '2026-12-04T14:25:22.473Z';
    expect(getAgentSessionsWindow(now)).toEqual({ until: new Date('2026-12-04T14:25:22.473Z') });
  });
});
