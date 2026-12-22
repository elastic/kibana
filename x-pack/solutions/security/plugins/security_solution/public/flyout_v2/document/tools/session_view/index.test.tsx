/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { ReactElement } from 'react';
import { act, render, screen } from '@testing-library/react';
import type { DataTableRecord } from '@kbn/discover-utils';
import type { Process, ProcessEvent } from '@kbn/session-view-plugin/common';
import type { SessionViewConfig } from '../../../../../common/types/session_view';
import { noopCellActionRenderer } from '../../../shared/components/cell_actions';
import { useFlyoutApi } from '../../../use_flyout_api';
import { createFlyoutApiMock } from '../../../use_flyout_api.mock';
import { useOpenFlyout } from '../../../shared/hooks/use_open_flyout';
import { useDefaultDocumentFlyoutProperties } from '../../../shared/hooks/use_default_flyout_properties';
import { useFlyoutSessionContext } from '../../../session_context';
import { useUserPrivileges } from '../../../../common/components/user_privileges';
import { useSessionViewConfig } from './hooks/use_session_view_config';
import { SessionViewDetails } from './components/session_view_details';
import {
  FLYOUT_ORIGIN,
  FLYOUT_SESSION_KIND,
  FLYOUT_SURFACE,
  FLYOUT_TOOL,
  FLYOUT_TYPE,
} from '../../../../common/lib/telemetry';
import { SESSION_VIEW_BODY_TEST_ID, SESSION_VIEW_TEST_ID, SessionView } from '.';

interface CapturedSessionViewProps extends SessionViewConfig {
  height: number;
  isFullScreen: boolean;
  loadAlertDetails: (alertId: string, alertIndex: string) => void;
  openDetails: (selectedProcess: Process | null) => void;
  closeDetails: () => void;
  canReadPolicyManagement: boolean;
  resetJumpToEntityId?: string;
  resetJumpToCursor?: string;
}

const mockGetSessionView = jest.fn((_props: CapturedSessionViewProps) => (
  <div data-test-subj="mockSessionView" />
));
jest.mock('../../../../common/lib/kibana', () => ({
  useKibana: () => ({ services: { sessionView: { getSessionView: mockGetSessionView } } }),
}));

jest.mock('../../../use_flyout_api');
jest.mock('../../../shared/hooks/use_open_flyout');
jest.mock('../../../shared/hooks/use_default_flyout_properties');
jest.mock('../../../session_context');
jest.mock('../../../../common/components/user_privileges');
jest.mock('./hooks/use_session_view_config');
jest.mock('../../../shared/components/document_tools_flyout_header', () => ({
  DocumentToolsFlyoutHeader: ({ title }: { title: string }) => (
    <div data-test-subj="mockDocumentToolsFlyoutHeader">{title}</div>
  ),
}));

const hit = { id: 'hit-id', raw: {}, flattened: {} } as DataTableRecord;
const onAlertUpdated = jest.fn();
const mockOpen = jest.fn();
const historyKey = Symbol('history');
const defaultFlyoutProperties = { ownFocus: false };
const flyoutApi = createFlyoutApiMock();

const sessionViewConfig: SessionViewConfig = {
  index: 'session-index',
  sessionEntityId: 'session-entity-id',
  sessionStartTime: '2024-01-01T00:00:00.000Z',
  investigatedAlertId: 'alert-id',
};

const lastSessionViewProps = (): CapturedSessionViewProps =>
  mockGetSessionView.mock.calls[mockGetSessionView.mock.calls.length - 1][0];

const mockProcess = (name?: string) =>
  ({ getDetails: () => ({ process: { name } }) }) as unknown as Process;

const renderSessionView = (props: { jumpToEntityId?: string; jumpToCursor?: string } = {}) =>
  render(
    <SessionView
      hit={hit}
      renderCellActions={noopCellActionRenderer}
      onAlertUpdated={onAlertUpdated}
      {...props}
    />
  );

describe('<SessionView />', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useFlyoutApi).mockReturnValue(flyoutApi);
    jest.mocked(useOpenFlyout).mockReturnValue(mockOpen);
    jest.mocked(useDefaultDocumentFlyoutProperties).mockReturnValue(defaultFlyoutProperties);
    jest
      .mocked(useFlyoutSessionContext)
      .mockReturnValue({ session: 'start', historyKey, isChildFlyout: false });
    jest.mocked(useUserPrivileges).mockReturnValue({
      endpointPrivileges: { canReadPolicyManagement: true },
    } as unknown as ReturnType<typeof useUserPrivileges>);
    jest.mocked(useSessionViewConfig).mockReturnValue(sessionViewConfig);
  });

  it('gives the flyout body the highlighted background', () => {
    renderSessionView();

    expect(screen.getByTestId(SESSION_VIEW_BODY_TEST_ID)).toHaveStyleRule(
      'background-color',
      expect.any(String)
    );
  });

  it('renders the header and the session view from the session view plugin', () => {
    renderSessionView();

    expect(screen.getByTestId('mockDocumentToolsFlyoutHeader')).toHaveTextContent('Session view');
    expect(screen.getByTestId(SESSION_VIEW_TEST_ID)).toContainElement(
      screen.getByTestId('mockSessionView')
    );
  });

  it('passes the session view config, privileges and initial jump target to the plugin', () => {
    renderSessionView({ jumpToEntityId: 'entity-1', jumpToCursor: 'cursor-1' });

    expect(lastSessionViewProps()).toEqual(
      expect.objectContaining({
        ...sessionViewConfig,
        isFullScreen: true,
        canReadPolicyManagement: true,
        resetJumpToEntityId: 'entity-1',
        resetJumpToCursor: 'cursor-1',
      })
    );
  });

  it('updates the jump target when the props change', () => {
    const { rerender } = renderSessionView({ jumpToEntityId: 'entity-1', jumpToCursor: 'c-1' });

    rerender(
      <SessionView
        hit={hit}
        renderCellActions={noopCellActionRenderer}
        onAlertUpdated={onAlertUpdated}
        jumpToEntityId="entity-2"
        jumpToCursor="c-2"
      />
    );

    expect(lastSessionViewProps().resetJumpToEntityId).toBe('entity-2');
    expect(lastSessionViewProps().resetJumpToCursor).toBe('c-2');
  });

  it('opens the alert document flyout as a child when loading alert details', () => {
    renderSessionView();

    lastSessionViewProps().loadAlertDetails('alert-1', 'alert-index');

    expect(flyoutApi.openDocumentFlyoutFromIndexAsChild).toHaveBeenCalledWith({
      documentId: 'alert-1',
      indexName: 'alert-index',
      renderCellActions: noopCellActionRenderer,
      onAlertUpdated,
      origin: FLYOUT_ORIGIN.SESSION_VIEW_ALERT,
    });
  });

  it('does nothing when closeDetails is called', () => {
    renderSessionView();

    expect(() => lastSessionViewProps().closeDetails()).not.toThrow();
    expect(mockOpen).not.toHaveBeenCalled();
  });

  describe('openDetails', () => {
    it('opens the process details flyout as a child of the current session', () => {
      renderSessionView();

      const process = mockProcess('bash');
      lastSessionViewProps().openDetails(process);

      expect(mockOpen).toHaveBeenCalledTimes(1);
      const [element, flyoutProps, telemetry, session] = mockOpen.mock.calls[0];

      expect((element as ReactElement).type).toBe(SessionViewDetails);
      expect((element as ReactElement).props).toEqual(
        expect.objectContaining({
          selectedProcess: process,
          index: 'session-index',
          sessionEntityId: 'session-entity-id',
          sessionStartTime: '2024-01-01T00:00:00.000Z',
          investigatedAlertId: 'alert-id',
          renderCellActions: noopCellActionRenderer,
          onAlertUpdated,
        })
      );
      expect(flyoutProps).toEqual({
        ...defaultFlyoutProperties,
        historyKey,
        session: FLYOUT_SESSION_KIND.INHERIT,
        title: 'Process details: bash',
      });
      expect(telemetry).toEqual({
        surface: FLYOUT_SURFACE.TOOL,
        tool: FLYOUT_TOOL.SESSION_VIEW,
        flyoutType: FLYOUT_TYPE.DOCUMENT,
        session: FLYOUT_SESSION_KIND.INHERIT,
        origin: FLYOUT_ORIGIN.SESSION_VIEW_PROCESS,
      });
      expect(session).toBe(FLYOUT_SESSION_KIND.INHERIT);
    });

    it('falls back to the canonical title when the process has no name', () => {
      renderSessionView();

      lastSessionViewProps().openDetails(mockProcess());

      expect(mockOpen.mock.calls[0][1].title).toBe('Process details');
    });

    it('does not open anything when no process is selected', () => {
      renderSessionView();

      lastSessionViewProps().openDetails(null);

      expect(mockOpen).not.toHaveBeenCalled();
    });

    it.each<keyof SessionViewConfig>([
      'index',
      'sessionEntityId',
      'sessionStartTime',
      'investigatedAlertId',
    ])('does not open anything when the config is missing %s', (key) => {
      jest
        .mocked(useSessionViewConfig)
        .mockReturnValue({ ...sessionViewConfig, [key]: undefined } as SessionViewConfig);
      renderSessionView();

      lastSessionViewProps().openDetails(mockProcess('bash'));

      expect(mockOpen).not.toHaveBeenCalled();
    });

    it('does not open anything when there is no session view config', () => {
      jest.mocked(useSessionViewConfig).mockReturnValue(null);
      renderSessionView();

      lastSessionViewProps().openDetails(mockProcess('bash'));

      expect(mockOpen).not.toHaveBeenCalled();
    });
  });

  describe('jump to event (from the process details flyout)', () => {
    const getOnJumpToEvent = () => {
      lastSessionViewProps().openDetails(mockProcess('bash'));
      return (mockOpen.mock.calls[0][0] as ReactElement).props.onJumpToEvent as (
        event: ProcessEvent
      ) => void;
    };

    it('jumps to the alert original time when the event is an alert', () => {
      renderSessionView({ jumpToEntityId: 'initial', jumpToCursor: 'initial-cursor' });
      const onJumpToEvent = getOnJumpToEvent();

      act(() =>
        onJumpToEvent({
          '@timestamp': 'event-timestamp',
          process: { entity_id: 'other-entity' },
          kibana: { alert: { original_time: 'alert-original-time' } },
        } as unknown as ProcessEvent)
      );

      expect(lastSessionViewProps().resetJumpToEntityId).toBe('other-entity');
      expect(lastSessionViewProps().resetJumpToCursor).toBe('alert-original-time');
    });

    it('jumps to the event timestamp when the event is not an alert', () => {
      renderSessionView();
      const onJumpToEvent = getOnJumpToEvent();

      act(() =>
        onJumpToEvent({
          '@timestamp': 'event-timestamp',
          process: { entity_id: 'other-entity' },
        } as unknown as ProcessEvent)
      );

      expect(lastSessionViewProps().resetJumpToEntityId).toBe('other-entity');
      expect(lastSessionViewProps().resetJumpToCursor).toBe('event-timestamp');
    });

    it.each([
      ['the event has no process', { '@timestamp': 'ts' }],
      ['the process has no entity id', { '@timestamp': 'ts', process: {} }],
      [
        'the process is the session leader',
        { '@timestamp': 'ts', process: { entity_id: 'session-entity-id' } },
      ],
      ['there is no cursor', { process: { entity_id: 'other-entity' } }],
    ])('does not change the jump target when %s', (_, event) => {
      renderSessionView({ jumpToEntityId: 'initial', jumpToCursor: 'initial-cursor' });
      const onJumpToEvent = getOnJumpToEvent();
      const callsBefore = mockGetSessionView.mock.calls.length;

      act(() => onJumpToEvent(event as unknown as ProcessEvent));

      expect(mockGetSessionView.mock.calls.length).toBe(callsBefore);
      expect(lastSessionViewProps().resetJumpToEntityId).toBe('initial');
      expect(lastSessionViewProps().resetJumpToCursor).toBe('initial-cursor');
    });
  });
});
