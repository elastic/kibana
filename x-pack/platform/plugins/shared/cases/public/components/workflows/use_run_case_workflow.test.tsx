/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import type { WorkflowListItemDto } from '@kbn/workflows';
import {
  createCaseWorkflowComparator,
  createCaseWorkflowFilter,
  useAreWorkflowsAvailableForCases,
  useCaseWorkflowFilters,
  useRunCaseWorkflow,
} from './use_run_case_workflow';
import { CASE_WORKFLOW_ORIGIN_TYPE } from '../../../common/types/domain/user_action/workflow/constants';
import {
  CaseCreatedTriggerId,
  CaseUpdatedTriggerId,
  ExtendedFieldsUpdatedTriggerId,
} from '../../../common/workflows/triggers';
import { basicCase } from '../../containers/mock';

// ---- module mocks ----

vi.mock('../../common/lib/kibana');
vi.mock('../cases_context/use_cases_context');
vi.mock('./use_cases_workflow_executor', () => {
  const mockedModule = {
    useCasesWorkflowExecutor: vi.fn().mockReturnValue(vi.fn()),
  };
  return { ...mockedModule, default: mockedModule };
});
vi.mock('../../containers/configure/use_get_case_configuration');

const mockUseWorkflowsCapabilities = vi.fn();
const mockUseWorkflowsUIEnabledSetting = vi.fn();

vi.mock('@kbn/workflows-ui', () => {
  const mockedModule = {
    useWorkflowsCapabilities: () => mockUseWorkflowsCapabilities(),
    useWorkflowsUIEnabledSetting: () => mockUseWorkflowsUIEnabledSetting(),
  };
  return { ...mockedModule, default: mockedModule };
});

// ---- helpers ----

const { useCasesContext } = await vi.importMock('../cases_context/use_cases_context');
const { useCasesConfig } = await vi.importMock('../../common/lib/kibana');
const { useGetCaseConfiguration } = await vi.importMock(
  '../../containers/configure/use_get_case_configuration'
);

const setupMocks = ({
  permissionsUpdate = true,
  runWorkflowsEnabled = true,
  workflowsUIEnabled = true,
  canExecuteWorkflow = true,
  canReadWorkflow = true,
  workflowTags = [] as string[],
  isConfigurationFetched = true,
  isConfigurationError = false,
}: {
  permissionsUpdate?: boolean;
  runWorkflowsEnabled?: boolean;
  workflowsUIEnabled?: boolean;
  canExecuteWorkflow?: boolean;
  canReadWorkflow?: boolean;
  workflowTags?: string[];
  isConfigurationFetched?: boolean;
  isConfigurationError?: boolean;
} = {}) => {
  useCasesContext.mockReturnValue({
    owner: ['securitySolution'],
    permissions: { update: permissionsUpdate },
  });
  useCasesConfig.mockReturnValue({ runWorkflowsEnabled });
  mockUseWorkflowsCapabilities.mockReturnValue({ canExecuteWorkflow, canReadWorkflow });
  mockUseWorkflowsUIEnabledSetting.mockReturnValue(workflowsUIEnabled);
  useGetCaseConfiguration.mockReturnValue({
    data: { workflowTags },
    isFetched: isConfigurationFetched,
    isError: isConfigurationError,
  });
};

const makeTaggedWorkflow = (id: string, tags: string[]): WorkflowListItemDto =>
  ({
    id,
    name: id,
    enabled: true,
    valid: true,
    tags,
    definition: { tags },
  } as unknown as WorkflowListItemDto);

// ---- tests ----

describe('useRunCaseWorkflow', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupMocks();
  });

  const renderHookWithDefaults = () =>
    renderHook(() => useRunCaseWorkflow({ caseData: basicCase }));

  describe('canRunWorkflow gate', () => {
    it('returns canRunWorkflow=true when all conditions are met', () => {
      const { result } = renderHookWithDefaults();
      expect(result.current.canRunWorkflow).toBe(true);
    });

    it('is false when case update permission is missing', () => {
      setupMocks({ permissionsUpdate: false });
      const { result } = renderHookWithDefaults();
      expect(result.current.canRunWorkflow).toBe(false);
    });

    it('is false when the runWorkflows feature flag is off', () => {
      setupMocks({ runWorkflowsEnabled: false });
      const { result } = renderHookWithDefaults();
      expect(result.current.canRunWorkflow).toBe(false);
    });

    it('is false when the Workflows UI setting is disabled', () => {
      setupMocks({ workflowsUIEnabled: false });
      const { result } = renderHookWithDefaults();
      expect(result.current.canRunWorkflow).toBe(false);
    });

    it('is false when the user lacks workflow execute capability', () => {
      setupMocks({ canExecuteWorkflow: false });
      const { result } = renderHookWithDefaults();
      expect(result.current.canRunWorkflow).toBe(false);
    });
  });

  describe('modal state', () => {
    it('starts with the modal closed', () => {
      const { result } = renderHookWithDefaults();
      expect(result.current.isModalOpen).toBe(false);
    });

    it('opens the modal via openModal', () => {
      const { result } = renderHookWithDefaults();
      act(() => result.current.openModal());
      expect(result.current.isModalOpen).toBe(true);
    });

    it('closes the modal via closeModal', () => {
      const { result } = renderHookWithDefaults();
      act(() => result.current.openModal());
      act(() => result.current.closeModal());
      expect(result.current.isModalOpen).toBe(false);
    });
  });

  describe('inputs', () => {
    it('does not inject event.caseIds because the server owns that field', () => {
      const { result } = renderHookWithDefaults();

      expect(result.current.inputs).toEqual({});
    });
  });

  describe('origin', () => {
    it('uses the CASE_WORKFLOW_ORIGIN_TYPE for the case-level origin', async () => {
      const { useCasesWorkflowExecutor } = await vi.importMock('./use_cases_workflow_executor');
      renderHookWithDefaults();
      expect(useCasesWorkflowExecutor).toHaveBeenCalledWith(
        expect.objectContaining({
          origin: { type: CASE_WORKFLOW_ORIGIN_TYPE, caseId: basicCase.id },
        })
      );
    });

    it('reports the case-level origin over one case with the owner', () => {
      const { result } = renderHookWithDefaults();
      expect(result.current.telemetry).toEqual({
        origin: CASE_WORKFLOW_ORIGIN_TYPE,
        itemCount: 1,
        owner: 'securitySolution',
      });
    });
  });
});

describe('useCaseWorkflowFilters', () => {
  const triage = makeTaggedWorkflow('triage-wf', ['soc-triage']);
  const untagged = makeTaggedWorkflow('untagged-wf', []);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('keeps only workflows with a configured tag once the configuration is fetched', () => {
    setupMocks({ workflowTags: ['soc-triage'] });
    const { result } = renderHook(() => useCaseWorkflowFilters());

    expect([triage, untagged].filter(result.current.filterWorkflow)).toEqual([triage]);
  });

  it('keeps every workflow when no tags are configured', () => {
    setupMocks({ workflowTags: [] });
    const { result } = renderHook(() => useCaseWorkflowFilters());

    expect([triage, untagged].filter(result.current.filterWorkflow)).toEqual([triage, untagged]);
  });

  it('rejects every workflow while the configuration has not been fetched', () => {
    setupMocks({ workflowTags: [], isConfigurationFetched: false });
    const { result } = renderHook(() => useCaseWorkflowFilters());

    expect([triage, untagged].filter(result.current.filterWorkflow)).toEqual([]);
  });

  it('rejects every workflow when the configuration fails to load', () => {
    setupMocks({ workflowTags: [], isConfigurationError: true });
    const { result } = renderHook(() => useCaseWorkflowFilters());

    expect([triage, untagged].filter(result.current.filterWorkflow)).toEqual([]);
  });

  it('ranks workflows with a configured tag first', () => {
    setupMocks({ workflowTags: ['soc-triage'] });
    const { result } = renderHook(() => useCaseWorkflowFilters());

    expect([untagged, triage].sort(result.current.sortWorkflow)).toEqual([triage, untagged]);
  });
});

describe('useAreWorkflowsAvailableForCases', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('is true when workflows are enabled for Cases and readable', () => {
    setupMocks();
    const { result } = renderHook(() => useAreWorkflowsAvailableForCases());

    expect(result.current).toBe(true);
  });

  it.each([
    ['the runWorkflows feature flag is off', { runWorkflowsEnabled: false }],
    ['the Workflows UI setting is disabled', { workflowsUIEnabled: false }],
    ['the user lacks workflow read capability', { canReadWorkflow: false }],
  ])('is false when %s', (_, overrides) => {
    setupMocks(overrides);
    const { result } = renderHook(() => useAreWorkflowsAvailableForCases());

    expect(result.current).toBe(false);
  });

  it('does not depend on case update permission or workflow execute capability', () => {
    setupMocks({ permissionsUpdate: false, canExecuteWorkflow: false });
    const { result } = renderHook(() => useAreWorkflowsAvailableForCases());

    expect(result.current).toBe(true);
  });
});

// ---- createCaseWorkflowFilter ----

describe('createCaseWorkflowFilter', () => {
  const makeWorkflow = (tags: string[] = []): WorkflowListItemDto =>
    ({
      id: 'wf-1',
      name: 'Test',
      enabled: true,
      valid: true,
      definition: { tags },
    } as unknown as WorkflowListItemDto);

  it('passes all workflows when the configured tag list is empty', () => {
    const filter = createCaseWorkflowFilter([]);
    expect(filter(makeWorkflow(['security', 'cases']))).toBe(true);
    expect(filter(makeWorkflow([]))).toBe(true);
  });

  it('allows workflows that carry at least one configured tag', () => {
    const filter = createCaseWorkflowFilter(['cases', 'triage']);
    expect(filter(makeWorkflow(['cases']))).toBe(true);
    expect(filter(makeWorkflow(['triage', 'other']))).toBe(true);
  });

  it('blocks workflows that carry none of the configured tags', () => {
    const filter = createCaseWorkflowFilter(['cases']);
    expect(filter(makeWorkflow(['security', 'other']))).toBe(false);
    expect(filter(makeWorkflow([]))).toBe(false);
  });

  it('prefers the top-level indexed tags over the YAML definition tags', () => {
    const filter = createCaseWorkflowFilter(['cases']);
    const workflow = {
      ...makeWorkflow(['cases']),
      tags: ['security'],
    } as WorkflowListItemDto;

    expect(filter(workflow)).toBe(false);
  });
});

// ---- createCaseWorkflowComparator ----

describe('createCaseWorkflowComparator', () => {
  const makeWorkflow = (
    id: string,
    tags: string[] = [],
    triggerTypes: string[] = []
  ): WorkflowListItemDto =>
    ({
      id,
      name: id,
      enabled: true,
      valid: true,
      definition: {
        tags,
        triggers: triggerTypes.map((type) => ({ type })),
      },
    } as unknown as WorkflowListItemDto);

  it('sorts workflows with a configured tag before those without', () => {
    const compare = createCaseWorkflowComparator(['cases']);
    const tagged = makeWorkflow('tagged', ['cases']);
    const untagged = makeWorkflow('untagged', ['security']);
    expect(compare(tagged, untagged)).toBeLessThan(0);
    expect(compare(untagged, tagged)).toBeGreaterThan(0);
  });

  it('sorts case-trigger workflows before plain workflows when no tags are configured', () => {
    const compare = createCaseWorkflowComparator([]);
    const caseTrigger = makeWorkflow('case-wf', [], [CaseCreatedTriggerId]);
    const plain = makeWorkflow('plain-wf', [], ['manual']);
    expect(compare(caseTrigger, plain)).toBeLessThan(0);
    expect(compare(plain, caseTrigger)).toBeGreaterThan(0);
  });

  it('sorts extended-fields-trigger workflows before plain workflows', () => {
    const compare = createCaseWorkflowComparator([]);
    const caseTrigger = makeWorkflow('case-wf', [], [ExtendedFieldsUpdatedTriggerId]);
    const plain = makeWorkflow('plain-wf', [], ['manual']);

    expect(compare(caseTrigger, plain)).toBeLessThan(0);
    expect(compare(plain, caseTrigger)).toBeGreaterThan(0);
  });

  it('tagged workflows rank above case-trigger workflows', () => {
    const compare = createCaseWorkflowComparator(['cases']);
    const tagged = makeWorkflow('tagged', ['cases'], ['manual']);
    const caseTrigger = makeWorkflow('case-wf', [], [CaseUpdatedTriggerId]);
    expect(compare(tagged, caseTrigger)).toBeLessThan(0);
  });

  it('returns 0 for two workflows with equal rank', () => {
    const compare = createCaseWorkflowComparator([]);
    const a = makeWorkflow('a', [], ['manual']);
    const b = makeWorkflow('b', [], ['manual']);
    expect(compare(a, b)).toBe(0);
  });
});
