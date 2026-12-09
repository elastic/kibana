/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButtonEmpty,
  EuiCodeBlock,
  EuiCopy,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutHeader,
  EuiSpacer,
  EuiText,
  EuiTitle,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React, { useState } from 'react';
import { useKibana } from '../../hooks/use_kibana';
import { ToolbarButton } from './list_controls';

/**
 * "Manage with the API": the calls a person or a script makes to do what these pages do, filled in
 * for the record on screen. Only routes that exist are shown. It never shows or asks for a key: the
 * examples read it from $API_KEY.
 */

export interface ApiTarget {
  entity: 'team' | 'service';
  /** The record's id; absent on the lists. */
  id?: string;
}

const HEADERS = `  -H "Authorization: ApiKey $API_KEY" \\
  -H "kbn-xsrf: true" -H "x-elastic-internal-origin: kibana"`;
const JSON_HEADER = `  -H "Content-Type: application/json"`;

const curl = (method: string, path: string, body?: string) =>
  [
    `curl -X ${method} "$KIBANA_URL${path}" \\`,
    body ? `${HEADERS} \\\n${JSON_HEADER} \\` : HEADERS,
    ...(body ? [`  -d '${body}'`] : []),
  ].join('\n');

const pathId = (id: string) => encodeURIComponent(id);

export interface ApiExample {
  key: string;
  title: string;
  code: string;
}

/** The examples, filled in for the record when there is one. Exported for tests. */
export const buildApiExamples = ({ entity, id }: ApiTarget, kibanaUrl: string): ApiExample[] => {
  const collection = entity === 'team' ? 'teams' : 'services';
  const recordId = id ?? (entity === 'team' ? 'checkout' : 'payments-api');
  const examples: ApiExample[] = [
    {
      key: 'url',
      title: i18n.translate('xpack.nightshift.apiFlyout.setUrl', {
        defaultMessage: 'Point at this Kibana',
      }),
      code: `export KIBANA_URL="${kibanaUrl}"\n# Create the key in Stack Management > API keys, then: export API_KEY=...`,
    },
    {
      key: 'list',
      title: i18n.translate('xpack.nightshift.apiFlyout.list', {
        defaultMessage: 'List what needs review',
      }),
      code: curl('GET', `/internal/ownership/${collection}?status=suggested`),
    },
    {
      key: 'get',
      title: i18n.translate('xpack.nightshift.apiFlyout.get', { defaultMessage: 'Read it' }),
      code: curl('GET', `/internal/ownership/${collection}/${pathId(recordId)}`),
    },
    entity === 'team'
      ? {
          key: 'create',
          title: i18n.translate('xpack.nightshift.apiFlyout.createTeam', {
            defaultMessage: 'Create a team (accepted straight away)',
          }),
          code: curl(
            'POST',
            '/internal/ownership/teams',
            '{"name": "Checkout", "slack_channel": "#checkout-oncall", "pagerduty": "Checkout Primary"}'
          ),
        }
      : {
          key: 'create',
          title: i18n.translate('xpack.nightshift.apiFlyout.createService', {
            defaultMessage: 'Create a service (accepted straight away)',
          }),
          code: curl(
            'POST',
            '/internal/ownership/services',
            '{"name": "payments-api", "team": "checkout", "telemetry_names": ["payments-api"]}'
          ),
        },
    {
      key: 'patch',
      title: i18n.translate('xpack.nightshift.apiFlyout.patch', {
        defaultMessage: 'Change fields',
      }),
      code: curl(
        'PATCH',
        `/internal/ownership/${collection}/${pathId(recordId)}`,
        entity === 'team' ? '{"slack_channel": "#checkout-oncall"}' : '{"team": "checkout"}'
      ),
    },
    {
      key: 'accept',
      title: i18n.translate('xpack.nightshift.apiFlyout.accept', {
        defaultMessage: 'Accept a suggestion (or one suggested value, with its suggestion_id)',
      }),
      code: curl(
        'POST',
        `/internal/ownership/${collection}/${pathId(recordId)}/_accept`,
        '{"suggestion_id": "<id from the record>"}'
      ),
    },
    {
      key: 'dismiss',
      title: i18n.translate('xpack.nightshift.apiFlyout.dismiss', {
        defaultMessage: 'Dismiss it, or keep the current value of a field',
      }),
      code: curl('POST', `/internal/ownership/${collection}/${pathId(recordId)}/_dismiss`, '{}'),
    },
    {
      key: 'observation',
      title: i18n.translate('xpack.nightshift.apiFlyout.observation', {
        defaultMessage: 'Report what was seen (creates a suggestion, never an accepted value)',
      }),
      code: curl(
        'POST',
        '/internal/ownership/observations',
        entity === 'team'
          ? `{"entity": "team", "name": "${recordId}", "field": "slack_channel", "value": "#checkout-oncall", "source": "my-agent", "evidence": "Escalation on 8 Dec used this channel"}`
          : `{"entity": "service", "name": "${recordId}", "field": "owner", "value": "Checkout", "source": "my-agent", "evidence": "Listed under Checkout in the runbook"}`
      ),
    },
  ];
  return examples;
};

const CopyBlock = ({ example }: { example: ApiExample }) => (
  <div data-test-subj={`nightshiftApiExample-${example.key}`}>
    <EuiFlexGroup alignItems="center" justifyContent="spaceBetween" responsive={false}>
      <EuiFlexItem>
        <EuiText size="s">
          <strong>{example.title}</strong>
        </EuiText>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiCopy textToCopy={example.code}>
          {(copy) => (
            <EuiButtonEmpty
              size="xs"
              iconType="copy"
              onClick={copy}
              data-test-subj={`nightshiftApiCopy-${example.key}`}
            >
              {i18n.translate('xpack.nightshift.apiFlyout.copy', { defaultMessage: 'Copy' })}
            </EuiButtonEmpty>
          )}
        </EuiCopy>
      </EuiFlexItem>
    </EuiFlexGroup>
    <EuiCodeBlock language="bash" fontSize="s" paddingSize="s" whiteSpace="pre">
      {example.code}
    </EuiCodeBlock>
    <EuiSpacer size="m" />
  </div>
);

/** The Kibana base URL the examples call, including the space. */
export const useKibanaUrl = (): string => {
  const { http } = useKibana().services;
  return `${window.location.origin}${http.basePath.get()}`;
};

/** The routes, examples and what agents may do for a record: the API tab of an edit view. */
export const ApiInstructions = ({ target }: { target: ApiTarget }) => {
  const examples = buildApiExamples(target, useKibanaUrl());
  return (
    <div data-test-subj="nightshiftApiInstructions">
      <EuiTitle size="xs">
        <h3>
          {i18n.translate('xpack.nightshift.apiFlyout.forPeople', {
            defaultMessage: 'For people and scripts',
          })}
        </h3>
      </EuiTitle>
      <EuiText size="s">
        <p>
          {i18n.translate('xpack.nightshift.apiFlyout.intro', {
            defaultMessage:
              'Writes through the API do what this page does: they are accepted straight away and record who made them. Use an API key with Nightshift "All". These internal routes need the two headers shown. Services take the same calls under /internal/ownership/services; to accept or dismiss one suggested owner, send {teamBody}.',
            values: { teamBody: '{"team": "<team id>"}' },
          })}
        </p>
      </EuiText>
      <EuiSpacer size="m" />
      {examples.map((example) => (
        <CopyBlock key={example.key} example={example} />
      ))}
      <EuiTitle size="xs">
        <h3>
          {i18n.translate('xpack.nightshift.apiFlyout.forAgents', {
            defaultMessage: 'For agents',
          })}
        </h3>
      </EuiTitle>
      <EuiText size="s" data-test-subj="nightshiftApiForAgents">
        <ul>
          <li>
            {i18n.translate('xpack.nightshift.apiFlyout.agentsReport', {
              defaultMessage:
                'Agents report what they saw. They cannot accept, edit accepted values or dismiss.',
            })}
          </li>
          <li>
            {i18n.translate('xpack.nightshift.apiFlyout.agentsTool', {
              defaultMessage:
                "Nightshift's agent has the tool ownership.report, which only posts observations.",
            })}
          </li>
          <li>
            {i18n.translate('xpack.nightshift.apiFlyout.agentsOther', {
              defaultMessage:
                'Other agents and scripts call POST /internal/ownership/observations with a key that has Nightshift "Read". The same key gets 403 on create, change, _accept and _dismiss, which need "All".',
            })}
          </li>
        </ul>
      </EuiText>
    </div>
  );
};

export const ApiFlyout = ({ target, onClose }: { target: ApiTarget; onClose: () => void }) => {
  const titleId = useGeneratedHtmlId();
  return (
    <EuiFlyout
      onClose={onClose}
      size="m"
      ownFocus
      // Opened from a team's or service's flyout too: it stands on its own, outside that session.
      session="never"
      aria-labelledby={titleId}
      data-test-subj="nightshiftApiFlyout"
    >
      <EuiFlyoutHeader hasBorder>
        <EuiTitle size="s">
          <h2 id={titleId}>
            {target.id
              ? i18n.translate('xpack.nightshift.apiFlyout.titleFor', {
                  defaultMessage: 'Manage with the API · {id}',
                  values: { id: target.id },
                })
              : i18n.translate('xpack.nightshift.apiFlyout.title', {
                  defaultMessage: 'Manage with the API',
                })}
          </h2>
        </EuiTitle>
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        <ApiInstructions target={target} />
      </EuiFlyoutBody>
    </EuiFlyout>
  );
};

/** The "Manage with the API" button, with its flyout. */
export const ManageWithApiButton = ({
  target,
  compact = false,
}: {
  target: ApiTarget;
  /** An icon button with the label as tooltip, for a narrow list. */
  compact?: boolean;
}) => {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      <ToolbarButton
        compact={compact}
        color="text"
        iconType="code"
        label={i18n.translate('xpack.nightshift.apiFlyout.button', {
          defaultMessage: 'Manage with the API',
        })}
        onClick={() => setIsOpen(true)}
        testSubject="nightshiftManageWithApi"
      />
      {isOpen ? <ApiFlyout target={target} onClose={() => setIsOpen(false)} /> : null}
    </>
  );
};
