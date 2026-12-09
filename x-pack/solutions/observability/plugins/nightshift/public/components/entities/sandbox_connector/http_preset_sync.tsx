/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { EuiButton, EuiFlexItem, EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { SandboxConnector } from '@kbn/nightshift-investigations-plugin/common';
import { useKibana } from '../../../hooks/use_kibana';
import type { ImportSource } from './http_presets';

interface PagerDutySummary {
  teams_read: number;
  services_read: number;
  teams_created: number;
  services_linked: number;
  errors: number;
}

interface RootlySummary {
  teams_created: number;
  teams_updated: number;
  services_linked: number;
  errors: number;
}

const describePagerDuty = (summary: PagerDutySummary) =>
  i18n.translate('xpack.nightshift.httpPresetSync.pagerdutyResult', {
    defaultMessage:
      'Found {teams} teams and {services} services; {newTeams} new team suggestions, {linked} services linked to a team.',
    values: {
      teams: summary.teams_read,
      services: summary.services_read,
      newTeams: summary.teams_created,
      linked: summary.services_linked,
    },
  });

const describeRootly = (summary: RootlySummary) =>
  i18n.translate('xpack.nightshift.httpPresetSync.rootlyResult', {
    defaultMessage:
      '{newTeams} new team suggestions, {updated} teams updated, {linked} services linked to a team.',
    values: {
      newTeams: summary.teams_created,
      updated: summary.teams_updated,
      linked: summary.services_linked,
    },
  });

/**
 * A flex item for a row of card actions. Runs the PagerDuty or Rootly ownership import with one of
 * the card's connectors (the service's own connector type, or an HTTP preset). The import reads the
 * service through that connector, so the key stays in Actions. It writes suggested owners and team
 * and service pages, so it only runs when the user clicks.
 */
export function ImportSyncButton({
  importer,
  service,
  typeId,
  connectors,
  assignedIds,
}: {
  importer: ImportSource;
  /** The card's title, e.g. "PagerDuty". */
  service: string;
  /** The card's type id, for test subjects. */
  typeId: string;
  connectors: SandboxConnector[];
  assignedIds: readonly string[];
}): React.ReactElement | null {
  const { notifications, nightshiftInvestigations } = useKibana().services;
  const investigationsClient = nightshiftInvestigations?.investigationsClient;
  const [isSyncing, setIsSyncing] = useState(false);
  const [lastResult, setLastResult] = useState<string | undefined>();
  // The one the agent uses when there are several.
  const connector = connectors.find(({ id }) => assignedIds.includes(id)) ?? connectors[0];
  if (!connector || !investigationsClient) return null;

  const sync = async () => {
    setIsSyncing(true);
    try {
      const body = { connector_id: connector.id };
      const { message, errors } =
        importer === 'pagerduty'
          ? await investigationsClient
              .fetch('POST /internal/nightshift/pagerduty/_import', {
                params: { body },
                signal: null,
              })
              .then((summary) => ({ message: describePagerDuty(summary), errors: summary.errors }))
          : await investigationsClient
              .fetch('POST /internal/nightshift/rootly/_import', { params: { body }, signal: null })
              .then((summary) => ({ message: describeRootly(summary), errors: summary.errors }));
      const title = i18n.translate('xpack.nightshift.httpPresetSync.doneTitle', {
        defaultMessage: '{service} synced',
        values: { service },
      });
      if (errors > 0) {
        notifications.toasts.addWarning({
          title,
          text: i18n.translate('xpack.nightshift.httpPresetSync.withErrors', {
            defaultMessage: '{message} {errors} pages could not be written.',
            values: { message, errors },
          }),
        });
      } else {
        notifications.toasts.addSuccess({ title, text: message });
      }
      setLastResult(
        i18n.translate('xpack.nightshift.httpPresetSync.lastResult', {
          defaultMessage: 'Last sync {time}: {message}',
          values: { time: new Date().toLocaleTimeString(), message },
        })
      );
    } catch (error) {
      notifications.toasts.addError(error as Error, {
        title: i18n.translate('xpack.nightshift.httpPresetSync.error', {
          defaultMessage: 'Could not sync {service}. Check the API key on connector {name}.',
          values: { service, name: connector.name },
        }),
      });
    } finally {
      setIsSyncing(false);
    }
  };

  return (
    <>
      <EuiFlexItem grow={false}>
        <EuiButton
          size="s"
          color="text"
          iconType="refresh"
          isLoading={isSyncing}
          onClick={() => void sync()}
          aria-label={i18n.translate('xpack.nightshift.httpPresetSync.ariaLabel', {
            defaultMessage: 'Sync {service} now',
            values: { service },
          })}
          data-test-subj={`${typeId}-sync`}
        >
          {i18n.translate('xpack.nightshift.httpPresetSync.button', {
            defaultMessage: 'Sync now',
          })}
        </EuiButton>
      </EuiFlexItem>
      {lastResult && (
        <EuiFlexItem css={{ flexBasis: '100%' }}>
          <EuiText size="xs" color="subdued" data-test-subj={`${typeId}-lastSync`}>
            <p>{lastResult}</p>
          </EuiText>
        </EuiFlexItem>
      )}
    </>
  );
}
