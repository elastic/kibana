/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiBadge, EuiButton, EuiFlexGroup, EuiFlexItem, EuiLink, EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { teamPath, servicePath } from '../../../common/ownership_urls';
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import { useKibana } from '../../../hooks/use_kibana';
import { useOwnershipApiActions } from '../../../data/ownership/use_ownership_api';
import { nameKey, type KnowledgeGraph, type KnowledgeNode } from './knowledge_graph';

/**
 * The header of a team or service entry: one of two states, so it is always clear whether a
 * record sits behind it. Accepted: a summary and a link to the record. Suggested: Accept and Review.
 * An entry with no record opens in the record's own flyout (made as suggested), so has no state here.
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
                defaultMessage: 'Discovered',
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
    </EuiFlexGroup>
  );
};
