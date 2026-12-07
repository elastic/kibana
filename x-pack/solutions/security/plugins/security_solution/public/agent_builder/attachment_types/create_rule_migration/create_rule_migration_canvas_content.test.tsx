/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, waitFor } from '@testing-library/react';
import { ActionButtonType } from '@kbn/agent-builder-browser/attachments';
import { TestProviders } from '../../../common/mock/test_providers';
import { useKibana } from '../../../common/lib/kibana/kibana_react';
import { SiemMigrationTaskStatus } from '../../../../common/siem_migrations/constants';
import { getRuleMigrationStatsMock } from '../../../siem_migrations/rules/__mocks__/migration_rule_stats';
import { getRuleMigrationStats } from '../../../siem_migrations/rules/api';
import { useRuleMigrationDataInput } from '../../../siem_migrations/rules/components/data_input_flyout';
import { CreateRuleMigrationCanvasContent } from './create_rule_migration_canvas_content';

jest.mock('../../../common/lib/kibana/kibana_react');
jest.mock('../../../siem_migrations/rules/api', () => ({ getRuleMigrationStats: jest.fn() }));
jest.mock('../../../siem_migrations/rules/components/data_input_flyout', () => ({
  useRuleMigrationDataInput: jest.fn(),
  RuleMigrationDataInputBody: () => <div data-test-subj="wizardBody" />,
}));
jest.mock('../../../siem_migrations/rules/pages/missing_privileges_callout', () => ({
  MissingPrivilegesCallOut: () => null,
}));

const mockUseRuleMigrationDataInput = useRuleMigrationDataInput as jest.Mock;
const mockGetRuleMigrationStats = getRuleMigrationStats as jest.Mock;
const mockGetMissingCapabilities = jest.fn();
const mockReportSetupMigrationOpen = jest.fn();
const mockAddError = jest.fn();
const mockAddWarning = jest.fn();

const createCallbacks = () => ({
  registerActionButtons: jest.fn(),
  updateOrigin: jest.fn().mockResolvedValue(undefined),
  closeCanvas: jest.fn(),
  sendMessage: jest.fn(),
});

const renderCanvas = (migrationId?: string, callbacks = createCallbacks()) => ({
  ...render(<CreateRuleMigrationCanvasContent migrationId={migrationId} callbacks={callbacks} />, {
    wrapper: TestProviders,
  }),
  callbacks,
});

const hookResult = (overrides = {}) => ({
  bodyProps: {},
  migrationStats: undefined,
  isRetry: false,
  isStartLoading: false,
  onTranslateButtonClick: jest.fn(),
  startMigrationModal: null,
  ...overrides,
});
const hookParams = () => mockUseRuleMigrationDataInput.mock.calls[0][0];
const lastTranslateButton = (callbacks: ReturnType<typeof createCallbacks>) =>
  callbacks.registerActionButtons.mock.calls.at(-1)?.[0][0];

describe('CreateRuleMigrationCanvasContent', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetMissingCapabilities.mockReturnValue([]);
    (useKibana as jest.Mock).mockReturnValue({
      services: {
        siemMigrations: {
          rules: {
            getMissingCapabilities: mockGetMissingCapabilities,
            telemetry: { reportSetupMigrationOpen: mockReportSetupMigrationOpen },
          },
        },
        notifications: { toasts: { addError: mockAddError, addWarning: mockAddWarning } },
      },
    });
    mockUseRuleMigrationDataInput.mockReturnValue(hookResult());
  });

  it('should disable Translate until the migration is created', () => {
    const { callbacks } = renderCanvas();
    expect(lastTranslateButton(callbacks)).toEqual(
      expect.objectContaining({ type: ActionButtonType.PRIMARY, disabled: true })
    );
  });

  it('should enable Translate once the migration exists', () => {
    mockUseRuleMigrationDataInput.mockReturnValue(
      hookResult({ migrationStats: getRuleMigrationStatsMock() })
    );
    const { callbacks } = renderCanvas();
    expect(lastTranslateButton(callbacks)).toEqual(expect.objectContaining({ disabled: false }));
  });

  it('should keep Translate disabled and explain why when the user cannot start migrations', () => {
    mockGetMissingCapabilities.mockReturnValue([
      { capability: 'rules.all', description: 'Rules: All' },
    ]);
    mockUseRuleMigrationDataInput.mockReturnValue(
      hookResult({ migrationStats: getRuleMigrationStatsMock() })
    );
    const { callbacks, getByText } = renderCanvas();
    expect(lastTranslateButton(callbacks)).toEqual(expect.objectContaining({ disabled: true }));
    expect(getByText('Rules: All')).toBeInTheDocument();
  });

  it('should link the card to the migration the user creates', () => {
    const { callbacks } = renderCanvas();
    hookParams().onMigrationCreated({ ...getRuleMigrationStatsMock(), id: 'new-migration' });
    expect(callbacks.updateOrigin).toHaveBeenCalledWith('new-migration');
  });

  it('should tell the user when the card could not be linked to the new migration', async () => {
    const callbacks = createCallbacks();
    callbacks.updateOrigin.mockRejectedValue(new Error('boom'));
    renderCanvas(undefined, callbacks);
    hookParams().onMigrationCreated({ ...getRuleMigrationStatsMock(), id: 'new-migration' });
    await waitFor(() => expect(mockAddError).toHaveBeenCalled());
  });

  it('should tell the user when the assistant could not be told about the new migration', async () => {
    const callbacks = createCallbacks();
    callbacks.updateOrigin.mockResolvedValue({ success: true, warnings: ['Mention its name'] });
    renderCanvas(undefined, callbacks);
    hookParams().onMigrationCreated({ ...getRuleMigrationStatsMock(), id: 'new-migration' });
    await waitFor(() => expect(mockAddWarning).toHaveBeenCalledWith('Mention its name'));
  });

  it('should close the canvas once translation starts', () => {
    const { callbacks } = renderCanvas();
    hookParams().onStartCompleted();
    expect(callbacks.closeCanvas).toHaveBeenCalled();
  });

  it('should ask the agent for the status of the migration once translation starts', () => {
    mockUseRuleMigrationDataInput.mockReturnValue(
      hookResult({ migrationStats: getRuleMigrationStatsMock({ name: 'Splunk prod rules' }) })
    );
    const { callbacks } = renderCanvas();
    hookParams().onStartCompleted();
    expect(callbacks.sendMessage).toHaveBeenCalledWith(
      'I started translating the rule migration "Splunk prod rules". Poll its current status until it is finished'
    );
  });

  it('should not message the agent when translation starts after the canvas was closed', () => {
    const { callbacks, unmount } = renderCanvas();
    const { onStartCompleted } = hookParams();
    unmount();
    onStartCompleted();
    expect(callbacks.sendMessage).not.toHaveBeenCalled();
  });

  it('should keep linking a migration created after the canvas was closed, without closing another canvas', () => {
    const { callbacks, unmount } = renderCanvas();
    const { onStartCompleted, onMigrationCreated } = hookParams();
    unmount();
    onStartCompleted();
    onMigrationCreated({ ...getRuleMigrationStatsMock(), id: 'late-migration' });
    expect(callbacks.closeCanvas).not.toHaveBeenCalled();
    expect(callbacks.updateOrigin).toHaveBeenCalledWith('late-migration');
  });

  it('should report the setup as opened for a new card', () => {
    renderCanvas();
    expect(mockReportSetupMigrationOpen).toHaveBeenCalledWith({ isFirstMigration: false });
  });

  it('should resume a linked migration that is ready to translate', async () => {
    const stats = {
      ...getRuleMigrationStatsMock(),
      id: 'linked',
      status: SiemMigrationTaskStatus.READY,
    };
    mockGetRuleMigrationStats.mockResolvedValue(stats);
    renderCanvas('linked');
    await waitFor(() =>
      expect(mockUseRuleMigrationDataInput).toHaveBeenLastCalledWith(
        expect.objectContaining({ initialMigrationStats: stats })
      )
    );
  });

  it('should not offer Translate for a linked migration that is already translating', async () => {
    mockGetRuleMigrationStats.mockResolvedValue({
      ...getRuleMigrationStatsMock(),
      id: 'linked',
      status: SiemMigrationTaskStatus.RUNNING,
    });
    const { findByTestId, queryByTestId } = renderCanvas('linked');
    expect(await findByTestId('createRuleMigrationCanvasRunning')).toBeInTheDocument();
    expect(queryByTestId('wizardBody')).not.toBeInTheDocument();
  });

  it('should point to the migrations page for a linked migration that has finished', async () => {
    mockGetRuleMigrationStats.mockResolvedValue({
      ...getRuleMigrationStatsMock(),
      id: 'linked',
      status: SiemMigrationTaskStatus.FINISHED,
    });
    const { findByTestId } = renderCanvas('linked');
    expect(await findByTestId('createRuleMigrationCanvasFinished')).toBeInTheDocument();
  });

  it('should start a new migration when the linked one no longer exists', async () => {
    mockGetRuleMigrationStats.mockRejectedValue({ body: { statusCode: 404 } });
    const { findByTestId } = renderCanvas('deleted');
    expect(await findByTestId('wizardBody')).toBeInTheDocument();
    expect(mockUseRuleMigrationDataInput).toHaveBeenLastCalledWith(
      expect.objectContaining({ initialMigrationStats: undefined })
    );
  });

  it('should not restart the wizard when the card gets linked mid-flow', () => {
    const callbacks = createCallbacks();
    const { rerender } = renderCanvas(undefined, callbacks);
    rerender(<CreateRuleMigrationCanvasContent migrationId="new-migration" callbacks={callbacks} />);
    expect(mockGetRuleMigrationStats).not.toHaveBeenCalled();
  });
});
