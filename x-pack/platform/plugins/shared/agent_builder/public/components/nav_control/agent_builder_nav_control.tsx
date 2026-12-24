/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { css } from '@emotion/react';
import { map, Subscription } from 'rxjs';
import {
  EuiShowFor,
  EuiToolTip,
  EuiWindowEvent,
  euiShadow,
  useEuiTheme,
  type EuiToolTipRef,
  type UseEuiTheme,
} from '@elastic/eui';
import { AiButton } from '@kbn/shared-ux-ai-components';
import { i18n } from '@kbn/i18n';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import { FormattedMessage } from '@kbn/i18n-react';
import { AIChatExperience } from '@kbn/ai-assistant-common';
import { isMac } from '@kbn/shared-ux-utility';
import type { ApplicationStart, ChromeStart } from '@kbn/core/public';
import { AGENTBUILDER_APP_ID } from '../../../common/features';
import type { AgentBuilderPluginStart, AgentBuilderStartDependencies } from '../../types';
import { useUiPrivileges } from '../../application/hooks/use_ui_privileges';

const isSemicolon = (event: KeyboardEvent) => event.code === 'Semicolon' || event.key === ';';
// POC: infers project rail collapsed state from hardcoded widths; Phase 1 should read it from chrome.sideNav or topContent.
const SIDE_NAV_COLLAPSED_WIDTH = 48;
const SIDE_NAV_COLLAPSED_WITH_PANEL_WIDTH = 48 + 248;

const getRailButtonStyles = (theme: UseEuiTheme, isExpanded: boolean) => css`
  border-radius: ${theme.euiTheme.border.radius.medium};
  ${euiShadow(theme, 'xs')};
  ${
    isExpanded &&
    css`
      min-width: 0;
      max-width: 84px;
      padding-inline: ${theme.euiTheme.size.s};
    `
  }
`;

function useSideNavRailState(chrome: ChromeStart) {
  const [isProjectChrome, setIsProjectChrome] = useState(
    () => chrome.getChromeStyle?.() === 'project'
  );
  const [sideNavWidth, setSideNavWidth] = useState(() => chrome.sideNav?.getWidth() ?? 0);
  const [isSideNavCollapsed, setIsSideNavCollapsed] = useState(
    () => chrome.sideNav?.getIsCollapsed() ?? false
  );

  useEffect(() => {
    const subs = new Subscription();
    if (chrome.getChromeStyle$) {
      subs.add(
        chrome.getChromeStyle$().subscribe((style) => setIsProjectChrome(style === 'project'))
      );
    }
    if (chrome.sideNav) {
      subs.add(chrome.sideNav.getWidth$().subscribe(setSideNavWidth));
      subs.add(chrome.sideNav.getIsCollapsed$().subscribe(setIsSideNavCollapsed));
    }
    return () => subs.unsubscribe();
  }, [chrome]);

  const isRailCollapsed =
    sideNavWidth === SIDE_NAV_COLLAPSED_WIDTH ||
    sideNavWidth === SIDE_NAV_COLLAPSED_WITH_PANEL_WIDTH ||
    (sideNavWidth === 0 && isSideNavCollapsed);

  return { isProjectChrome, isRailCollapsed };
}

interface AgentBuilderNavControlServices {
  agentBuilder: AgentBuilderPluginStart;
  aiAssistantManagementSelection: AgentBuilderStartDependencies['aiAssistantManagementSelection'];
  application: ApplicationStart;
  chrome: ChromeStart;
}

export function AgentBuilderNavControl() {
  const theme = useEuiTheme();
  const {
    services: { agentBuilder, aiAssistantManagementSelection, application, chrome },
  } = useKibana<AgentBuilderNavControlServices>();

  const { show: hasShowPrivilege } = useUiPrivileges();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const tooltipRef = useRef<EuiToolTipRef>(null);
  const [isSidebarOpen, setIsSidebarOpen] = useState(
    () => application?.secondary?.getCurrentAppId() === AGENTBUILDER_APP_ID
  );
  const [isInAgentBuilderApp, setIsInAgentBuilderApp] = useState(false);
  const { isProjectChrome, isRailCollapsed } = useSideNavRailState(chrome);
  const [tooltipVisible, setTooltipVisible] = useState(true);
  const sidebarApp = chrome.sidebar.getApp('agentBuilder');
  const isFullViewOpen = Boolean(application?.secondary && isInAgentBuilderApp);
  const isAgentOpen = isSidebarOpen || isFullViewOpen;

  useEffect(() => {
    const isOpen$ = application?.secondary
      ? application.secondary.currentAppId$.pipe(map((id) => id === AGENTBUILDER_APP_ID))
      : sidebarApp.isOpen$();
    const sub = isOpen$.subscribe((isOpen) => {
      setIsSidebarOpen((prev) => {
        if (prev && !isOpen) {
          setTooltipVisible(true);
          if (document.activeElement?.matches(':focus-visible')) {
            buttonRef.current?.focus();
          }
        }
        return isOpen;
      });
    });

    return () => sub.unsubscribe();
  }, [application?.secondary, sidebarApp]);

  useEffect(() => {
    if (!application?.secondary || !application.currentAppId$) {
      return;
    }
    const sub = application.currentAppId$.subscribe((appId) => {
      setIsInAgentBuilderApp(appId === AGENTBUILDER_APP_ID);
    });
    return () => sub.unsubscribe();
  }, [application]);

  const handleClick = useCallback(() => {
    tooltipRef.current?.hideToolTip();
    setTooltipVisible(false);
    agentBuilder.toggleChat();
  }, [agentBuilder]);

  useEffect(() => {
    if (!hasShowPrivilege) {
      return;
    }

    const openChatSubscription = aiAssistantManagementSelection.openChat$.subscribe((selection) => {
      if (selection === AIChatExperience.Agent) {
        agentBuilder.openChat();
        aiAssistantManagementSelection.completeOpenChat();
      }
    });

    return () => {
      openChatSubscription.unsubscribe();
    };
  }, [hasShowPrivilege, agentBuilder, aiAssistantManagementSelection]);

  const onKeyDown = useCallback(
    (event: KeyboardEvent) => {
      if (isSemicolon(event) && (isMac ? event.metaKey : event.ctrlKey) && !event.shiftKey) {
        event.preventDefault();
        handleClick();
      }
      if (event.key === 'Escape' && isSidebarOpen) {
        setTooltipVisible(true);
        buttonRef.current?.focus();
      }
    },
    [handleClick, isSidebarOpen]
  );

  if (!hasShowPrivilege) {
    return null;
  }

  const variant = isAgentOpen ? 'accent' : 'base';
  const railActionLabel = isFullViewOpen
    ? activeButtonLabel
    : isSidebarOpen
      ? hideButtonLabel
      : buttonLabel;
  const railTooltipContent = isFullViewOpen ? (
    activeButtonLabel
  ) : (
    <span>
      {railActionLabel} <span style={{ opacity: 0.7 }}>{shortcutKey}</span>
    </span>
  );

  if (isProjectChrome) {
    const railButton = isRailCollapsed ? (
      <AiButton
        buttonRef={buttonRef}
        iconOnly
        variant={variant}
        size="s"
        iconType="productAgent"
        css={getRailButtonStyles(theme, false)}
        onClick={handleClick}
        aria-label={railActionLabel}
        aria-pressed={isAgentOpen}
        data-test-subj="AgentBuilderNavControlButtonIcon"
        onMouseLeave={() => setTooltipVisible(true)}
        onBlur={() => setTooltipVisible(true)}
      />
    ) : (
      <AiButton
        buttonRef={buttonRef}
        variant={variant}
        size="s"
        iconType="productAgent"
        css={getRailButtonStyles(theme, true)}
        onClick={handleClick}
        aria-pressed={isAgentOpen}
        data-test-subj="AgentBuilderNavControlButton"
        onMouseLeave={() => setTooltipVisible(true)}
        onBlur={() => setTooltipVisible(true)}
      >
        <FormattedMessage id="xpack.agentBuilder.navControl.railLinkLabel" defaultMessage="Agent" />
      </AiButton>
    );

    return (
      <>
        <EuiWindowEvent event="keydown" handler={onKeyDown} />
        {tooltipVisible ? (
          <EuiToolTip content={railTooltipContent} position="right" ref={tooltipRef}>
            {railButton}
          </EuiToolTip>
        ) : (
          railButton
        )}
      </>
    );
  }

  const fullTooltipContent = (
    <div style={{ textAlign: 'center' }}>
      <span>{buttonLabel}</span>
      <br />
      <span>{shortcutLabel}</span>
    </div>
  );

  const showTooltip = !isAgentOpen && tooltipVisible;
  const textButton = (
    <AiButton
      buttonRef={buttonRef}
      variant={variant}
      size="s"
      iconType="productAgent"
      onClick={handleClick}
      data-test-subj="AgentBuilderNavControlButton"
      onMouseLeave={() => setTooltipVisible(true)}
      onBlur={() => setTooltipVisible(true)}
    >
      <FormattedMessage id="xpack.agentBuilder.navControl.linkLabel" defaultMessage="AI Agent" />
    </AiButton>
  );
  const iconButton = (
    <AiButton
      buttonRef={buttonRef}
      iconOnly
      variant={variant}
      size="s"
      iconType="productAgent"
      onClick={handleClick}
      aria-label={buttonLabel}
      data-test-subj="AgentBuilderNavControlButtonIcon"
      onMouseLeave={() => setTooltipVisible(true)}
      onBlur={() => setTooltipVisible(true)}
    />
  );

  return (
    <>
      <EuiWindowEvent event="keydown" handler={onKeyDown} />
      <EuiShowFor sizes={['m', 'l', 'xl']}>
        {showTooltip ? (
          <EuiToolTip content={shortcutLabel} ref={tooltipRef}>
            {textButton}
          </EuiToolTip>
        ) : (
          textButton
        )}
      </EuiShowFor>

      <EuiShowFor sizes={['xs', 's']}>
        {showTooltip ? (
          <EuiToolTip content={fullTooltipContent} ref={tooltipRef}>
            {iconButton}
          </EuiToolTip>
        ) : (
          iconButton
        )}
      </EuiShowFor>
    </>
  );
}

const shortcutKey = isMac ? '⌘;' : 'Ctrl+;';

const buttonLabel = i18n.translate(
  'xpack.agentBuilder.navControl.openTheAgentBuilderSidebarLabel',
  {
    defaultMessage: 'Open Agent Builder',
  }
);

const hideButtonLabel = i18n.translate(
  'xpack.agentBuilder.navControl.hideTheAgentBuilderSidebarLabel',
  {
    defaultMessage: 'Hide Agent Builder',
  }
);

const activeButtonLabel = i18n.translate('xpack.agentBuilder.navControl.agentBuilderActiveLabel', {
  defaultMessage: 'Agent Builder',
});

const shortcutLabel = i18n.translate('xpack.agentBuilder.navControl.keyboardShortcutTooltip', {
  values: { keyboardShortcut: isMac ? '⌘ ;' : 'Ctrl ;' },
  defaultMessage: 'Keyboard shortcut {keyboardShortcut}',
});
