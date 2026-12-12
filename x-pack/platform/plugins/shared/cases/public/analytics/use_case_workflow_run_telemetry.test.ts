/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { OBSERVABILITY_OWNER } from '../../common/constants';
import {
  ATTACHMENT_WORKFLOW_ORIGIN_TYPE,
  ATTACHMENTS_WORKFLOW_ORIGIN_TYPE,
  CASE_WORKFLOW_ORIGIN_TYPE,
  OBSERVABLE_WORKFLOW_ORIGIN_TYPE,
  OBSERVABLES_WORKFLOW_ORIGIN_TYPE,
} from '../../common/types/domain/user_action/workflow/constants';
import type { CaseWorkflowRunOrigin } from '../../common/types/api';
import { useCasesContext } from '../components/cases_context/use_cases_context';
import {
  CASES_LIST_WORKFLOW_RUN_TELEMETRY_ORIGIN,
  getCaseWorkflowRunTelemetry,
  getCasesListWorkflowRunTelemetry,
  useCasesListWorkflowRunTelemetry,
  useCaseWorkflowRunTelemetry,
} from './use_case_workflow_run_telemetry';

vi.mock('../components/cases_context/use_cases_context', () => {
  const mockedModule = {
    useCasesContext: vi.fn(),
  };
  return { ...mockedModule, default: mockedModule };
});

describe('getCaseWorkflowRunTelemetry', () => {
  it.each<
    [string, CaseWorkflowRunOrigin, { origin: string; itemCount: number; attachmentType?: string }]
  >([
    [
      'a case',
      { type: CASE_WORKFLOW_ORIGIN_TYPE, caseId: 'case-1' },
      { origin: CASE_WORKFLOW_ORIGIN_TYPE, itemCount: 1 },
    ],
    [
      'a single observable',
      { type: OBSERVABLE_WORKFLOW_ORIGIN_TYPE, caseId: 'case-1', observableId: 'obs-1' },
      { origin: OBSERVABLE_WORKFLOW_ORIGIN_TYPE, itemCount: 1 },
    ],
    [
      'an observable selection',
      { type: OBSERVABLES_WORKFLOW_ORIGIN_TYPE, caseId: 'case-1', observableIds: ['o-1', 'o-2'] },
      { origin: OBSERVABLES_WORKFLOW_ORIGIN_TYPE, itemCount: 2 },
    ],
    [
      'a single attachment',
      {
        type: ATTACHMENT_WORKFLOW_ORIGIN_TYPE,
        caseId: 'case-1',
        attachmentType: 'security.alert',
        attachmentId: 'alert-1',
      },
      { origin: ATTACHMENT_WORKFLOW_ORIGIN_TYPE, attachmentType: 'security.alert', itemCount: 1 },
    ],
    [
      'an attachment selection',
      {
        type: ATTACHMENTS_WORKFLOW_ORIGIN_TYPE,
        caseId: 'case-1',
        attachmentType: 'security.event',
        attachmentIds: ['event-1', 'event-2', 'event-3'],
      },
      { origin: ATTACHMENTS_WORKFLOW_ORIGIN_TYPE, attachmentType: 'security.event', itemCount: 3 },
    ],
  ])('maps a run from %s', (_label, origin, expected) => {
    expect(getCaseWorkflowRunTelemetry(origin)).toEqual(expected);
  });
});

describe('getCasesListWorkflowRunTelemetry', () => {
  it('reports a cases-list run over the selected cases', () => {
    expect(getCasesListWorkflowRunTelemetry(4)).toEqual({
      origin: CASES_LIST_WORKFLOW_RUN_TELEMETRY_ORIGIN,
      itemCount: 4,
    });
  });
});

describe('useCaseWorkflowRunTelemetry', () => {
  it('adds the registered owner from the cases context', () => {
    vi.mocked(useCasesContext).mockReturnValue({
      owner: [OBSERVABILITY_OWNER],
    } as ReturnType<typeof useCasesContext>);

    const { result } = renderHook(() =>
      useCaseWorkflowRunTelemetry({ type: CASE_WORKFLOW_ORIGIN_TYPE, caseId: 'case-1' })
    );

    expect(result.current).toEqual({
      origin: CASE_WORKFLOW_ORIGIN_TYPE,
      itemCount: 1,
      owner: OBSERVABILITY_OWNER,
    });
  });

  it('reports an unknown owner when the context owner is not registered', () => {
    vi.mocked(useCasesContext).mockReturnValue({
      owner: ['not-a-solution'],
    } as ReturnType<typeof useCasesContext>);

    const { result } = renderHook(() => useCasesListWorkflowRunTelemetry(2));

    expect(result.current.owner).toBe('unknown');
  });
});
