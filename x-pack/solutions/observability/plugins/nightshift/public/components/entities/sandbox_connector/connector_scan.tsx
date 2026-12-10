/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { useHistory } from 'react-router-dom';
import moment from 'moment';
import {
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLink,
  EuiLoadingSpinner,
  EuiText,
  EuiToolTip,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import {
  SCAN_SOURCE_BY_CONNECTOR_TYPE,
  type ConnectorScans,
  type SandboxConnector,
  type ScanSource,
} from '@kbn/nightshift-investigations-plugin/common';
import {
  countsSummary,
  describeRunning,
  foundPath,
  reviewPath,
  sourceLabel,
} from '../../../data/source_scan/scan_summary';
import { useIsStartingSourceScan } from '../../../data/source_scan/use_source_scan';
import { presetOf } from './http_presets';
import { AgentActionMenu } from '../../ui/agent_action_menu';
import type { AgentHandlers } from '../../ui/agent_action_menu';

const TYPE_LABELS: Readonly<Record<string, string>> = {
  '.github': 'GitHub',
  '.pagerduty_mcp': 'PagerDuty',
  '.rootly': 'Rootly',
  '.elasticsearch': 'Elasticsearch',
  '.http': 'HTTP',
};

/**
 * The source a connector can be scanned for: its own type, or an HTTP connector whose name says
 * PagerDuty or Rootly (the rule the importers use).
 */
export const scanSourceOf = (connector: SandboxConnector): ScanSource | undefined => {
  const native = SCAN_SOURCE_BY_CONNECTOR_TYPE[connector.connector_type_id];
  if (native) return native;
  const importer = presetOf(connector)?.importer;
  return importer;
};

/** A readable type: GitHub, PagerDuty, Rootly, Elasticsearch, HTTP, else the registry's title. */
export const connectorTypeLabel = (connector: SandboxConnector, registryTitle?: string): string => {
  const source = scanSourceOf(connector);
  // An Elasticsearch connector is the type "Elasticsearch", not the local scan's "Elasticsearch data".
  if (source && connector.connector_type_id !== '.elasticsearch') return sourceLabel(source);
  return TYPE_LABELS[connector.connector_type_id] ?? registryTitle ?? connector.connector_type_id;
};

const ago = (iso?: string) => (iso ? moment(iso).fromNow() : '');

/** A quiet line under the connector's name about its latest scan. Nothing when it has none. */
export function ConnectorScanLine({
  connector,
  scan,
  onRescan,
}: {
  connector: SandboxConnector;
  scan: ConnectorScans | undefined;
  onRescan: () => void;
}): React.ReactElement | null {
  const history = useHistory();
  const go = (path: string) => history?.push(path);
  const source = scanSourceOf(connector);
  const isStarting = useIsStartingSourceScan(source ?? 'github') && source !== undefined;
  if (isStarting) {
    return (
      <EuiFlexGroup
        gutterSize="s"
        alignItems="center"
        responsive={false}
        data-test-subj={`nightshiftConnectorScan-${connector.id}-starting`}
      >
        <EuiFlexItem grow={false}>
          <EuiLoadingSpinner size="s" />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiText size="xs" color="subdued" role="status">
            {i18n.translate('xpack.nightshift.connectorScan.starting', {
              defaultMessage: 'Starting scan…',
            })}
          </EuiText>
        </EuiFlexItem>
      </EuiFlexGroup>
    );
  }
  if (!scan) return null;
  const { latest } = scan;
  const testSubj = `nightshiftConnectorScan-${connector.id}`;
  // One line, always: the text gives way (ellipsis, the whole of it in the tooltip) and the
  // links, which are what people click, never shrink or wrap.
  const link = (label: string, onClick: () => void, id: string) => (
    <EuiFlexItem grow={false} css={{ flexShrink: 0, whiteSpace: 'nowrap' }}>
      <EuiLink onClick={onClick} data-test-subj={`${testSubj}-${id}`}>
        <EuiText size="xs" component="span">
          {label}
        </EuiText>
      </EuiLink>
    </EuiFlexItem>
  );
  const line = (children: React.ReactNode) => (
    <EuiFlexGroup
      gutterSize="s"
      alignItems="center"
      wrap={false}
      responsive={false}
      css={{ minWidth: 0, flexWrap: 'nowrap', overflow: 'hidden' }}
      data-test-subj={testSubj}
      data-scan-state={latest.state}
    >
      {children}
    </EuiFlexGroup>
  );
  const text = (value: string, color: 'subdued' | 'danger' | 'warning' = 'subdued') => (
    <EuiFlexItem grow css={{ minWidth: 0 }}>
      <EuiText
        size="xs"
        color={color}
        title={value}
        css={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 }}
      >
        {value}
      </EuiText>
    </EuiFlexItem>
  );
  const icon = (type: 'warning', color: 'danger' | 'warning') => (
    <EuiFlexItem grow={false} css={{ flexShrink: 0 }}>
      <EuiIcon type={type} color={color} size="s" aria-hidden={true} />
    </EuiFlexItem>
  );

  switch (latest.state) {
    case 'running':
      return line(
        <>
          <EuiFlexItem grow={false} css={{ flexShrink: 0 }}>
            <EuiLoadingSpinner size="s" />
          </EuiFlexItem>
          {text(describeRunning(latest))}
        </>
      );
    case 'done': {
      const counts = countsSummary(latest);
      return line(
        <>
          {text(
            [
              i18n.translate('xpack.nightshift.connectorScan.scanned', {
                defaultMessage: 'Scanned {when}',
                values: { when: ago(latest.finished_at ?? latest.started_at) },
              }),
              counts,
            ]
              .filter(Boolean)
              .join(' · ')
          )}
          {link(
            i18n.translate('xpack.nightshift.connectorScan.seeFound', {
              defaultMessage: 'See what we found',
            }),
            () => go(foundPath(latest)),
            'seeFound'
          )}
          {link(
            i18n.translate('xpack.nightshift.connectorScan.rescan', { defaultMessage: 'Rescan' }),
            onRescan,
            'rescan'
          )}
        </>
      );
    }
    case 'failed': {
      const reason =
        latest.error && latest.error.length <= 80
          ? latest.error
          : i18n.translate('xpack.nightshift.connectorScan.checkKey', {
              defaultMessage: 'check the API key',
            });
      return line(
        <>
          {icon('warning', 'danger')}
          {text(
            i18n.translate('xpack.nightshift.connectorScan.failed', {
              defaultMessage: 'Failed {when} · {reason}',
              values: { when: ago(latest.finished_at ?? latest.started_at), reason },
            }),
            'danger'
          )}
          {link(
            i18n.translate('xpack.nightshift.connectorScan.retry', { defaultMessage: 'Retry' }),
            onRescan,
            'retry'
          )}
        </>
      );
    }
    case 'interrupted':
      return line(
        <>
          {icon('warning', 'warning')}
          {text(
            i18n.translate('xpack.nightshift.connectorScan.interrupted', {
              defaultMessage: 'Interrupted · Kibana restarted during the scan',
            }),
            'warning'
          )}
          {link(
            i18n.translate('xpack.nightshift.connectorScan.runAgain', {
              defaultMessage: 'Run again',
            }),
            onRescan,
            'runAgain'
          )}
        </>
      );
    default:
      return line(
        text(
          i18n.translate('xpack.nightshift.connectorScan.stopped', { defaultMessage: 'Stopped' })
        )
      );
  }
}

/** Row actions for scanning: Ask, Stop (running), Review suggestions (done) and Rescan. */
export function ConnectorScanActions({
  connector,
  source,
  scan,
  onAsk,
  onRescan,
  onStop,
  isBusy,
}: {
  connector: SandboxConnector;
  source: ScanSource | undefined;
  scan: ConnectorScans | undefined;
  /** The sparkles "Guide Nightshift" button: talk to the agent, or copy instructions. */
  onAsk: AgentHandlers;
  onRescan: () => void;
  onStop: () => void;
  isBusy: boolean;
}): React.ReactElement {
  const history = useHistory();
  const state = scan?.latest.state;
  const button = (
    label: string,
    iconType: string,
    onClick: () => void,
    id: string,
    isDisabled = false
  ) => (
    <EuiToolTip content={label} disableScreenReaderOutput>
      <EuiButtonIcon
        iconType={iconType}
        color="text"
        aria-label={label}
        isDisabled={isDisabled}
        onClick={onClick}
        data-test-subj={`nightshiftConnector${id}-${connector.id}`}
      />
    </EuiToolTip>
  );
  return (
    <EuiFlexGroup gutterSize="none" responsive={false} justifyContent="flexEnd">
      <EuiFlexItem grow={false}>
        <AgentActionMenu
          onTalk={onAsk.onTalk}
          onCopy={onAsk.onCopy}
          button={(toggle) =>
            button(
              i18n.translate('xpack.nightshift.connectorScan.ask', {
                defaultMessage: 'Guide Nightshift to gather context',
              }),
              'sparkles',
              toggle,
              'Ask'
            )
          }
        />
      </EuiFlexItem>
      {state === 'running' && scan && (
        <EuiFlexItem grow={false}>
          {button(
            i18n.translate('xpack.nightshift.connectorScan.stop', { defaultMessage: 'Stop scan' }),
            'stop',
            onStop,
            'Stop'
          )}
        </EuiFlexItem>
      )}
      {state === 'done' && scan && (
        <EuiFlexItem grow={false}>
          {button(
            i18n.translate('xpack.nightshift.connectorScan.review', {
              defaultMessage: 'Review suggestions',
            }),
            'eye',
            () => history?.push(reviewPath(scan.latest)),
            'Review'
          )}
        </EuiFlexItem>
      )}
      {source && state !== 'running' && (
        <EuiFlexItem grow={false}>
          {button(
            i18n.translate('xpack.nightshift.connectorScan.rescanAction', {
              defaultMessage: 'Rescan',
            }),
            'refresh',
            onRescan,
            'Rescan',
            isBusy
          )}
        </EuiFlexItem>
      )}
    </EuiFlexGroup>
  );
}

/** What the agent opens with: it asks where to look, then fills the wiki and graph as it finds things. */
export const askAboutSource = (name: string): string =>
  i18n.translate('xpack.nightshift.connectorScan.askMessage', {
    defaultMessage: 'Help me gather context from {name}',
    values: { name },
  });
