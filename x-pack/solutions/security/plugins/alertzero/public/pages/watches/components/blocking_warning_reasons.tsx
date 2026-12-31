/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiLink } from '@elastic/eui';
import type { CoreStart } from '@kbn/core/public';
import { FormattedMessage } from '@kbn/i18n-react';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { Worker, WorkerBlockingReason } from '@kbn/alertzero-common';
import { FeatureSettingsLink } from './feature_settings_link';
import type { WorkerWarningReason } from './worker_warning_content';
import * as settingsI18n from '../settings_translations';

interface AppLinkProps {
  appId: string;
  path?: string;
  label: string;
  dataTestSubj: string;
}

const AppLink: React.FC<AppLinkProps> = ({ appId, path, label, dataTestSubj }) => {
  const {
    services: { application },
  } = useKibana<CoreStart>();
  return (
    <EuiLink
      href={application.getUrlForApp(appId, { path })}
      target="_blank"
      external
      data-test-subj={dataTestSubj}
    >
      {label}
    </EuiLink>
  );
};

interface ReasonContext {
  workerId: string;
  withLink: boolean;
}

/**
 * One warning per blocking reason, naming the dependency and where to set it up; a new reason
 * without its warning fails the build. Tooltips can't hold a working link, so only interactive
 * surfaces (`withLink`) get one.
 */
const BLOCKING_REASON_WARNINGS = {
  no_model: ({ workerId, withLink }) =>
    withLink ? (
      <FormattedMessage
        id="xpack.alertzero.watches.settings.worker.blockingReason.noModel"
        defaultMessage="Some AI-powered steps in this Worker may not be configured. Check {featureSettingsLink}."
        values={{
          featureSettingsLink: (
            <FeatureSettingsLink data-test-subj={`alertZeroWorkerNoModelLink-${workerId}`} />
          ),
        }}
      />
    ) : (
      settingsI18n.NO_MODEL_REASON_PLAIN
    ),
  context_engine_disabled: ({ workerId, withLink }) =>
    withLink ? (
      <FormattedMessage
        id="xpack.alertzero.watches.settings.worker.blockingReason.contextEngineDisabled"
        defaultMessage="This Worker needs Context Engine, which is off. Turn on contextEngine:enabled in {advancedSettingsLink}."
        values={{
          advancedSettingsLink: (
            <AppLink
              appId="management"
              path={`/kibana/settings?query=${encodeURIComponent('Context Engine')}`}
              label={settingsI18n.ADVANCED_SETTINGS_LINK}
              dataTestSubj={`alertZeroWorkerContextEngineLink-${workerId}`}
            />
          ),
        }}
      />
    ) : (
      settingsI18n.CONTEXT_ENGINE_REASON_PLAIN
    ),
  elastic_defend_missing: ({ workerId, withLink }) =>
    withLink ? (
      <FormattedMessage
        id="xpack.alertzero.watches.settings.worker.blockingReason.elasticDefendMissing"
        defaultMessage="This Worker needs Elastic Defend, and no Elastic Defend policy exists. Add the Elastic Defend integration in {integrationsLink}."
        values={{
          integrationsLink: (
            <AppLink
              appId="integrations"
              path="/detail/endpoint/overview"
              label={settingsI18n.INTEGRATIONS_LINK}
              dataTestSubj={`alertZeroWorkerElasticDefendLink-${workerId}`}
            />
          ),
        }}
      />
    ) : (
      settingsI18n.ELASTIC_DEFEND_REASON_PLAIN
    ),
} as const satisfies Record<WorkerBlockingReason, (context: ReasonContext) => React.ReactNode>;

/** Warning reasons for a Worker's `blockingReasons`, one per reason. */
export const getBlockingWarningReasons = (
  worker: Pick<Worker, 'id' | 'blockingReasons'>,
  { withLink }: { withLink: boolean }
): WorkerWarningReason[] =>
  worker.blockingReasons.map((reason) => ({
    id: reason,
    message: BLOCKING_REASON_WARNINGS[reason]({ workerId: worker.id, withLink }),
  }));
