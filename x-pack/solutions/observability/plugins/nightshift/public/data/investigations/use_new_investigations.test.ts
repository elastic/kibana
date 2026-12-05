/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import type { InvestigationSummary } from '@kbn/agentic-investigations-plugin/common';
import { useKibana } from '../../hooks/use_kibana';
import {
  getRequestedInvestigationsStorageKey,
  markInvestigationRequested,
} from './requested_investigations_store';
import type {
  InvestigationSectionId,
  InvestigationSectionState,
} from './use_investigation_sections';
import { useNewInvestigations } from './use_new_investigations';

jest.mock('../../hooks/use_kibana');

const BASE_PATH = '/s/space-a';
const REQUESTED_AT = Date.parse('2026-11-30T10:00:00.000Z');

const investigation = (
  id: string,
  { inProgress = false, updatedAt = '2026-11-30T10:05:00.000Z' } = {}
): InvestigationSummary =>
  ({
    id,
    title: id,
    title_pending: false,
    created_at: '2026-11-30T10:00:00.000Z',
    updated_at: updatedAt,
    agent_id: 'agent',
    metadata: { status: 'open' },
    in_progress: inProgress,
    subjects: [],
  }) as InvestigationSummary;

const section = (
  id: InvestigationSectionId,
  investigations: InvestigationSummary[]
): InvestigationSectionState =>
  ({ id, investigations, total: investigations.length }) as InvestigationSectionState;

const readStored = () =>
  JSON.parse(window.localStorage.getItem(getRequestedInvestigationsStorageKey(BASE_PATH)) ?? '[]');

const renderNewInvestigations = (initialProps: {
  sections: InvestigationSectionState[];
  selectedInvestigationId?: string;
}) => renderHook((props) => useNewInvestigations(props), { initialProps });

describe('useNewInvestigations', () => {
  beforeEach(() => {
    window.localStorage.clear();
    // The store drops requests older than a week on every write; pin the clock to just after the
    // fixtures' request so the outcome does not depend on the day the tests run.
    jest.spyOn(Date, 'now').mockReturnValue(REQUESTED_AT + 60_000);
    (useKibana as jest.Mock).mockReturnValue({
      services: { http: { basePath: { get: () => BASE_PATH } } },
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('marks a requested investigation new once it finishes, in its severity', () => {
    markInvestigationRequested(BASE_PATH, 'mine', REQUESTED_AT);
    const { result } = renderNewInvestigations({
      sections: [
        section('in-progress', []),
        section('high', [investigation('mine'), investigation('someone-else')]),
      ],
    });

    expect([...result.current.newInvestigationIds]).toEqual(['mine']);
    expect(result.current.newSeverityCounts).toEqual({ critical: 0, high: 1, medium: 0, low: 0 });
  });

  it('does not mark one that is still running, or one it only finds in Closed', () => {
    markInvestigationRequested(BASE_PATH, 'running', REQUESTED_AT);
    markInvestigationRequested(BASE_PATH, 'closed', REQUESTED_AT);
    const { result } = renderNewInvestigations({
      sections: [
        section('in-progress', [investigation('running', { inProgress: true })]),
        section('closed', [investigation('closed')]),
      ],
    });

    expect(result.current.newInvestigationIds.size).toBe(0);
  });

  it('does not mark a follow-up of a finished investigation before its new run is recorded', () => {
    markInvestigationRequested(BASE_PATH, 'follow-up', REQUESTED_AT);
    const { result } = renderNewInvestigations({
      // Last changed before the request, and never seen running since.
      sections: [
        section('medium', [investigation('follow-up', { updatedAt: '2026-11-29T00:00:00.000Z' })]),
      ],
    });

    expect(result.current.newInvestigationIds.size).toBe(0);
  });

  it('marks one it saw running once it finishes, whatever its timestamps say', () => {
    markInvestigationRequested(BASE_PATH, 'mine', REQUESTED_AT);
    const stale = { updatedAt: '2026-11-29T00:00:00.000Z' };
    const { result, rerender } = renderNewInvestigations({
      sections: [section('in-progress', [investigation('mine', { ...stale, inProgress: true })])],
    });
    expect(readStored()).toEqual([{ id: 'mine', requestedAt: REQUESTED_AT, seenRunning: true }]);

    rerender({
      sections: [section('in-progress', []), section('not-rated', [investigation('mine', stale)])],
    });

    expect([...result.current.newInvestigationIds]).toEqual(['mine']);
    // Not rated has no tile to mark.
    expect(result.current.newSeverityCounts).toEqual({ critical: 0, high: 0, medium: 0, low: 0 });
  });

  it('clears it once the user opens the finished investigation', () => {
    markInvestigationRequested(BASE_PATH, 'mine', REQUESTED_AT);
    const sections = [section('critical', [investigation('mine')])];
    const { result, rerender } = renderNewInvestigations({ sections });
    expect(result.current.newInvestigationIds.has('mine')).toBe(true);

    act(() => rerender({ sections, selectedInvestigationId: 'mine' }));

    expect(result.current.newInvestigationIds.size).toBe(0);
    expect(readStored()).toEqual([]);

    // Closing the flyout does not bring the dot back.
    act(() => rerender({ sections, selectedInvestigationId: undefined }));
    expect(result.current.newInvestigationIds.size).toBe(0);
  });

  it('keeps it when the user opens the investigation while it still runs', () => {
    markInvestigationRequested(BASE_PATH, 'mine', REQUESTED_AT);
    const { result, rerender } = renderNewInvestigations({
      sections: [section('in-progress', [investigation('mine', { inProgress: true })])],
      selectedInvestigationId: 'mine',
    });
    expect(readStored()).toHaveLength(1);

    act(() =>
      rerender({ sections: [section('in-progress', []), section('low', [investigation('mine')])] })
    );

    expect([...result.current.newInvestigationIds]).toEqual(['mine']);
  });
});
