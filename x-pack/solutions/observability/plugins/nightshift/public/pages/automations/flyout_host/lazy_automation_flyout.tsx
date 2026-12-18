/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiEmptyPrompt, EuiFlyout, EuiLoadingSpinner } from '@elastic/eui';
import { css } from '@emotion/react';
import { CONVERSATION_DETAILS_FLYOUT_HISTORY_KEY } from '@kbn/agent-builder-browser';
import type { CoreStart } from '@kbn/core/public';
import type {
  AgenticInvestigationsPublicPluginSetup,
  ViaFlyoutProps,
} from '@kbn/agentic-investigations-plugin/public';
import { NIGHTSHIFT_AUTOMATION_LOCATOR_ID } from '@kbn/deeplinks-observability';
import { i18n } from '@kbn/i18n';
import type { NightshiftStartDependencies } from '../../../types';

const STATUS_FLYOUT_TITLE = i18n.translate('xpack.nightshift.flyout.automationFlyoutTitle', {
  defaultMessage: 'Automation',
});

const LOADING_TITLE = i18n.translate('xpack.nightshift.flyout.automationLoadingTitle', {
  defaultMessage: 'Loading automation',
});

export const AutomationStatusFlyout = ({
  onClose,
  children,
}: {
  onClose: () => void;
  children: React.ReactNode;
}) => (
  <EuiFlyout
    type="overlay"
    size={780}
    ownFocus={false}
    session="start"
    historyKey={CONVERSATION_DETAILS_FLYOUT_HISTORY_KEY}
    onClose={onClose}
    flyoutMenuProps={{ title: STATUS_FLYOUT_TITLE }}
    aria-label={STATUS_FLYOUT_TITLE}
    data-test-subj="nightshiftAutomationFlyoutStatus"
  >
    <div
      css={css`
        display: flex;
        align-items: center;
        justify-content: center;
        height: 100%;
      `}
    >
      {children}
    </div>
  </EuiFlyout>
);

export const AutomationLoadingFlyout = ({ onClose }: { onClose: () => void }) => (
  <AutomationStatusFlyout onClose={onClose}>
    <EuiEmptyPrompt
      icon={<EuiLoadingSpinner size="xl" />}
      title={<h3>{LOADING_TITLE}</h3>}
      data-test-subj="nightshiftAutomationFlyoutLoading"
    />
  </AutomationStatusFlyout>
);

// The plugin entry loads on every page, so it imports this file with `import()` rather than
// statically, and the flyout itself loads through `React.lazy` only when one opens.
const LazyAutomationFlyoutHost = React.lazy(async () => {
  const { AutomationFlyoutHost } = await import('./automation_flyout_host');
  return { default: AutomationFlyoutHost };
});

const getAutomationId = ({ automationId }: ViaFlyoutProps['params']): string | undefined =>
  typeof automationId === 'string' && automationId.length > 0 ? automationId : undefined;

/** Registers the automation flyout with agentic investigations for the automation locator. */
export const registerAutomationFlyout = ({
  agenticInvestigations,
  coreStart,
  pluginsStart,
  ensureEbtEvents,
  canOpen,
}: {
  agenticInvestigations: AgenticInvestigationsPublicPluginSetup;
  coreStart: CoreStart;
  pluginsStart: NightshiftStartDependencies;
  /** Registers Nightshift's analytics event types; the app does it on mount, this host may not. */
  ensureEbtEvents: () => Promise<void>;
  canOpen: () => boolean;
}): void => {
  const AutomationFlyoutForLocator = ({ params, onClose }: ViaFlyoutProps) => (
    <React.Suspense fallback={<AutomationLoadingFlyout onClose={onClose} />}>
      <LazyAutomationFlyoutHost
        automationId={getAutomationId(params)}
        onClose={onClose}
        coreStart={coreStart}
        pluginsStart={pluginsStart}
        ensureEbtEvents={ensureEbtEvents}
      />
    </React.Suspense>
  );
  agenticInvestigations.registerViaFlyout(NIGHTSHIFT_AUTOMATION_LOCATOR_ID, {
    Component: AutomationFlyoutForLocator,
    canOpen,
  });
};
