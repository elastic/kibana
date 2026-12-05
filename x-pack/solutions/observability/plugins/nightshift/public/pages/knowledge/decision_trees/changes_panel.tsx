/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useRef, useState } from 'react';
import {
  EuiBadge,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLoadingSpinner,
  EuiSpacer,
  EuiText,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import type { DecisionTreeDiff } from '@kbn/nightshift-decision-trees';
import { KbnDangerCallout } from '@kbn/ui-callout';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../../common/ebt_constants';
import { getFormattedError } from '../../../common/errors';
import { RETRY_BUTTON_LABEL } from '../../../common/messages';
import type { DecisionTreeEdgeRef } from './types';
import { useDecisionTreeVersion } from './use_decision_trees';

interface ChangesPanelProps {
  symptom: string;
  version: number;
}

const PREFIX_LABELS = {
  nodeAdded: i18n.translate('xpack.nightshift.knowledge.decisionTrees.changes.nodeAddedPrefix', {
    defaultMessage: '+ node',
  }),
  nodeRemoved: i18n.translate(
    'xpack.nightshift.knowledge.decisionTrees.changes.nodeRemovedPrefix',
    { defaultMessage: '- node' }
  ),
  nodeModified: i18n.translate(
    'xpack.nightshift.knowledge.decisionTrees.changes.nodeModifiedPrefix',
    { defaultMessage: '~ node' }
  ),
  edgeAdded: i18n.translate('xpack.nightshift.knowledge.decisionTrees.changes.edgeAddedPrefix', {
    defaultMessage: '+ edge',
  }),
  edgeRemoved: i18n.translate(
    'xpack.nightshift.knowledge.decisionTrees.changes.edgeRemovedPrefix',
    { defaultMessage: '- edge' }
  ),
  edgeReinforced: i18n.translate(
    'xpack.nightshift.knowledge.decisionTrees.changes.edgeReinforcedPrefix',
    { defaultMessage: 'causal' }
  ),
};

const edgeText = ({
  source_node_id: source,
  target_node_id: target,
  condition,
}: DecisionTreeEdgeRef) => `${source} → ${target} (${condition})`;

const DiffLine = ({ color, prefix, text }: { color: string; prefix: string; text: string }) => (
  <EuiText size="s">
    <EuiBadge color={color}>{prefix}</EuiBadge> {text}
  </EuiText>
);

const DiffContent = ({ diff }: { diff: DecisionTreeDiff }) => {
  const hasChanges =
    diff.nodes_added.length > 0 ||
    diff.nodes_removed.length > 0 ||
    diff.nodes_modified.length > 0 ||
    diff.edges_added.length > 0 ||
    diff.edges_removed.length > 0;

  if (!hasChanges) {
    return (
      <EuiText color="subdued" size="s">
        {i18n.translate('xpack.nightshift.knowledge.decisionTrees.changes.none', {
          defaultMessage: 'No structural changes in this version.',
        })}
      </EuiText>
    );
  }

  return (
    <div data-test-subj="nightshiftDecisionTreeChangesContent">
      <EuiFlexGroup gutterSize="s" wrap responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiBadge color="success">
            {i18n.translate('xpack.nightshift.knowledge.decisionTrees.changes.nodesAdded', {
              defaultMessage: '{count} nodes added',
              values: { count: diff.nodes_added.length },
            })}
          </EuiBadge>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiBadge color="warning">
            {i18n.translate('xpack.nightshift.knowledge.decisionTrees.changes.nodesModified', {
              defaultMessage: '{count} nodes modified',
              values: { count: diff.nodes_modified.length },
            })}
          </EuiBadge>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiBadge color="danger">
            {i18n.translate('xpack.nightshift.knowledge.decisionTrees.changes.nodesRemoved', {
              defaultMessage: '{count} nodes removed',
              values: { count: diff.nodes_removed.length },
            })}
          </EuiBadge>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiBadge color="success">
            {i18n.translate('xpack.nightshift.knowledge.decisionTrees.changes.edgesAdded', {
              defaultMessage: '{count} edges added',
              values: { count: diff.edges_added.length },
            })}
          </EuiBadge>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiBadge color="danger">
            {i18n.translate('xpack.nightshift.knowledge.decisionTrees.changes.edgesRemoved', {
              defaultMessage: '{count} edges removed',
              values: { count: diff.edges_removed.length },
            })}
          </EuiBadge>
        </EuiFlexItem>
      </EuiFlexGroup>

      <EuiSpacer size="m" />

      <EuiFlexGroup direction="column" gutterSize="xs">
        {diff.nodes_added.map((node) => (
          <EuiFlexItem key={`node-add-${node.node_id}`} grow={false}>
            <DiffLine
              color="success"
              prefix={PREFIX_LABELS.nodeAdded}
              text={`${node.node_id} — ${node.label}`}
            />
          </EuiFlexItem>
        ))}
        {diff.nodes_removed.map((node) => (
          <EuiFlexItem key={`node-remove-${node.node_id}`} grow={false}>
            <DiffLine
              color="danger"
              prefix={PREFIX_LABELS.nodeRemoved}
              text={`${node.node_id} — ${node.label}`}
            />
          </EuiFlexItem>
        ))}
        {diff.nodes_modified.map((change) => (
          <EuiFlexItem key={`node-mod-${change.node_id}`} grow={false}>
            <DiffLine
              color="warning"
              prefix={PREFIX_LABELS.nodeModified}
              text={`${change.node_id} (${change.changed_fields.join(', ')})`}
            />
          </EuiFlexItem>
        ))}
        {diff.edges_added.map((edge, index) => (
          <EuiFlexItem key={`edge-add-${index}`} grow={false}>
            <DiffLine color="success" prefix={PREFIX_LABELS.edgeAdded} text={edgeText(edge)} />
          </EuiFlexItem>
        ))}
        {diff.edges_removed.map((edge, index) => (
          <EuiFlexItem key={`edge-remove-${index}`} grow={false}>
            <DiffLine color="danger" prefix={PREFIX_LABELS.edgeRemoved} text={edgeText(edge)} />
          </EuiFlexItem>
        ))}
      </EuiFlexGroup>
    </div>
  );
};

const REINFORCED_TITLE = i18n.translate(
  'xpack.nightshift.knowledge.decisionTrees.changes.reinforcedTitle',
  { defaultMessage: 'Confirmed causal edges' }
);

// A causal path on a tree the turn created is counted, but the version does not reinforce the tree.
const RECORDED_TITLE = i18n.translate(
  'xpack.nightshift.knowledge.decisionTrees.changes.recordedTitle',
  { defaultMessage: 'Causal path recorded (not reinforced)' }
);

const ReinforcedEdges = ({
  edges,
  reinforced,
}: {
  edges: DecisionTreeEdgeRef[];
  reinforced: boolean;
}) => (
  <div data-test-subj="nightshiftDecisionTreeChangesReinforced">
    <EuiText size="s">
      <strong>{reinforced ? REINFORCED_TITLE : RECORDED_TITLE}</strong>
    </EuiText>
    <EuiSpacer size="xs" />
    <EuiFlexGroup direction="column" gutterSize="xs">
      {edges.map((edge, index) => (
        <EuiFlexItem key={`edge-reinforced-${index}`} grow={false}>
          <DiffLine color="success" prefix={PREFIX_LABELS.edgeReinforced} text={edgeText(edge)} />
        </EuiFlexItem>
      ))}
    </EuiFlexGroup>
  </div>
);

export function ChangesPanel({ symptom, version }: ChangesPanelProps) {
  const { data, isLoading, isError, error, refetch } = useDecisionTreeVersion(symptom, version);
  // A refetch with no data clears the error, so the callout and its Retry button (and the
  // keyboard focus on it) stay up until the retry settles.
  const [isRetrying, setIsRetrying] = useState(false);
  const lastError = useRef<unknown>(null);
  if (error) {
    lastError.current = error;
  }
  const retry = () => {
    setIsRetrying(true);
    void refetch().finally(() => setIsRetrying(false));
  };

  if (isLoading && !isRetrying) {
    return <EuiLoadingSpinner size="m" data-test-subj="nightshiftDecisionTreeChangesLoading" />;
  }

  if (isError || isRetrying || !data) {
    return (
      <KbnDangerCallout
        announceOnMount
        size="s"
        data-test-subj="nightshiftDecisionTreeChangesError"
        title={i18n.translate('xpack.nightshift.knowledge.decisionTrees.changes.error', {
          defaultMessage: 'Could not load changes for this version.',
        })}
        text={i18n.translate('xpack.nightshift.knowledge.decisionTrees.changes.errorText', {
          defaultMessage: 'Try again. If it keeps failing, the server details below may help.',
        })}
        actionProps={{
          primary: {
            children: RETRY_BUTTON_LABEL,
            iconType: 'refresh',
            isLoading: isRetrying,
            // aria-disabled rather than disabled, so the button keeps keyboard focus while loading.
            hasAriaDisabled: true,
            onClick: retry,
            'data-test-subj': 'nightshiftDecisionTreeChangesRetryButton',
            ...getEbtProps({
              action: NIGHTSHIFT_EBT_ACTIONS.RETRY_DECISION_TREE_CHANGES,
              element: NIGHTSHIFT_EBT_ELEMENTS.DECISION_TREE_CHANGES,
            }),
          },
        }}
      >
        <EuiText
          size="xs"
          color="subdued"
          data-test-subj="nightshiftDecisionTreeChangesErrorDetails"
        >
          {getFormattedError(lastError.current).message}
        </EuiText>
      </KbnDangerCallout>
    );
  }

  const { diff, edges_reinforced: edgesReinforced, reinforced } = data.version;

  return (
    <>
      {diff ? (
        <DiffContent diff={diff} />
      ) : (
        <EuiText color="subdued" size="s" data-test-subj="nightshiftDecisionTreeChangesInitial">
          {i18n.translate('xpack.nightshift.knowledge.decisionTrees.changes.initial', {
            defaultMessage: 'Version 1 is the initial tree, so it has no prior version to compare.',
          })}
        </EuiText>
      )}
      {edgesReinforced.length > 0 && (
        <>
          <EuiSpacer size="m" />
          <ReinforcedEdges edges={edgesReinforced} reinforced={reinforced} />
        </>
      )}
    </>
  );
}
