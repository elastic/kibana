/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { createContext, useCallback, useContext, useMemo } from 'react';
import {
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiPanel,
  EuiText,
} from '@elastic/eui';
import { getNightshiftCapabilities } from '@kbn/nightshift-shared';
import { i18n } from '@kbn/i18n';
import type { LearnedIn, Team } from '@kbn/nightshift-investigations-plugin/common';
import { useOwnershipApiActions } from '../../../data/ownership/use_ownership_api';
import { useKibana } from '../../../hooks/use_kibana';
import { useRunDecisions } from '../../ownership/use_run_decisions';
import type { KnowledgeNode } from './knowledge_graph';
import { useAskNightshiftMessage } from './use_ask_nightshift';
import {
  describeRuns,
  isConfirmable,
  needsOwner,
  runChangeOf,
  sourceLabelOf,
  suggestedOwnerOf,
  summarize,
} from './run_view_model';

/**
 * What the list shows while it is looking at what one scan found: which entries are New or
 * Updated, which services need an owner, and the buttons to confirm what the scan suggested.
 */
export interface RunView {
  runs: LearnedIn[];
  change: (node: KnowledgeNode) => 'created' | 'updated' | undefined;
  needsOwner: (node: KnowledgeNode) => boolean;
  canManage: boolean;
  /** Confirm or dismiss one suggested team or service. */
  decide: (node: KnowledgeNode, accept: boolean) => void;
  /** Confirm every suggested one of these. */
  confirmAll: (nodes: readonly KnowledgeNode[]) => void;
  /** Opens the agent to find owners for these; undefined when there is no agent. */
  findOwners?: (nodes: readonly KnowledgeNode[]) => void;
}

const RunViewContext = createContext<RunView | undefined>(undefined);

/** The run view, or undefined when the wiki is not showing one scan's findings. */
export const useRunView = (): RunView | undefined => useContext(RunViewContext);

export interface RunViewProviderProps {
  runs: LearnedIn[];
  /** The entries on screen: the banner counts them. */
  nodes: KnowledgeNode[];
  teams: Team[];
  onClear: () => void;
  children?: React.ReactNode;
}

export const RunViewProvider = ({
  runs,
  nodes,
  teams,
  onClear,
  children,
}: RunViewProviderProps) => {
  const { canManage } = getNightshiftCapabilities(
    useKibana().services.application.capabilities.nightshift
  );
  const { acceptTeam, dismissTeam, acceptService, dismissService } = useOwnershipApiActions();
  const runDecisions = useRunDecisions();
  const ask = useAskNightshiftMessage();
  const source = runs.map(({ label }) => sourceLabelOf(label)).join(', ');

  const write = useCallback(
    (node: KnowledgeNode, accept: boolean) => {
      if (node.kind === 'team') {
        const id = node.teamSlug ?? node.label;
        return (accept ? acceptTeam : dismissTeam).mutateAsync({ id });
      }
      const team = suggestedOwnerOf(teams, node);
      return (accept ? acceptService : dismissService).mutateAsync({
        id: node.service ?? node.label,
        team,
      });
    },
    [acceptService, acceptTeam, dismissService, dismissTeam, teams]
  );

  const value = useMemo<RunView>(
    () => ({
      runs,
      change: (node) => runChangeOf(node, runs),
      needsOwner,
      canManage,
      decide: (node, accept) => {
        void runDecisions(
          [node],
          (item) => write(item, accept),
          () =>
            accept
              ? i18n.translate('xpack.nightshift.runView.confirmed', {
                  defaultMessage: 'Confirmed {name}',
                  values: { name: node.label },
                })
              : i18n.translate('xpack.nightshift.runView.dismissed', {
                  defaultMessage: 'Dismissed {name}',
                  values: { name: node.label },
                })
        );
      },
      confirmAll: (list) => {
        void runDecisions(
          list.filter(isConfirmable),
          (item) => write(item, true),
          (count) =>
            i18n.translate('xpack.nightshift.runView.confirmedMany', {
              defaultMessage: 'Confirmed {count, plural, one {# entry} other {# entries}}',
              values: { count },
            })
        );
      },
      findOwners: ask
        ? () =>
            ask(
              i18n.translate('xpack.nightshift.runView.findOwners', {
                defaultMessage: 'Help me find owners for the services we found in {source}',
                values: { source },
              })
            )
        : undefined,
    }),
    [runs, canManage, runDecisions, write, ask, source]
  );
  const summary = useMemo(() => summarize(nodes), [nodes]);

  return (
    <RunViewContext.Provider value={value}>
      <EuiPanel
        color="primary"
        hasShadow={false}
        paddingSize="s"
        data-test-subj="nightshiftWhatWeFoundBanner"
        css={{ flex: 'none', marginBlockStart: 8 }}
      >
        <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiIcon type="radar" aria-hidden />
          </EuiFlexItem>
          <EuiFlexItem>
            <EuiText size="s" data-test-subj="nightshiftWhatWeFoundText">
              <strong>
                {i18n.translate('xpack.nightshift.runView.bannerTitle', {
                  defaultMessage: 'What we found in {source}:',
                  values: { source: describeRuns(runs) },
                })}
              </strong>{' '}
              {i18n.translate('xpack.nightshift.runView.bannerCounts', {
                defaultMessage:
                  '{teams, plural, one {# team} other {# teams}}, {services, plural, one {# service} other {# services}}{needOwner, plural, =0 {} other { ({needOwner} need an owner)}}, {wiki, plural, one {# wiki entry} other {# wiki entries}}',
                values: {
                  teams: summary.teams,
                  services: summary.services,
                  needOwner: summary.needOwner,
                  wiki: summary.wiki,
                },
              })}
            </EuiText>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              size="xs"
              iconType="cross"
              onClick={onClear}
              data-test-subj="nightshiftWhatWeFoundClear"
            >
              {i18n.translate('xpack.nightshift.runView.clear', { defaultMessage: 'Clear' })}
            </EuiButtonEmpty>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiPanel>
      {children}
    </RunViewContext.Provider>
  );
};
