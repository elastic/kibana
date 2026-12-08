/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiBadge,
  EuiButton,
  EuiButtonEmpty,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiForm,
  EuiFormRow,
  EuiLink,
  EuiModal,
  EuiModalBody,
  EuiModalFooter,
  EuiModalHeader,
  EuiModalHeaderTitle,
  EuiText,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { teamPath, servicePath } from '../../../common/ownership_urls';
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import { useKibana } from '../../../hooks/use_kibana';
import { useOwnershipApiActions } from '../../../data/ownership/use_ownership_api';
import { nameKey, type KnowledgeGraph, type KnowledgeNode } from './knowledge_graph';

/** What the form starts with, read from the wiki entry: name, services it mentions, a Slack channel. */
export interface RecordPrefill {
  name: string;
  aliases: string;
  /** Services the entry links to; shown for the team, not added. */
  services: string[];
  slackChannel: string;
  telemetryNames: string;
}

const SLACK_CHANNEL = /#[a-z0-9][a-z0-9_-]{1,79}/i;

export const prefillFromEntry = (graph: KnowledgeGraph, node: KnowledgeNode): RecordPrefill => {
  const services = [...(graph.neighbours.get(node.id) ?? [])]
    .map((id) => graph.byId.get(id))
    .filter((neighbour): neighbour is KnowledgeNode => neighbour?.kind === 'service')
    .map((service) => service.label);
  return {
    name: node.label,
    aliases: '',
    services,
    slackChannel:
      SLACK_CHANNEL.exec(`${node.description ?? ''} ${node.searchText ?? ''}`)?.[0] ?? '',
    telemetryNames: node.kind === 'service' ? (node.service ?? node.label) : '',
  };
};

const splitList = (value: string) =>
  value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

/** "Add to Teams / Services": a form filled from the entry that saves an accepted record. */
export const AddRecordModal = ({
  kind,
  prefill,
  onClose,
}: {
  kind: 'team' | 'service';
  prefill: RecordPrefill;
  onClose: () => void;
}) => {
  const titleId = useGeneratedHtmlId();
  const { createTeam, createService } = useOwnershipApiActions();
  const [values, setValues] = useState(prefill);
  const isSaving = createTeam.isLoading || createService.isLoading;
  const set = (patch: Partial<RecordPrefill>) => setValues({ ...values, ...patch });
  const save = async () => {
    try {
      if (kind === 'team') {
        await createTeam.mutateAsync({
          name: values.name.trim(),
          ...(splitList(values.aliases).length > 0 ? { aliases: splitList(values.aliases) } : {}),
          ...(values.slackChannel.trim() ? { slack_channel: values.slackChannel.trim() } : {}),
        });
      } else {
        await createService.mutateAsync({
          name: values.name.trim(),
          ...(splitList(values.telemetryNames).length > 0
            ? { telemetry_names: splitList(values.telemetryNames) }
            : {}),
        });
      }
      onClose();
    } catch {
      // The write's own toast says what went wrong; the form stays open to retry.
    }
  };
  return (
    <EuiModal
      onClose={onClose}
      aria-labelledby={titleId}
      data-test-subj="nightshiftKnowledgeAddRecord"
    >
      <EuiModalHeader>
        <EuiModalHeaderTitle id={titleId}>
          {kind === 'team'
            ? i18n.translate('xpack.nightshift.knowledge.record.addTeamTitle', {
                defaultMessage: 'Add to Teams',
              })
            : i18n.translate('xpack.nightshift.knowledge.record.addServiceTitle', {
                defaultMessage: 'Add to Services',
              })}
        </EuiModalHeaderTitle>
      </EuiModalHeader>
      <EuiModalBody>
        <EuiForm component="form">
          <EuiFormRow
            label={i18n.translate('xpack.nightshift.knowledge.record.name', {
              defaultMessage: 'Name',
            })}
            fullWidth
          >
            <EuiFieldText
              fullWidth
              value={values.name}
              onChange={(event) => set({ name: event.target.value })}
              data-test-subj="nightshiftKnowledgeAddRecord-name"
            />
          </EuiFormRow>
          {kind === 'team' ? (
            <>
              <EuiFormRow
                label={i18n.translate('xpack.nightshift.knowledge.record.aliases', {
                  defaultMessage: 'Aliases (comma separated)',
                })}
                fullWidth
              >
                <EuiFieldText
                  fullWidth
                  value={values.aliases}
                  onChange={(event) => set({ aliases: event.target.value })}
                  data-test-subj="nightshiftKnowledgeAddRecord-aliases"
                />
              </EuiFormRow>
              <EuiFormRow
                label={i18n.translate('xpack.nightshift.knowledge.record.slack', {
                  defaultMessage: 'Slack channel',
                })}
                fullWidth
              >
                <EuiFieldText
                  fullWidth
                  value={values.slackChannel}
                  onChange={(event) => set({ slackChannel: event.target.value })}
                  data-test-subj="nightshiftKnowledgeAddRecord-slack"
                />
              </EuiFormRow>
              {values.services.length > 0 ? (
                <EuiText size="xs" color="subdued">
                  {i18n.translate('xpack.nightshift.knowledge.record.mentions', {
                    defaultMessage: 'The entry mentions: {services}',
                    values: { services: values.services.join(', ') },
                  })}
                </EuiText>
              ) : null}
            </>
          ) : (
            <EuiFormRow
              label={i18n.translate('xpack.nightshift.knowledge.record.telemetry', {
                defaultMessage: 'Names in service.name (comma separated)',
              })}
              fullWidth
            >
              <EuiFieldText
                fullWidth
                value={values.telemetryNames}
                onChange={(event) => set({ telemetryNames: event.target.value })}
                data-test-subj="nightshiftKnowledgeAddRecord-telemetry"
              />
            </EuiFormRow>
          )}
        </EuiForm>
      </EuiModalBody>
      <EuiModalFooter>
        <EuiButtonEmpty onClick={onClose}>
          {i18n.translate('xpack.nightshift.knowledge.record.cancel', { defaultMessage: 'Cancel' })}
        </EuiButtonEmpty>
        <EuiButton
          fill
          isLoading={isSaving}
          isDisabled={values.name.trim().length === 0}
          onClick={save}
          data-test-subj="nightshiftKnowledgeAddRecordSave"
        >
          {i18n.translate('xpack.nightshift.knowledge.record.save', { defaultMessage: 'Add' })}
        </EuiButton>
      </EuiModalFooter>
    </EuiModal>
  );
};

/**
 * The header of a team or service entry: one of three states, so it is always clear whether a
 * record sits behind it. Accepted: a summary and a link to the record. Suggested: Accept and Review.
 * No record: "Wiki only" and a button that adds one.
 */
export const RecordHeader = ({
  graph,
  node,
  canManage,
}: {
  graph: KnowledgeGraph;
  node: KnowledgeNode;
  canManage: boolean;
}) => {
  const { application } = useKibana().services;
  const { acceptTeam, acceptService } = useOwnershipApiActions();
  const [isAdding, setIsAdding] = useState(false);
  const isTeam = node.kind === 'team';
  const noun = isTeam ? 'team' : 'service';
  const state = node.record ?? 'none';
  const href = application.getUrlForApp(NIGHTSHIFT_APP_ID, {
    path: isTeam ? teamPath(node.teamSlug ?? '') : servicePath(node.service ?? node.label),
  });
  const owned = isTeam
    ? graph.edges.filter((edge) => edge.kind === 'owns' && edge.source === node.id).length
    : 0;
  const entries = [...(graph.neighbours.get(node.id) ?? [])]
    .map((id) => graph.byId.get(id))
    .filter(
      (neighbour) => neighbour && neighbour.kind !== 'team' && neighbour.kind !== 'service'
    ).length;
  const accept = () =>
    isTeam
      ? acceptTeam.mutate({ id: node.teamSlug ?? nameKey(node.label) })
      : acceptService.mutate({ id: nameKey(node.service ?? node.label) });

  return (
    <EuiFlexGroup
      gutterSize="s"
      alignItems="center"
      responsive={false}
      wrap
      data-test-subj={`nightshiftKnowledgeRecord-${state}`}
    >
      {state === 'accepted' ? (
        <>
          <EuiFlexItem grow={false}>
            <EuiText size="s">
              {isTeam
                ? i18n.translate('xpack.nightshift.knowledge.record.teamSummary', {
                    defaultMessage:
                      '{owned, plural, =0 {} one {Owns # service · } other {Owns # services · }}{entries, plural, =0 {nothing written yet} one {# entry} other {# entries}}',
                    values: { owned, entries },
                  })
                : i18n.translate('xpack.nightshift.knowledge.record.serviceSummary', {
                    defaultMessage:
                      '{entries, plural, =0 {Nothing written yet} one {# entry} other {# entries}}',
                    values: { entries },
                  })}
            </EuiText>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiLink href={href} data-test-subj="nightshiftKnowledgeRecordOpen">
              {isTeam
                ? i18n.translate('xpack.nightshift.knowledge.record.openTeam', {
                    defaultMessage: 'Open team →',
                  })
                : i18n.translate('xpack.nightshift.knowledge.record.openService', {
                    defaultMessage: 'Open service →',
                  })}
            </EuiLink>
          </EuiFlexItem>
        </>
      ) : null}
      {state === 'suggested' ? (
        <>
          <EuiFlexItem grow={false}>
            <EuiBadge color="hollow">
              {i18n.translate('xpack.nightshift.knowledge.record.suggested', {
                defaultMessage: 'Suggested',
              })}
            </EuiBadge>
          </EuiFlexItem>
          {canManage ? (
            <EuiFlexItem grow={false}>
              <EuiButton
                size="s"
                iconType="check"
                onClick={accept}
                data-test-subj="nightshiftKnowledgeRecordAccept"
              >
                {i18n.translate('xpack.nightshift.knowledge.record.accept', {
                  defaultMessage: 'Accept {noun}',
                  values: { noun },
                })}
              </EuiButton>
            </EuiFlexItem>
          ) : null}
          <EuiFlexItem grow={false}>
            <EuiLink href={href} data-test-subj="nightshiftKnowledgeRecordReview">
              {i18n.translate('xpack.nightshift.knowledge.record.review', {
                defaultMessage: 'Review →',
              })}
            </EuiLink>
          </EuiFlexItem>
        </>
      ) : null}
      {state === 'none' ? (
        <>
          <EuiFlexItem grow={false}>
            <EuiBadge color="hollow">
              {i18n.translate('xpack.nightshift.knowledge.record.wikiOnly', {
                defaultMessage: 'Wiki only',
              })}
            </EuiBadge>
          </EuiFlexItem>
          {canManage ? (
            <EuiFlexItem grow={false}>
              <EuiButton
                size="s"
                iconType="plusCircle"
                onClick={() => setIsAdding(true)}
                data-test-subj="nightshiftKnowledgeRecordAdd"
              >
                {isTeam
                  ? i18n.translate('xpack.nightshift.knowledge.record.addTeam', {
                      defaultMessage: 'Add to Teams',
                    })
                  : i18n.translate('xpack.nightshift.knowledge.record.addService', {
                      defaultMessage: 'Add to Services',
                    })}
              </EuiButton>
            </EuiFlexItem>
          ) : null}
        </>
      ) : null}
      {isAdding ? (
        <AddRecordModal
          kind={isTeam ? 'team' : 'service'}
          prefill={prefillFromEntry(graph, node)}
          onClose={() => setIsAdding(false)}
        />
      ) : null}
    </EuiFlexGroup>
  );
};
