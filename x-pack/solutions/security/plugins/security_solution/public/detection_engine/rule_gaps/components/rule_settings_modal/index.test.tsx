/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { gapReasonType } from '@kbn/alerting-plugin/common';
import { TestProviders } from '../../../../common/mock';
import { useKibana } from '../../../../common/lib/kibana';
import { useAppToasts } from '../../../../common/hooks/use_app_toasts';
import { useIsExperimentalFeatureEnabled } from '../../../../common/hooks/use_experimental_features';
import { EXCLUDED_GAP_REASONS_KEY } from '../../../../../common/constants';
import type { GapAutoFillSchedulerResponse } from '../../types';
import { fetchRuleAiSearchStatus, setRuleAiSearchEnabled } from '../../../rule_management/api/api';
import { RuleSettingsModal } from '.';
import * as i18n from '../../translations';
import { useGapAutoFillSchedulerContext } from '../../context/gap_auto_fill_scheduler_context';
import {
  usePatchGapAutoFillScheduler,
  useUpsertGapAutoFillScheduler,
} from '../../api/hooks/use_gap_auto_fill_scheduler';

jest.mock('../../../../common/lib/kibana');
jest.mock('../../../../common/hooks/use_app_toasts');
jest.mock('../../../../common/hooks/use_experimental_features');
jest.mock('../../context/gap_auto_fill_scheduler_context');
jest.mock('../../api/hooks/use_gap_auto_fill_scheduler');
jest.mock('../../../rule_management/api/api', () => ({
  setRuleAiSearchEnabled: jest.fn(),
  fetchRuleAiSearchStatus: jest.fn(),
}));
jest.mock('../gap_auto_fill_logs', () => ({
  GapAutoFillLogsFlyout: jest.fn(() => null),
}));

const mockUseKibana = useKibana as jest.Mock;
const mockUseAppToasts = useAppToasts as jest.Mock;
const mockUseIsExperimentalFeatureEnabled = useIsExperimentalFeatureEnabled as jest.Mock;
const mockUseGapAutoFillSchedulerContext = useGapAutoFillSchedulerContext as jest.Mock;
const mockUseUpsertGapAutoFillScheduler = useUpsertGapAutoFillScheduler as jest.Mock;
const mockUsePatchGapAutoFillScheduler = usePatchGapAutoFillScheduler as jest.Mock;

describe('RuleSettingsModal', () => {
  const onClose = jest.fn();
  const addSuccess = jest.fn();
  const addError = jest.fn();
  const upsertMutateAsync = jest.fn();
  const patchMutateAsync = jest.fn();
  const refetchScheduler = jest.fn();
  const uiSettingsGet = jest.fn();
  const uiSettingsSet = jest.fn();

  const scheduler: GapAutoFillSchedulerResponse = {
    id: 'scheduler-1',
    name: 'default',
    enabled: false,
    gapFillRange: '1h',
    maxBackfills: 50,
    numRetries: 3,
    schedule: { interval: '1h' },
    scope: ['securitySolution'],
    ruleTypes: [{ type: 'query', consumer: 'siem' }],
    excludedReasons: [gapReasonType.RULE_DISABLED],
    createdBy: null,
    updatedBy: null,
    createdAt: '2025-01-01T00:00:00.000Z',
    updatedAt: '2025-01-01T00:00:00.000Z',
  };

  // The modal captures `schedulerSettleCount` at mount and treats the scheduler as stale until
  // it grows, so the mount render gets one count and every later render the next, as a refetch
  // that settled after the open would give; `settledAfterOpen: false` keeps the count as is.
  // A re-mock after the mount (a rerender) only gets the later count.
  const mockSchedulerContext = (
    context: Record<string, unknown>,
    { settledAfterOpen = true }: { settledAfterOpen?: boolean } = {}
  ) => {
    const isMounted = mockUseGapAutoFillSchedulerContext.mock.calls.length > 0;
    mockUseGapAutoFillSchedulerContext.mockReset();
    if (settledAfterOpen && !isMounted) {
      mockUseGapAutoFillSchedulerContext.mockReturnValueOnce({
        ...context,
        schedulerSettleCount: 1,
      });
    }
    mockUseGapAutoFillSchedulerContext.mockReturnValue({
      ...context,
      schedulerSettleCount: settledAfterOpen ? 2 : 1,
    });
  };

  beforeEach(() => {
    jest.clearAllMocks();

    mockUseAppToasts.mockReturnValue({ addSuccess, addError });
    mockUseIsExperimentalFeatureEnabled.mockReturnValue(true);
    mockSchedulerContext({
      canAccessGapAutoFill: true,
      canEditGapAutoFill: true,
      hasEnterpriseLicense: true,
      scheduler,
      isSchedulerLoading: false,
      isSchedulerFetching: false,
      refetchScheduler,
      hasSchedulerFetchError: false,
      hasErrors: false,
      latestErrorTimestamp: undefined,
      totalErrors: 0,
    });

    upsertMutateAsync.mockResolvedValue(undefined);
    patchMutateAsync.mockResolvedValue(undefined);
    uiSettingsGet.mockReturnValue([gapReasonType.RULE_DISABLED]);
    uiSettingsSet.mockResolvedValue(true);

    mockUseUpsertGapAutoFillScheduler.mockReturnValue({
      mutateAsync: upsertMutateAsync,
      isLoading: false,
    });
    mockUsePatchGapAutoFillScheduler.mockReturnValue({
      mutateAsync: patchMutateAsync,
      isLoading: false,
    });

    mockUseKibana.mockReturnValue({
      services: {
        application: { capabilities: { advancedSettings: { save: true } } },
        uiSettings: {
          get: uiSettingsGet,
          set: uiSettingsSet,
        },
      },
    });
  });

  describe('AI search', () => {
    const off = {
      enabled: false,
      first_sync_complete: false,
      first_sync_failed: false,
      sync_in_progress: false,
      failed_rules: [],
    };
    const ready = { ...off, enabled: true, first_sync_complete: true, state: 'ready' as const };
    const renderModal = () =>
      render(<RuleSettingsModal isOpen onClose={onClose} canConfigureAiSearch />, {
        wrapper: TestProviders,
      });

    beforeEach(() => {
      mockUseIsExperimentalFeatureEnabled.mockImplementation(
        (key) => key === 'rulesAiSearchEnabled'
      );
      mockSchedulerContext({ canAccessGapAutoFill: false, canEditGapAutoFill: false });
    });

    it('saves the switch only on Save and leaves hidden gap settings alone', async () => {
      jest.mocked(fetchRuleAiSearchStatus).mockResolvedValue(off);
      renderModal();

      const toggle = screen.getByTestId('ruleAiSearchSwitch');
      await waitFor(() => expect(toggle).toBeEnabled());
      fireEvent.click(toggle);
      expect(setRuleAiSearchEnabled).not.toHaveBeenCalled();
      fireEvent.click(screen.getByTestId('rule-settings-save'));

      await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
      expect(setRuleAiSearchEnabled).toHaveBeenCalledTimes(1);
      expect(setRuleAiSearchEnabled).toHaveBeenCalledWith(true);
      expect(uiSettingsSet).not.toHaveBeenCalled();
    });

    it('lets an admin undo a pending disable after a license change', async () => {
      jest
        .mocked(fetchRuleAiSearchStatus)
        .mockResolvedValue({ ...ready, unavailable_reason: 'license' });
      renderModal();

      expect(await screen.findByTestId('ruleAiSearchSyncNow')).toBeDisabled();
      const toggle = screen.getByTestId('ruleAiSearchSwitch');
      fireEvent.click(toggle);
      expect(toggle).not.toBeChecked();
      fireEvent.click(toggle);
      expect(toggle).toBeChecked();
      expect(setRuleAiSearchEnabled).not.toHaveBeenCalled();
    });

    it('starts a full sync immediately and reads the new status', async () => {
      jest
        .mocked(fetchRuleAiSearchStatus)
        .mockResolvedValueOnce(ready)
        .mockResolvedValue({ ...ready, sync_in_progress: true });
      renderModal();

      fireEvent.click(await screen.findByTestId('ruleAiSearchSyncNow'));
      expect(await screen.findByTestId('ruleAiSearchSyncing')).toBeInTheDocument();
      expect(screen.getByTestId('ruleAiSearchSyncNow')).toBeDisabled();
      expect(setRuleAiSearchEnabled).toHaveBeenCalledTimes(1);
      expect(setRuleAiSearchEnabled).toHaveBeenCalledWith(true);
      expect(onClose).not.toHaveBeenCalled();
    });

    it('reports a status error and disables Save when AI search is the only setting', async () => {
      jest.mocked(fetchRuleAiSearchStatus).mockRejectedValue(new Error('unavailable'));
      renderModal();

      expect(await screen.findByText('Could not load the AI search status.')).toBeInTheDocument();
      expect(screen.getByTestId('rule-settings-save')).toBeDisabled();
    });
  });

  it('updates existing scheduler and advanced setting on save', async () => {
    render(<RuleSettingsModal isOpen={true} onClose={onClose} />, { wrapper: TestProviders });

    expect(fetchRuleAiSearchStatus).not.toHaveBeenCalled();
    expect(screen.queryByTestId('ruleAiSearchSettings')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('rule-settings-save'));

    await waitFor(() => {
      // Only the fields the modal edits are sent; PATCH keeps the stored schedule settings
      expect(patchMutateAsync).toHaveBeenCalledWith({
        enabled: false,
        excluded_reasons: [gapReasonType.RULE_DISABLED],
      });
    });

    expect(patchMutateAsync).toHaveBeenCalledTimes(1);
    expect(upsertMutateAsync).not.toHaveBeenCalled();
    expect(uiSettingsSet).toHaveBeenCalledWith(EXCLUDED_GAP_REASONS_KEY, [
      gapReasonType.RULE_DISABLED,
    ]);
    expect(addSuccess).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('preserves excluded reasons the modal does not edit when saving', async () => {
    mockSchedulerContext({
      canAccessGapAutoFill: true,
      canEditGapAutoFill: true,
      hasEnterpriseLicense: true,
      scheduler: {
        ...scheduler,
        excludedReasons: [
          gapReasonType.RULE_DID_NOT_RUN,
          gapReasonType.RULE_DID_NOT_RUN,
          gapReasonType.RULE_DISABLED,
        ],
      },
      isSchedulerLoading: false,
      isSchedulerFetching: false,
      refetchScheduler,
      hasSchedulerFetchError: false,
      hasErrors: false,
      latestErrorTimestamp: undefined,
      totalErrors: 0,
    });
    uiSettingsGet.mockReturnValue([gapReasonType.RULE_DID_NOT_RUN, gapReasonType.RULE_DISABLED]);

    render(<RuleSettingsModal isOpen={true} onClose={onClose} />, { wrapper: TestProviders });

    // Include gaps from disabled rules: only rule_disabled is removed, duplicates are collapsed
    fireEvent.click(screen.getByTestId('include-disabled-gaps-checkbox'));
    fireEvent.click(screen.getByTestId('rule-settings-save'));

    await waitFor(() => {
      expect(patchMutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({ excluded_reasons: [gapReasonType.RULE_DID_NOT_RUN] })
      );
    });
    expect(uiSettingsSet).toHaveBeenCalledWith(EXCLUDED_GAP_REASONS_KEY, [
      gapReasonType.RULE_DID_NOT_RUN,
    ]);
  });

  it('initialises the checkbox from the scheduler, not the advanced setting, so an unchanged save keeps what the API set', async () => {
    mockSchedulerContext({
      canAccessGapAutoFill: true,
      canEditGapAutoFill: true,
      hasEnterpriseLicense: true,
      scheduler: { ...scheduler, enabled: true, excludedReasons: [] },
      isSchedulerLoading: false,
      isSchedulerFetching: false,
      refetchScheduler,
      hasSchedulerFetchError: false,
      hasErrors: false,
      latestErrorTimestamp: undefined,
      totalErrors: 0,
    });
    uiSettingsGet.mockReturnValue([gapReasonType.RULE_DISABLED]);

    render(<RuleSettingsModal isOpen={true} onClose={onClose} />, { wrapper: TestProviders });

    expect(screen.getByTestId('include-disabled-gaps-checkbox')).toBeChecked();
    fireEvent.click(screen.getByTestId('rule-settings-save'));

    await waitFor(() => {
      expect(patchMutateAsync).toHaveBeenCalledWith({ enabled: true, excluded_reasons: [] });
    });
    // The advanced setting is brought in line with the scheduler rather than the other way round
    expect(uiSettingsSet).toHaveBeenCalledWith(EXCLUDED_GAP_REASONS_KEY, []);
  });

  it('falls back to the advanced setting for the checkbox when no scheduler exists', () => {
    mockSchedulerContext({
      canAccessGapAutoFill: true,
      canEditGapAutoFill: true,
      hasEnterpriseLicense: true,
      scheduler: undefined,
      isSchedulerLoading: false,
      isSchedulerFetching: false,
      refetchScheduler,
      hasSchedulerFetchError: false,
      hasErrors: false,
      latestErrorTimestamp: undefined,
      totalErrors: 0,
    });
    uiSettingsGet.mockReturnValue([]);

    render(<RuleSettingsModal isOpen={true} onClose={onClose} />, { wrapper: TestProviders });

    expect(screen.getByTestId('include-disabled-gaps-checkbox')).toBeChecked();
  });

  it('does not write the scheduler when it could not be fetched', async () => {
    mockSchedulerContext({
      canAccessGapAutoFill: true,
      canEditGapAutoFill: true,
      hasEnterpriseLicense: true,
      scheduler: undefined,
      isSchedulerLoading: false,
      isSchedulerFetching: false,
      refetchScheduler,
      hasSchedulerFetchError: true,
      hasErrors: false,
      latestErrorTimestamp: undefined,
      totalErrors: 0,
    });

    render(<RuleSettingsModal isOpen={true} onClose={onClose} />, { wrapper: TestProviders });

    expect(screen.getByTestId('rule-settings-enable-switch')).toBeDisabled();
    expect(screen.getByTestId('rule-settings-scheduler-unavailable')).toHaveTextContent(
      'Save again once the settings have loaded'
    );
    fireEvent.click(screen.getByTestId('rule-settings-save'));

    await waitFor(() => {
      expect(addSuccess).toHaveBeenCalledTimes(1);
    });
    expect(upsertMutateAsync).not.toHaveBeenCalled();
    expect(patchMutateAsync).not.toHaveBeenCalled();
    expect(uiSettingsSet).toHaveBeenCalledTimes(1);
  });

  it('does not show an error from before the open until the refetch on open has settled', () => {
    mockSchedulerContext(
      {
        canAccessGapAutoFill: true,
        canEditGapAutoFill: true,
        hasEnterpriseLicense: true,
        scheduler: undefined,
        isSchedulerLoading: false,
        isSchedulerFetching: false,
        refetchScheduler,
        hasSchedulerFetchError: true,
        hasErrors: false,
        latestErrorTimestamp: undefined,
        totalErrors: 0,
      },
      { settledAfterOpen: false }
    );

    render(<RuleSettingsModal isOpen={true} onClose={onClose} />, { wrapper: TestProviders });

    expect(screen.queryByTestId('rule-settings-scheduler-unavailable')).not.toBeInTheDocument();
    expect(screen.getByTestId('rule-settings-enable-switch')).toBeDisabled();
  });

  it('does not ask read-only users to save again when the scheduler could not be fetched', () => {
    mockSchedulerContext({
      canAccessGapAutoFill: true,
      canEditGapAutoFill: false,
      hasEnterpriseLicense: true,
      scheduler: undefined,
      isSchedulerLoading: false,
      isSchedulerFetching: false,
      refetchScheduler,
      hasSchedulerFetchError: true,
      hasErrors: false,
      latestErrorTimestamp: undefined,
      totalErrors: 0,
    });

    render(<RuleSettingsModal isOpen={true} onClose={onClose} />, { wrapper: TestProviders });

    const callout = screen.getByTestId('rule-settings-scheduler-unavailable');
    expect(callout).not.toHaveTextContent('Save again');
    expect(callout).toHaveTextContent('A user who can edit automatic gap filling');
  });

  it('shows only the unavailable title to users who can save nothing in the modal', () => {
    mockSchedulerContext({
      canAccessGapAutoFill: true,
      canEditGapAutoFill: false,
      hasEnterpriseLicense: true,
      scheduler: undefined,
      isSchedulerLoading: false,
      isSchedulerFetching: false,
      refetchScheduler,
      hasSchedulerFetchError: true,
      hasErrors: false,
      latestErrorTimestamp: undefined,
      totalErrors: 0,
    });
    mockUseKibana.mockReturnValue({
      services: {
        application: { capabilities: { advancedSettings: { save: false } } },
        uiSettings: { get: uiSettingsGet, set: uiSettingsSet },
      },
    });

    render(<RuleSettingsModal isOpen={true} onClose={onClose} />, { wrapper: TestProviders });

    const callout = screen.getByTestId('rule-settings-scheduler-unavailable');
    expect(callout).toHaveTextContent('Automatic gap filling settings could not be loaded');
    expect(callout).not.toHaveTextContent('save');
    expect(screen.getByTestId('rule-settings-save')).toBeDisabled();
  });

  it('creates scheduler when enabled is turned on and no scheduler exists', async () => {
    mockSchedulerContext({
      canAccessGapAutoFill: true,
      canEditGapAutoFill: true,
      hasEnterpriseLicense: true,
      scheduler: undefined,
      isSchedulerLoading: false,
      isSchedulerFetching: false,
      refetchScheduler,
      hasSchedulerFetchError: false,
      hasErrors: false,
      latestErrorTimestamp: undefined,
      totalErrors: 0,
    });
    mockUseIsExperimentalFeatureEnabled.mockReturnValue(false);
    mockUseKibana.mockReturnValue({
      services: {
        application: { capabilities: { advancedSettings: { save: false } } },
        uiSettings: {
          get: uiSettingsGet,
          set: uiSettingsSet,
        },
      },
    });

    patchMutateAsync.mockRejectedValueOnce(
      Object.assign(new Error('not found'), {
        name: 'HttpFetchError',
        request: {},
        response: { status: 404 },
      })
    );

    render(<RuleSettingsModal isOpen={true} onClose={onClose} />, { wrapper: TestProviders });

    fireEvent.click(screen.getByTestId('rule-settings-enable-switch'));
    fireEvent.click(screen.getByTestId('rule-settings-save'));

    await waitFor(() => {
      expect(upsertMutateAsync).toHaveBeenCalledWith({
        enabled: true,
        excluded_reasons: [gapReasonType.RULE_DISABLED],
      });
    });

    // The create is attempted only once a PATCH has confirmed that no scheduler exists
    expect(patchMutateAsync).toHaveBeenCalledWith({
      enabled: true,
      excluded_reasons: [gapReasonType.RULE_DISABLED],
    });
    expect(upsertMutateAsync).toHaveBeenCalledTimes(1);
    expect(uiSettingsSet).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('does not replace a scheduler created through the API since the modal last saw none', async () => {
    mockSchedulerContext({
      canAccessGapAutoFill: true,
      canEditGapAutoFill: true,
      hasEnterpriseLicense: true,
      scheduler: undefined,
      isSchedulerLoading: false,
      isSchedulerFetching: false,
      refetchScheduler,
      hasSchedulerFetchError: false,
      hasErrors: false,
      latestErrorTimestamp: undefined,
      totalErrors: 0,
    });

    render(<RuleSettingsModal isOpen={true} onClose={onClose} />, { wrapper: TestProviders });

    fireEvent.click(screen.getByTestId('rule-settings-enable-switch'));
    fireEvent.click(screen.getByTestId('rule-settings-save'));

    // The PATCH succeeds against the scheduler that now exists, so no PUT may follow
    await waitFor(() => {
      expect(patchMutateAsync).toHaveBeenCalledWith({
        enabled: true,
        excluded_reasons: [gapReasonType.RULE_DISABLED],
      });
    });
    expect(upsertMutateAsync).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('fetches the scheduler again on open and keeps Save disabled until that fetch returns', () => {
    mockSchedulerContext(
      {
        canAccessGapAutoFill: true,
        canEditGapAutoFill: true,
        hasEnterpriseLicense: true,
        scheduler: { ...scheduler, enabled: true },
        isSchedulerLoading: false,
        isSchedulerFetching: true,
        refetchScheduler,
        hasSchedulerFetchError: false,
        hasErrors: false,
        latestErrorTimestamp: undefined,
        totalErrors: 0,
      },
      { settledAfterOpen: false }
    );
    const { rerender } = render(<RuleSettingsModal isOpen={true} onClose={onClose} />, {
      wrapper: TestProviders,
    });

    expect(refetchScheduler).toHaveBeenCalledTimes(1);
    // The page-level query never refetches by itself, so the state shown now may be stale
    expect(screen.getByTestId('rule-settings-enable-switch')).toBeDisabled();
    expect(screen.getByTestId('rule-settings-save')).toBeDisabled();

    mockSchedulerContext({
      canAccessGapAutoFill: true,
      canEditGapAutoFill: true,
      hasEnterpriseLicense: true,
      scheduler: { ...scheduler, enabled: true },
      isSchedulerLoading: false,
      isSchedulerFetching: false,
      refetchScheduler,
      hasSchedulerFetchError: false,
      hasErrors: false,
      latestErrorTimestamp: undefined,
      totalErrors: 0,
    });
    rerender(<RuleSettingsModal isOpen={true} onClose={onClose} />);
    expect(refetchScheduler).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('rule-settings-enable-switch')).toBeEnabled();
    expect(screen.getByTestId('rule-settings-save')).toBeEnabled();
  });

  it('keeps the switch and Save disabled while the state shown settled before the open, even when nothing is fetching', () => {
    mockSchedulerContext(
      {
        canAccessGapAutoFill: true,
        canEditGapAutoFill: true,
        hasEnterpriseLicense: true,
        scheduler: { ...scheduler, enabled: true },
        isSchedulerLoading: false,
        isSchedulerFetching: false,
        refetchScheduler,
        hasSchedulerFetchError: false,
        hasErrors: false,
        latestErrorTimestamp: undefined,
        totalErrors: 0,
      },
      { settledAfterOpen: false }
    );
    render(<RuleSettingsModal isOpen={true} onClose={onClose} />, { wrapper: TestProviders });

    expect(screen.getByTestId('rule-settings-enable-switch')).toBeDisabled();
    expect(screen.getByTestId('rule-settings-save')).toBeDisabled();
    // The checkbox is set from the scheduler once it arrives, so an edit before that would be lost
    expect(screen.getByTestId('include-disabled-gaps-checkbox')).toBeDisabled();
  });

  it('shows the switch off and writes no scheduler once the scheduler was deleted through the API', async () => {
    mockSchedulerContext({
      canAccessGapAutoFill: true,
      canEditGapAutoFill: true,
      hasEnterpriseLicense: true,
      scheduler: { ...scheduler, enabled: true },
      isSchedulerLoading: false,
      isSchedulerFetching: false,
      refetchScheduler,
      hasSchedulerFetchError: false,
      hasErrors: false,
      latestErrorTimestamp: undefined,
      totalErrors: 0,
    });
    const { rerender } = render(<RuleSettingsModal isOpen={true} onClose={onClose} />, {
      wrapper: TestProviders,
    });
    expect(screen.getByTestId('rule-settings-enable-switch')).toBeChecked();

    // The refetch on open finds it deleted: the context drops it and the switch must follow
    mockSchedulerContext({
      canAccessGapAutoFill: true,
      canEditGapAutoFill: true,
      hasEnterpriseLicense: true,
      scheduler: undefined,
      isSchedulerLoading: false,
      isSchedulerFetching: false,
      refetchScheduler,
      hasSchedulerFetchError: false,
      hasErrors: false,
      latestErrorTimestamp: undefined,
      totalErrors: 0,
    });
    rerender(<RuleSettingsModal isOpen={true} onClose={onClose} />);
    expect(screen.getByTestId('rule-settings-enable-switch')).not.toBeChecked();

    // An unchanged Save must not recreate the deleted scheduler
    fireEvent.click(screen.getByTestId('rule-settings-save'));
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
    expect(patchMutateAsync).not.toHaveBeenCalled();
    expect(upsertMutateAsync).not.toHaveBeenCalled();
  });

  it('does not create scheduler when no scheduler exists and auto-fill stays disabled', async () => {
    mockSchedulerContext({
      canAccessGapAutoFill: true,
      canEditGapAutoFill: true,
      hasEnterpriseLicense: true,
      scheduler: undefined,
      isSchedulerLoading: false,
      isSchedulerFetching: false,
      refetchScheduler,
      hasSchedulerFetchError: false,
      hasErrors: false,
      latestErrorTimestamp: undefined,
      totalErrors: 0,
    });
    mockUseIsExperimentalFeatureEnabled.mockReturnValue(false);
    mockUseKibana.mockReturnValue({
      services: {
        application: { capabilities: { advancedSettings: { save: false } } },
        uiSettings: {
          get: uiSettingsGet,
          set: uiSettingsSet,
        },
      },
    });

    render(<RuleSettingsModal isOpen={true} onClose={onClose} />, { wrapper: TestProviders });

    fireEvent.click(screen.getByTestId('rule-settings-save'));

    await waitFor(() => {
      expect(addSuccess).toHaveBeenCalledTimes(1);
    });

    expect(upsertMutateAsync).not.toHaveBeenCalled();
    expect(patchMutateAsync).not.toHaveBeenCalled();
    expect(uiSettingsSet).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('recreates the scheduler when the save finds it deleted since it was fetched and the switch is on', async () => {
    mockSchedulerContext({
      canAccessGapAutoFill: true,
      canEditGapAutoFill: true,
      hasEnterpriseLicense: true,
      scheduler: { ...scheduler, enabled: true },
      isSchedulerLoading: false,
      isSchedulerFetching: false,
      refetchScheduler,
      hasSchedulerFetchError: false,
      hasErrors: false,
      latestErrorTimestamp: undefined,
      totalErrors: 0,
    });
    patchMutateAsync.mockRejectedValueOnce(
      Object.assign(new Error('not found'), {
        name: 'HttpFetchError',
        request: {},
        response: { status: 404 },
      })
    );

    render(<RuleSettingsModal isOpen={true} onClose={onClose} />, { wrapper: TestProviders });

    fireEvent.click(screen.getByTestId('rule-settings-save'));

    await waitFor(() => {
      expect(upsertMutateAsync).toHaveBeenCalledWith({
        enabled: true,
        excluded_reasons: [gapReasonType.RULE_DISABLED],
      });
    });
    expect(addError).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('treats a disable that finds the scheduler already deleted as done', async () => {
    patchMutateAsync.mockRejectedValueOnce(
      Object.assign(new Error('not found'), {
        name: 'HttpFetchError',
        request: {},
        response: { status: 404 },
      })
    );

    render(<RuleSettingsModal isOpen={true} onClose={onClose} />, { wrapper: TestProviders });

    // The fixture scheduler is disabled, so the switch is off
    fireEvent.click(screen.getByTestId('rule-settings-save'));

    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
    expect(upsertMutateAsync).not.toHaveBeenCalled();
    expect(addError).not.toHaveBeenCalled();
  });

  it('saves once when Save is clicked again while the save is in flight', async () => {
    let finishPatch: () => void = () => {};
    patchMutateAsync.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finishPatch = resolve;
      })
    );

    render(<RuleSettingsModal isOpen={true} onClose={onClose} />, { wrapper: TestProviders });

    fireEvent.click(screen.getByTestId('rule-settings-save'));
    await waitFor(() => {
      expect(screen.getByTestId('rule-settings-save')).toBeDisabled();
    });
    fireEvent.click(screen.getByTestId('rule-settings-save'));
    finishPatch();

    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
    expect(patchMutateAsync).toHaveBeenCalledTimes(1);
    expect(uiSettingsSet).toHaveBeenCalledTimes(1);
    expect(addSuccess).toHaveBeenCalledTimes(1);
  });

  it('disables Cancel while the save is in flight', async () => {
    let finishPatch: () => void = () => {};
    patchMutateAsync.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finishPatch = resolve;
      })
    );

    render(<RuleSettingsModal isOpen={true} onClose={onClose} />, { wrapper: TestProviders });

    fireEvent.click(screen.getByTestId('rule-settings-save'));
    await waitFor(() => {
      expect(screen.getByTestId('rule-settings-cancel')).toBeDisabled();
    });
    fireEvent.click(screen.getByTestId('rule-settings-cancel'));
    expect(onClose).not.toHaveBeenCalled();
    finishPatch();

    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it('ignores the logs link while the save is in flight', async () => {
    let finishPatch: () => void = () => {};
    patchMutateAsync.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finishPatch = resolve;
      })
    );

    render(<RuleSettingsModal isOpen={true} onClose={onClose} />, { wrapper: TestProviders });

    fireEvent.click(screen.getByTestId('rule-settings-save'));
    await waitFor(() => {
      expect(screen.getByTestId('rule-settings-cancel')).toBeDisabled();
    });
    fireEvent.click(screen.getByTestId('gap-fill-scheduler-logs-link'));
    expect(screen.getByTestId('rule-settings-modal')).toBeInTheDocument();
    finishPatch();

    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it('shows error toast and does not close when scheduler update fails', async () => {
    patchMutateAsync.mockRejectedValueOnce(new Error('update failed'));

    render(<RuleSettingsModal isOpen={true} onClose={onClose} />, { wrapper: TestProviders });

    fireEvent.click(screen.getByTestId('rule-settings-save'));

    await waitFor(() => {
      expect(addError).toHaveBeenCalledWith(expect.any(Error), {
        title: i18n.RULE_SETTINGS_TOAST_TITLE,
      });
    });

    expect(addSuccess).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('disables switch and save when user cannot edit auto-fill', () => {
    mockSchedulerContext({
      canAccessGapAutoFill: true,
      canEditGapAutoFill: false,
      hasEnterpriseLicense: true,
      scheduler,
      isSchedulerLoading: false,
      isSchedulerFetching: false,
      refetchScheduler,
      hasSchedulerFetchError: false,
      hasErrors: false,
      latestErrorTimestamp: undefined,
      totalErrors: 0,
    });
    mockUseIsExperimentalFeatureEnabled.mockReturnValue(false);
    mockUseKibana.mockReturnValue({
      services: {
        application: { capabilities: { advancedSettings: { save: false } } },
        uiSettings: {
          get: uiSettingsGet,
          set: uiSettingsSet,
        },
      },
    });

    render(<RuleSettingsModal isOpen={true} onClose={onClose} />, { wrapper: TestProviders });

    expect(screen.getByTestId('rule-settings-enable-switch')).toBeDisabled();
    expect(screen.getByTestId('rule-settings-save')).toBeDisabled();
  });

  it('renders modal with gap scope section when only gapReasonDetectionEnabled is true', () => {
    mockSchedulerContext({
      canAccessGapAutoFill: false,
      canEditGapAutoFill: false,
      hasEnterpriseLicense: false,
      scheduler: undefined,
      isSchedulerLoading: false,
      isSchedulerFetching: false,
      refetchScheduler,
      hasSchedulerFetchError: false,
      hasErrors: false,
      latestErrorTimestamp: undefined,
      totalErrors: 0,
    });
    mockUseIsExperimentalFeatureEnabled.mockReturnValue(true);

    render(<RuleSettingsModal isOpen={true} onClose={onClose} />, { wrapper: TestProviders });

    expect(screen.getByTestId('rule-settings-modal')).toBeInTheDocument();
    expect(screen.getByTestId('include-disabled-gaps-checkbox')).toBeInTheDocument();
    expect(screen.queryByTestId('rule-settings-enable-switch')).not.toBeInTheDocument();
  });

  it('shows description without auto-fill text when canAccessGapAutoFill is false', () => {
    mockSchedulerContext({
      canAccessGapAutoFill: false,
      canEditGapAutoFill: false,
      hasEnterpriseLicense: false,
      scheduler: undefined,
      isSchedulerLoading: false,
      isSchedulerFetching: false,
      refetchScheduler,
      hasSchedulerFetchError: false,
      hasErrors: false,
      latestErrorTimestamp: undefined,
      totalErrors: 0,
    });
    mockUseIsExperimentalFeatureEnabled.mockReturnValue(true);

    render(<RuleSettingsModal isOpen={true} onClose={onClose} />, { wrapper: TestProviders });

    expect(
      screen.getByText('Define what counts as a gap in your rule monitoring.')
    ).toBeInTheDocument();
    expect(screen.queryByText(/automatic gap filling/)).not.toBeInTheDocument();
  });

  it('shows description with auto-fill text when canAccessGapAutoFill is true', () => {
    render(<RuleSettingsModal isOpen={true} onClose={onClose} />, { wrapper: TestProviders });

    expect(
      screen.getByText(
        'Define what counts as a gap in your rule monitoring and what will be included in automatic gap filling.'
      )
    ).toBeInTheDocument();
  });

  it('disables gap-scope checkbox when advanced settings save is not allowed', () => {
    mockSchedulerContext({
      canAccessGapAutoFill: false,
      canEditGapAutoFill: false,
      hasEnterpriseLicense: true,
      scheduler: undefined,
      isSchedulerLoading: false,
      isSchedulerFetching: false,
      refetchScheduler,
      hasSchedulerFetchError: false,
      hasErrors: false,
      latestErrorTimestamp: undefined,
      totalErrors: 0,
    });
    mockUseIsExperimentalFeatureEnabled.mockReturnValue(true);
    mockUseKibana.mockReturnValue({
      services: {
        application: { capabilities: { advancedSettings: { save: false } } },
        uiSettings: {
          get: uiSettingsGet,
          set: uiSettingsSet,
        },
      },
    });

    render(<RuleSettingsModal isOpen={true} onClose={onClose} />, { wrapper: TestProviders });

    expect(screen.getByTestId('include-disabled-gaps-checkbox')).toBeDisabled();
    expect(screen.getByTestId('rule-settings-save')).toBeDisabled();
  });
});
