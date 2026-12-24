/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { BehaviorSubject } from 'rxjs';

import { useKibana } from '@kbn/kibana-react-plugin/public';
import { AIChatExperience } from '@kbn/ai-assistant-common';
import { __IntlProvider as IntlProvider } from '@kbn/i18n-react';

import { useUiPrivileges } from '../../application/hooks/use_ui_privileges';
import { AGENTBUILDER_APP_ID } from '../../../common/features';
import { AgentBuilderNavControl } from './agent_builder_nav_control';

const mockIsOpen$ = new BehaviorSubject(false);
const mockChrome = {
  sidebar: {
    getApp: () => ({ isOpen$: () => mockIsOpen$ }),
  },
};

jest.mock('@kbn/kibana-react-plugin/public', () => ({
  useKibana: jest.fn(),
}));

jest.mock('../../application/hooks/use_ui_privileges', () => ({
  useUiPrivileges: jest.fn(),
}));

const mockUseKibana = useKibana as jest.MockedFunction<typeof useKibana>;
const mockUseUiPrivileges = useUiPrivileges as jest.MockedFunction<typeof useUiPrivileges>;

describe('AgentBuilderNavControl', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockIsOpen$.next(false);
  });

  it('toggles the sidebar when the nav button is clicked', () => {
    const toggleChat = jest.fn();
    const openChat$ = new BehaviorSubject(AIChatExperience.Classic);

    mockUseUiPrivileges.mockReturnValue({ show: true } as any);
    mockUseKibana.mockReturnValue({
      services: {
        agentBuilder: {
          toggleChat,
          openChat: jest.fn(),
        },
        aiAssistantManagementSelection: {
          openChat$,
          completeOpenChat: jest.fn(),
        },
        chrome: mockChrome,
      },
    } as any);

    render(
      <IntlProvider locale="en">
        <AgentBuilderNavControl />
      </IntlProvider>
    );

    fireEvent.click(screen.getByRole('button', { name: 'AI Agent' }));
    expect(toggleChat).toHaveBeenCalledTimes(1);
  });

  it('toggles the sidebar on Cmd/Ctrl+; keyboard shortcut', () => {
    const toggleChat = jest.fn();
    const openChat$ = new BehaviorSubject(AIChatExperience.Classic);

    mockUseUiPrivileges.mockReturnValue({ show: true } as any);
    mockUseKibana.mockReturnValue({
      services: {
        agentBuilder: {
          toggleChat,
          openChat: jest.fn(),
        },
        aiAssistantManagementSelection: {
          openChat$,
          completeOpenChat: jest.fn(),
        },
        chrome: mockChrome,
      },
    } as any);

    render(
      <IntlProvider locale="en">
        <AgentBuilderNavControl />
      </IntlProvider>
    );

    // Ignore Shift+Cmd/Ctrl+; (reserved for toggling view mode)
    fireEvent.keyDown(window, {
      key: ':',
      code: 'Semicolon',
      ctrlKey: true,
      metaKey: true,
      shiftKey: true,
    });
    expect(toggleChat).not.toHaveBeenCalled();

    // Provide both ctrlKey and metaKey so the assertion is platform-independent
    fireEvent.keyDown(window, { key: ';', code: 'Semicolon', ctrlKey: true, metaKey: true });
    expect(toggleChat).toHaveBeenCalledTimes(1);
  });

  it('opens the sidebar when openChat$ emits Agent', () => {
    const toggleChat = jest.fn();
    const openChat = jest.fn();
    const completeOpenChat = jest.fn();
    const openChat$ = new BehaviorSubject(AIChatExperience.Classic);

    mockUseUiPrivileges.mockReturnValue({ show: true } as any);
    mockUseKibana.mockReturnValue({
      services: {
        agentBuilder: {
          toggleChat,
          openChat,
        },
        aiAssistantManagementSelection: {
          openChat$,
          completeOpenChat,
        },
        chrome: mockChrome,
      },
    } as any);

    render(
      <IntlProvider locale="en">
        <AgentBuilderNavControl />
      </IntlProvider>
    );

    act(() => {
      openChat$.next(AIChatExperience.Agent);
    });

    expect(openChat).toHaveBeenCalledTimes(1);
    expect(completeOpenChat).toHaveBeenCalledTimes(1);
  });

  it('marks the button active and toggles when already in the Agent Builder app', () => {
    const toggleChat = jest.fn();
    const openChat$ = new BehaviorSubject(AIChatExperience.Classic);
    const currentAppId$ = new BehaviorSubject<string | undefined>(AGENTBUILDER_APP_ID);
    const secondaryAppId$ = new BehaviorSubject<string | null>(null);

    mockUseUiPrivileges.mockReturnValue({ show: true } as any);
    mockUseKibana.mockReturnValue({
      services: {
        agentBuilder: {
          toggleChat,
          openChat: jest.fn(),
        },
        aiAssistantManagementSelection: {
          openChat$,
          completeOpenChat: jest.fn(),
        },
        application: {
          currentAppId$,
          secondary: {
            getCurrentAppId: () => secondaryAppId$.value,
            currentAppId$: secondaryAppId$,
          },
        },
        chrome: {
          ...mockChrome,
          getChromeStyle: () => 'project',
          getChromeStyle$: () => new BehaviorSubject('project'),
          sideNav: {
            getWidth: () => 48,
            getWidth$: () => new BehaviorSubject(48),
            getIsCollapsed: () => true,
            getIsCollapsed$: () => new BehaviorSubject(true),
          },
        },
      },
    } as any);

    render(
      <IntlProvider locale="en">
        <AgentBuilderNavControl />
      </IntlProvider>
    );

    const button = screen.getByRole('button', { name: 'Agent Builder' });
    expect(button).toBeEnabled();

    fireEvent.click(button);
    expect(toggleChat).toHaveBeenCalledTimes(1);

    act(() => {
      currentAppId$.next('discover');
      secondaryAppId$.next('another_app');
    });
    expect(screen.getByRole('button', { name: 'Open Agent Builder' })).toHaveAttribute(
      'aria-pressed',
      'false'
    );
    act(() => secondaryAppId$.next(AGENTBUILDER_APP_ID));
    expect(screen.getByRole('button', { name: 'Hide Agent Builder' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
  });
});
