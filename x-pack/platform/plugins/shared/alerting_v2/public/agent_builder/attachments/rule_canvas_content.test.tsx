/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render } from '@testing-library/react';
import { RULE_ATTACHMENT_TYPE } from '@kbn/alerting-v2-schemas';
import { OBSERVABILITY_ALERTING_HOST } from '../../../common/locators';
import { RuleCanvasContent } from './rule_canvas_content';

const mockUpsertRule = jest.fn().mockImplementation(async (id: string) => ({ id }));
const mockRulesNavigateSync = jest.fn();
const mockAddSuccess = jest.fn();
const mockAddDanger = jest.fn();
const mockUseQueryClient = jest.requireActual('@kbn/react-query').useQueryClient;
const mockUseAlertingLocators = jest.requireActual(
  '../../application/locator_context'
).useAlertingLocators;
const mockBindLocatorsToHost = jest.fn((locators: unknown, host: unknown) => ({ locators, host }));
let capturedSummaryRule: Record<string, unknown> = {};

jest.mock('../../application/bind_locators_to_host', () => ({
  bindLocatorsToHost: (...args: [unknown, unknown]) => mockBindLocatorsToHost(...args),
  getAlertingV2Locators: () => ({
    rulesLocators: { navigateSync: (...args: unknown[]) => mockRulesNavigateSync(...args) },
  }),
}));

jest.mock('@kbn/core-di-browser', () => ({
  CoreStart: (key: string) => key,
  useService: (token: unknown) => {
    if (token === 'notifications') {
      return { toasts: { addSuccess: mockAddSuccess, addDanger: mockAddDanger } };
    }
    return { upsertRule: mockUpsertRule };
  },
}));

jest.mock('../../components/rule/rule_summary', () => ({
  RuleSummaryBody: ({
    rule,
    children,
  }: {
    rule: Record<string, unknown>;
    children: React.ReactNode;
  }) => {
    capturedSummaryRule = rule;
    return <div data-test-subj="mockRuleSummaryBody">{children}</div>;
  },
  RuleSummaryAboutSection: () => <div data-test-subj="mockAboutSection" />,
  RuleSummaryInvestigationSection: () => <div data-test-subj="mockInvestigationSection" />,
  RuleSummaryArtifactsSection: () => {
    const queryClient = mockUseQueryClient();
    const locators = mockUseAlertingLocators();
    return (
      <div
        data-test-subj="mockArtifactsSection"
        data-has-query-client={Boolean(queryClient)}
        data-has-locators={Boolean(locators)}
      />
    );
  },
}));

jest.mock('../../components/rule/rule_summary/rule_summary_query_preview_section', () => ({
  RuleSummaryQueryPreviewSection: () => <div data-test-subj="mockQueryPreviewSection" />,
}));

jest.mock('../../services/rules_api', () => ({
  RulesApi: Symbol('RulesApi'),
}));

const createAttachment = (
  overrides: { origin?: string; enabled?: boolean; dataId?: string } = {}
) => ({
  id: 'att-1',
  type: RULE_ATTACHMENT_TYPE,
  versions: [],
  current_version: 1,
  origin: overrides.origin,
  data: {
    kind: 'signal' as const,
    metadata: { name: 'My Rule', tags: ['tag1'], description: 'A test rule' },
    schedule: { every: '5m' },
    time_field: '@timestamp',
    query: { base: 'FROM logs-*' },
    enabled: overrides.enabled,
    ...(overrides.dataId ? { id: overrides.dataId } : {}),
  } as any,
});

const renderCanvas = (
  overrides: { origin?: string; enabled?: boolean; dataId?: string } = {},
  callbackOverrides: Record<string, jest.Mock> = {}
) => {
  const attachment = createAttachment(overrides);
  const registerActionButtons = jest.fn();
  const updateOrigin = jest.fn().mockResolvedValue(undefined);
  const closeCanvas = jest.fn();

  const result = render(
    <RuleCanvasContent
      attachment={attachment}
      isSidebar={false}
      registerActionButtons={callbackOverrides.registerActionButtons ?? registerActionButtons}
      updateOrigin={callbackOverrides.updateOrigin ?? updateOrigin}
      closeCanvas={closeCanvas}
    />
  );

  return {
    ...result,
    registerActionButtons: callbackOverrides.registerActionButtons ?? registerActionButtons,
    updateOrigin: callbackOverrides.updateOrigin ?? updateOrigin,
    attachment,
  };
};

const getLastRegisteredButtons = (registerActionButtons: jest.Mock) => {
  const { calls } = registerActionButtons.mock;
  return calls[calls.length - 1][0] as Array<{ label: string; handler: () => unknown }>;
};

describe('RuleCanvasContent', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    capturedSummaryRule = {};
  });

  describe('rendering', () => {
    it('renders the unpersisted summary with its required providers', () => {
      const { getByTestId } = renderCanvas();

      expect(getByTestId('mockRuleSummaryBody')).toBeDefined();
      expect(getByTestId('mockAboutSection')).toBeDefined();
      expect(getByTestId('mockInvestigationSection')).toBeDefined();
      expect(getByTestId('mockQueryPreviewSection')).toBeDefined();
      expect(getByTestId('mockArtifactsSection')).toHaveAttribute('data-has-query-client', 'true');
      expect(getByTestId('mockArtifactsSection')).toHaveAttribute('data-has-locators', 'true');
      expect(mockBindLocatorsToHost).toHaveBeenCalledWith(
        expect.anything(),
        OBSERVABILITY_ALERTING_HOST
      );

      const sectionOrder = Array.from(getByTestId('mockRuleSummaryBody').children).map((section) =>
        section.getAttribute('data-test-subj')
      );
      expect(sectionOrder).toEqual([
        'mockAboutSection',
        'mockQueryPreviewSection',
        'mockInvestigationSection',
        'mockArtifactsSection',
      ]);
    });

    it('does not expose a proposed data id as a persisted summary id', () => {
      renderCanvas({ dataId: 'proposed-rule-id' });

      expect(capturedSummaryRule.id).toBeUndefined();
    });

    it('keeps a persisted attachment summary read-only', () => {
      renderCanvas({ origin: 'persisted-rule-id', dataId: 'stale-data-id' });

      expect(capturedSummaryRule.id).toBeUndefined();
    });
  });

  describe('action buttons for proposed (unsaved) rules', () => {
    it('registers Create rule button', () => {
      const { registerActionButtons } = renderCanvas();
      const buttons = getLastRegisteredButtons(registerActionButtons);
      expect(buttons.find((b) => b.label === 'Create rule')).toBeDefined();
    });

    it('does not register Update Rule button', () => {
      const { registerActionButtons } = renderCanvas();
      const buttons = getLastRegisteredButtons(registerActionButtons);
      expect(buttons.find((b) => b.label === 'Update Rule')).toBeUndefined();
    });

    it('Create rule handler calls upsertRule and updateOrigin', async () => {
      const updateOrigin = jest.fn().mockResolvedValue(undefined);
      const { registerActionButtons } = renderCanvas(
        { dataId: 'pre-assigned-id' },
        { updateOrigin }
      );

      const buttons = getLastRegisteredButtons(registerActionButtons);
      const createButton = buttons.find((b) => b.label === 'Create rule')!;
      await createButton.handler();

      expect(mockUpsertRule).toHaveBeenCalledWith(
        'pre-assigned-id',
        expect.objectContaining({ kind: 'signal' })
      );
      expect(updateOrigin).toHaveBeenCalledWith('pre-assigned-id');
      expect(mockAddSuccess).toHaveBeenCalled();
    });

    it('upserts the same rule when retrying after linking it to the attachment failed', async () => {
      const updateOrigin = jest
        .fn()
        .mockRejectedValueOnce(new Error('Conversation update failed'))
        .mockResolvedValueOnce(undefined);
      const { registerActionButtons } = renderCanvas(
        { dataId: 'pre-assigned-id' },
        { updateOrigin }
      );

      const buttons = getLastRegisteredButtons(registerActionButtons);
      const createButton = buttons.find((b) => b.label === 'Create rule')!;
      await createButton.handler();
      await createButton.handler();

      expect(mockUpsertRule).toHaveBeenCalledTimes(2);
      expect(mockUpsertRule).toHaveBeenNthCalledWith(1, 'pre-assigned-id', expect.anything());
      expect(mockUpsertRule).toHaveBeenNthCalledWith(2, 'pre-assigned-id', expect.anything());
      expect(updateOrigin).toHaveBeenLastCalledWith('pre-assigned-id');
      expect(mockAddSuccess).toHaveBeenCalledTimes(1);
    });

    it('shows a danger toast when create fails', async () => {
      mockUpsertRule.mockRejectedValueOnce({ message: 'Server error' });
      const { registerActionButtons, updateOrigin } = renderCanvas({ dataId: 'pre-assigned-id' });

      const buttons = getLastRegisteredButtons(registerActionButtons);
      await buttons.find((b) => b.label === 'Create rule')!.handler();

      expect(mockAddDanger).toHaveBeenCalledWith(expect.stringContaining('Failed to create rule'));
      expect(mockAddSuccess).not.toHaveBeenCalled();
      expect(updateOrigin).not.toHaveBeenCalled();
    });

    it('shows a danger toast when linking the created rule to the attachment fails', async () => {
      const updateOrigin = jest.fn().mockRejectedValue(new Error('Conversation update failed'));
      const { registerActionButtons } = renderCanvas(
        { dataId: 'pre-assigned-id' },
        { updateOrigin }
      );

      const buttons = getLastRegisteredButtons(registerActionButtons);
      await buttons.find((b) => b.label === 'Create rule')!.handler();

      expect(mockAddDanger).toHaveBeenCalledWith(
        expect.stringContaining('Conversation update failed')
      );
      expect(mockAddSuccess).not.toHaveBeenCalled();
    });
  });

  describe('action buttons for persisted (saved) rules', () => {
    it('registers Update Rule button', () => {
      const { registerActionButtons } = renderCanvas({ origin: 'rule-123' });
      const buttons = getLastRegisteredButtons(registerActionButtons);
      expect(buttons.find((b) => b.label === 'Update Rule')).toBeDefined();
    });

    it('registers View in Rules button', () => {
      const { registerActionButtons } = renderCanvas({ origin: 'rule-123' });
      const buttons = getLastRegisteredButtons(registerActionButtons);
      expect(buttons.find((b) => b.label === 'View in Rules')).toBeDefined();
    });

    it('does not register Create rule button', () => {
      const { registerActionButtons } = renderCanvas({ origin: 'rule-123' });
      const buttons = getLastRegisteredButtons(registerActionButtons);
      expect(buttons.find((b) => b.label === 'Create rule')).toBeUndefined();
    });

    it('Update Rule handler calls upsertRule with the origin id, then refreshes the origin', async () => {
      const { registerActionButtons, attachment, updateOrigin } = renderCanvas({
        origin: 'rule-123',
      });

      const buttons = getLastRegisteredButtons(registerActionButtons);
      const updateButton = buttons.find((b) => b.label === 'Update Rule')!;
      await updateButton.handler();

      expect(mockUpsertRule).toHaveBeenCalledWith(
        'rule-123',
        expect.objectContaining({ metadata: attachment.data.metadata })
      );
      expect(updateOrigin).toHaveBeenCalledWith('rule-123');
      // The sync timestamp must be taken after the save, or the save itself looks like drift.
      expect(mockUpsertRule.mock.invocationCallOrder[0]).toBeLessThan(
        updateOrigin.mock.invocationCallOrder[0]
      );
      expect(mockAddSuccess).toHaveBeenCalled();
    });

    it('still reports success when refreshing the origin fails after the rule was saved', async () => {
      const updateOrigin = jest.fn().mockRejectedValue(new Error('Conversation update failed'));
      const { registerActionButtons } = renderCanvas({ origin: 'rule-123' }, { updateOrigin });

      const buttons = getLastRegisteredButtons(registerActionButtons);
      await buttons.find((b) => b.label === 'Update Rule')!.handler();

      expect(mockAddSuccess).toHaveBeenCalled();
      expect(mockAddDanger).not.toHaveBeenCalled();
    });

    it('shows a danger toast when update fails', async () => {
      mockUpsertRule.mockRejectedValueOnce({ message: 'Conflict' });
      const { registerActionButtons, updateOrigin } = renderCanvas({ origin: 'rule-123' });

      const buttons = getLastRegisteredButtons(registerActionButtons);
      await buttons.find((b) => b.label === 'Update Rule')!.handler();

      expect(mockAddDanger).toHaveBeenCalledWith(expect.stringContaining('Failed to update rule'));
      expect(mockAddSuccess).not.toHaveBeenCalled();
      expect(updateOrigin).not.toHaveBeenCalled();
    });

    it('View in Rules handler navigates with the observability host', () => {
      const { registerActionButtons } = renderCanvas({ origin: 'rule-123' });

      const buttons = getLastRegisteredButtons(registerActionButtons);
      const viewButton = buttons.find((b) => b.label === 'View in Rules')!;
      viewButton.handler();

      expect(mockRulesNavigateSync).toHaveBeenCalledWith({
        ruleId: 'rule-123',
        host: OBSERVABILITY_ALERTING_HOST.rules,
      });
    });
  });

  describe('mounted guard', () => {
    it('first registers empty buttons then real buttons', () => {
      const { registerActionButtons } = renderCanvas();
      const { calls } = registerActionButtons.mock;
      expect(calls[0][0]).toEqual([]);
      expect(calls[calls.length - 1][0].length).toBeGreaterThan(0);
    });
  });
});
