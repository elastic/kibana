/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useId } from 'react';
import { EuiAccordion, EuiIconTip, EuiLink, EuiText } from '@elastic/eui';
import { PreferenceFormattedDateFromPrimitive } from '../../../../common/components/formatted_date';
import { AI_SECURITY_SCOPE_ID } from '../../../../entity_analytics/components/ai_security/constants';
import type { useAssetEntityContext } from '../../../../entity_analytics/components/ai_security/hooks/use_asset_entity_context';
import type { SessionRecord } from '../../../../entity_analytics/components/ai_security/sessions/session_records';
import { useFlyoutApi } from '../../../use_flyout_api';
import { getLaunchMethod, getSessionTitle } from './session_preview';
import * as i18n from './translations';

type HostContext = ReturnType<typeof useAssetEntityContext>['hosts'];

interface HostLocation {
  readonly kind: 'host';
  readonly hostId?: string;
  readonly hostName?: string;
}

interface HostedServiceLocation {
  readonly kind: 'service';
  readonly name: string;
}

type Location = HostLocation | HostedServiceLocation;

const getLocation = (session: SessionRecord): Location | undefined => {
  const { kind, hostId, hostName, hostedService, processEntityId, sources } = session;
  if (kind === 'mcp_connection') return undefined;
  if (processEntityId && sources.includes('endpoint') && (hostId || hostName)) {
    return { kind: 'host', hostId, hostName };
  }
  if (hostedService) return { kind: 'service', name: hostedService };
};

const HostLink = ({
  hostId,
  hostName,
  entityId,
}: Pick<HostLocation, 'hostId' | 'hostName'> & { entityId?: string }) => {
  const { openHostFlyoutAsChild } = useFlyoutApi();
  const name = hostName ?? hostId ?? '';
  return hostId ? (
    <EuiLink
      onClick={() =>
        openHostFlyoutAsChild(
          {
            hostName: name,
            entityId: entityId ?? `host:${hostId}`,
            scopeId: AI_SECURITY_SCOPE_ID,
          },
          { useMainHistory: true }
        )
      }
      css={{ overflowWrap: 'anywhere' }}
      data-test-subj="aiAssetHost"
    >
      {name}
    </EuiLink>
  ) : (
    <>{name}</>
  );
};

const HostDetails = ({ host }: { host: NonNullable<ReturnType<HostContext['get']>> }) => {
  const hostMetadata = [host.os, host.cloudProvider, host.instanceId].filter(Boolean).join(' · ');
  const riskLevel = host.riskLevel && i18n.HOST_RISK_LEVEL(host.riskLevel);
  const riskScore = host.riskScore === undefined ? undefined : i18n.HOST_RISK_SCORE(host.riskScore);
  return (
    <>
      {(hostMetadata || riskLevel || riskScore) && (
        <EuiText size="xs" color="subdued" css={{ overflowWrap: 'anywhere' }}>
          {hostMetadata}
          {hostMetadata && (riskLevel || riskScore) && ' · '}
          {riskLevel ?? riskScore}
          {riskLevel && riskScore && (
            <>
              {' '}
              <EuiIconTip
                type="info"
                aria-label={riskScore}
                content={
                  <>
                    {riskScore}
                    {host.riskTimestamp && (
                      <>
                        {' · '}
                        <PreferenceFormattedDateFromPrimitive value={host.riskTimestamp} />
                      </>
                    )}
                  </>
                }
              />
            </>
          )}
        </EuiText>
      )}
    </>
  );
};

const KnownLocation = ({
  location,
  count,
  hosts,
}: {
  location: Location;
  count: string;
  hosts: HostContext;
}) => {
  const host = location.kind === 'host' && location.hostId ? hosts.get(location.hostId) : undefined;
  return (
    <>
      <EuiText size="s" css={{ overflowWrap: 'anywhere' }}>
        <strong>
          {location.kind === 'host' ? (
            <>
              {i18n.HOST_PROCESS_ON} <HostLink {...location} entityId={host?.entityId} />
            </>
          ) : (
            i18n.HOSTED_SERVICE(location.name)
          )}
        </strong>
      </EuiText>
      {host && <HostDetails host={host} />}
      <EuiText size="xs" color="subdued">
        {count}
      </EuiText>
    </>
  );
};

export const ExecutionLocations = ({
  sessions,
  hosts,
  partial,
  isLoading,
  isError,
}: {
  sessions: readonly SessionRecord[];
  hosts: HostContext;
  partial: boolean;
  isLoading: boolean;
  isError: boolean;
}) => {
  const accordionId = useId();
  const known = new Map<string, { location: Location; count: number }>();
  let unreported = 0;
  sessions.forEach((session) => {
    const location = getLocation(session);
    if (!location) {
      unreported++;
      return;
    }
    const key =
      location.kind === 'host'
        ? `host:${location.hostId ? `id:${location.hostId}` : `name:${location.hostName}`}`
        : `service:${location.name}`;
    const entry = known.get(key);
    if (!entry) {
      known.set(key, { location, count: 1 });
      return;
    }
    entry.count++;
    if (entry.location.kind === 'host' && !entry.location.hostName && location.kind === 'host') {
      entry.location = location;
    }
  });
  const locations = [...known].sort(([, a], [, b]) => b.count - a.count);
  const [first, ...rest] = locations;
  const countLabel = sessions.every(({ kind }) => kind === 'conversation')
    ? i18n.CONVERSATION_COUNT
    : i18n.SESSION_COUNT;

  if (isLoading) return <EuiText size="xs">{i18n.READING_LOCATIONS}</EuiText>;
  if (isError && sessions.length === 0) {
    return <EuiText size="xs">{i18n.LOCATIONS_UNAVAILABLE}</EuiText>;
  }
  if (sessions.length === 0 && !partial) {
    return <EuiText size="xs">{i18n.NO_EXECUTION_LOCATIONS}</EuiText>;
  }

  return (
    <>
      {first && (
        <KnownLocation
          location={first[1].location}
          hosts={hosts}
          count={countLabel(first[1].count)}
        />
      )}
      {rest.length > 0 && (
        <EuiAccordion id={accordionId} buttonContent={i18n.OTHER_LOCATIONS(rest.length)}>
          <ul css={{ maxBlockSize: '25vh', overflowY: 'auto' }}>
            {rest.map(([key, { location, count }]) => (
              <li key={key}>
                <KnownLocation location={location} hosts={hosts} count={countLabel(count)} />
              </li>
            ))}
          </ul>
        </EuiAccordion>
      )}
      {unreported > 0 && (
        <EuiText size="xs" color="subdued">
          {i18n.UNREPORTED_COUNT(unreported)}
        </EuiText>
      )}
      {partial && (
        <EuiText size="xs" color="subdued">
          {i18n.INCOMPLETE_LOCATIONS}
        </EuiText>
      )}
    </>
  );
};

export const SessionLocation = ({
  session,
  hosts,
}: {
  session: SessionRecord;
  hosts: HostContext;
}) => {
  const location = getLocation(session);
  if (!location) {
    return (
      <>
        {session.kind === 'conversation' && !session.firstPrompt && getSessionTitle(session) && (
          <>
            {i18n.PROMPT_UNREPORTED}
            {' · '}
          </>
        )}
        {i18n.LOCATION_UNREPORTED}
      </>
    );
  }
  if (location.kind === 'service') return <>{i18n.HOSTED_SERVICE(location.name)}</>;

  const launchMethod = getLaunchMethod(session);
  const entityId = location.hostId ? hosts.get(location.hostId)?.entityId : undefined;
  return (
    <>
      {launchMethod ? (
        <>
          {launchMethod}
          {' · '}
        </>
      ) : null}
      {session.userName ? i18n.LOCAL_USER_ON(session.userName) : i18n.HOST_PROCESS_ON}{' '}
      <HostLink {...location} entityId={entityId} />
    </>
  );
};
