/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { EuiEmptyPrompt } from '@elastic/eui';
import { CONVERSATION_DETAILS_FLYOUT_HISTORY_KEY } from '@kbn/agent-builder-browser';
import type { CoreStart } from '@kbn/core/public';
import { FlyoutTemplate } from '@kbn/flyout-template';
import { i18n } from '@kbn/i18n';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { useFetchAutomations } from '../../../data/automations/use_automations';
import type { NightshiftStartDependencies } from '../../../types';
import {
  AutomationDetailFlyout,
  HOSTED_FLYOUT_TITLE,
} from '../detail_flyout/automation_detail_flyout';
import { useAutomationUsage } from '../hooks/use_automation_usage';
import { listLabels } from '../list/translations';

const UNAVAILABLE_TITLE = i18n.translate('xpack.nightshift.flyout.automationUnavailableTitle', {
  defaultMessage: 'Unable to load the automation',
});
const UNAVAILABLE_BODY = i18n.translate('xpack.nightshift.flyout.automationUnavailableBody', {
  defaultMessage: 'It may have been deleted, or you may not have access to it.',
});

const AutomationUnavailableFlyout = ({ onClose }: { onClose: () => void }) => (
  <FlyoutTemplate
    type="overlay"
    ownFocus={false}
    session="start"
    historyKey={CONVERSATION_DETAILS_FLYOUT_HISTORY_KEY}
    onClose={onClose}
    flyoutMenuProps={{ title: HOSTED_FLYOUT_TITLE }}
    aria-label={HOSTED_FLYOUT_TITLE}
    data-test-subj="nightshiftAutomationFlyoutStatus"
  >
    <FlyoutTemplate.Body>
      <EuiEmptyPrompt
        iconType="warning"
        color="danger"
        title={<h3>{UNAVAILABLE_TITLE}</h3>}
        body={<p>{UNAVAILABLE_BODY}</p>}
        data-test-subj="nightshiftAutomationFlyoutError"
      />
    </FlyoutTemplate.Body>
  </FlyoutTemplate>
);

const AutomationFlyoutById = ({
  automationId,
  onClose,
}: {
  automationId?: string;
  onClose: () => void;
}) => {
  const [isRunsTab, setIsRunsTab] = useState(false);
  const { data, isError } = useFetchAutomations();
  const automations = useMemo(() => data?.automations ?? [], [data?.automations]);
  const [openedAt] = useState(() => Date.now());
  const { runRange, usedToday } = useAutomationUsage(
    automations,
    { start: 'now-48h', end: 'now' },
    openedAt
  );
  const automation = automations.find(({ id }) => id === automationId);

  if (!automation) {
    const isUnavailable = isError || automationId === undefined || data !== undefined;
    return isUnavailable ? <AutomationUnavailableFlyout onClose={onClose} /> : null;
  }
  return (
    <AutomationDetailFlyout
      embedded
      embeddedRunsTab={isRunsTab}
      onEmbeddedRunsTabChange={setIsRunsTab}
      automations={automations}
      automation={automation}
      canManage={false}
      usedToday={usedToday.get(automation.id) ?? 0}
      runRange={runRange}
      rangeLabel={listLabels.last48Hours}
      onClose={onClose}
      historyKey={CONVERSATION_DETAILS_FLYOUT_HISTORY_KEY}
    />
  );
};

export interface AutomationFlyoutHostProps {
  automationId?: string;
  onClose: () => void;
  coreStart: CoreStart;
  pluginsStart: NightshiftStartDependencies;
  ensureEbtEvents: () => Promise<void>;
}

/**
 * The automation flyout for a host outside the Nightshift app, such as an investigation opening
 * the automation that started it; loaded on demand, see `lazy_automation_flyout.tsx`. Brings the
 * providers the app root otherwise supplies.
 */
export const AutomationFlyoutHost = ({
  automationId,
  onClose,
  coreStart,
  pluginsStart,
  ensureEbtEvents,
}: AutomationFlyoutHostProps) => {
  const services = useMemo(() => ({ ...coreStart, ...pluginsStart }), [coreStart, pluginsStart]);
  const [queryClient] = useState(() => new QueryClient());
  const [isReady, setIsReady] = useState(false);

  useEffect(() => {
    let isCurrent = true;
    const markReady = () => {
      if (isCurrent) {
        setIsReady(true);
      }
    };
    ensureEbtEvents().then(markReady, markReady);
    return () => {
      isCurrent = false;
    };
  }, [ensureEbtEvents]);

  return (
    <KibanaContextProvider services={services}>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          {isReady && <AutomationFlyoutById automationId={automationId} onClose={onClose} />}
        </MemoryRouter>
      </QueryClientProvider>
    </KibanaContextProvider>
  );
};
