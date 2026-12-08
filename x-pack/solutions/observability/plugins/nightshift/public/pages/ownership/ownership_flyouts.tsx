/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CHILD_FLYOUT_PARAM,
  SERVICE_FLYOUT_PARAM,
  TEAM_FLYOUT_PARAM,
} from '../../common/ownership_urls';
import { useTeams } from '../../data/ownership/use_ownership';
import { useKibana } from '../../hooks/use_kibana';
import { EntryFlyout } from '../knowledge/wiki/entry_flyout';
import {
  buildKnowledgeGraph,
  serviceNodeId,
  teamNodeId,
  type KnowledgeNode,
} from '../knowledge/wiki/knowledge_graph';
import { useWikiPages } from '../knowledge/wiki/use_wiki';
import { useUrlParams } from './list_controls';
import {
  EVIDENCE_HASH,
  ObjectFlyoutContext,
  formatRef,
  objectPath,
  parseRef,
  type ObjectRef,
} from './object_flyout';
import { ServiceFlyout } from './service_flyout';
import { TeamFlyout } from './team_flyout';

/** The flyout to open for a wiki node: teams and services open their record, the rest an entry. */
export const refForNode = (node: KnowledgeNode): ObjectRef =>
  node.kind === 'team' && node.teamSlug
    ? { kind: 'team', id: node.teamSlug }
    : node.kind === 'service'
      ? { kind: 'service', id: node.service ?? node.label }
      : { kind: 'entry', id: node.id };

/**
 * A wiki entry opened from a team's or service's Knowledge, beside it: the wiki's own entry
 * flyout (related entries, evidence, relationships), with "Back to" closing it.
 */
const EntryChildFlyout = ({
  id,
  parent,
  onClose,
  onOpen,
}: {
  id: string;
  parent: ObjectRef;
  onClose: () => void;
  onOpen: (ref: ObjectRef) => void;
}) => {
  const { data } = useWikiPages();
  const { data: ownership } = useTeams();
  const graph = useMemo(
    () =>
      buildKnowledgeGraph({
        pages: data?.pages ?? [],
        teams: ownership?.teams ?? [],
        serviceCounts: [],
      }),
    [data, ownership]
  );
  const backTo = graph.byId.get(
    parent.kind === 'team' ? teamNodeId(parent.id) : serviceNodeId(parent.id)
  );
  return (
    <EntryFlyout
      asChild
      graph={graph}
      node={graph.byId.get(id)}
      onClose={onClose}
      onOpen={(node) => onOpen(refForNode(node))}
      backTo={backTo}
      onBack={onClose}
    />
  );
};

/**
 * The team and service flyouts of a page, read from its URL: the main object (`?team=` on the
 * Teams list, `?service=`) and one child beside it (`&child=service:<id>`). Opening, replacing and
 * closing push history entries, so Back steps through them and a shared link opens the same pair.
 */
export const OwnershipFlyouts = ({ allowTeamMain = false }: { allowTeamMain?: boolean }) => {
  const { params, set } = useUrlParams();
  const { application } = useKibana().services;
  const teamId = allowTeamMain ? params.get(TEAM_FLYOUT_PARAM) : null;
  const serviceId = params.get(SERVICE_FLYOUT_PARAM);
  const main: ObjectRef | undefined = teamId
    ? { kind: 'team', id: teamId }
    : serviceId
      ? { kind: 'service', id: serviceId }
      : undefined;
  const parsedChild = main ? parseRef(params.get(CHILD_FLYOUT_PARAM)) : undefined;
  const child =
    parsedChild && main && formatRef(parsedChild) !== formatRef(main) ? parsedChild : undefined;

  // A child joins the main flyout's EUI session and is placed beside it from the main's width in
  // EUI's manager. The main registers in a layout effect, but its width is stored only after EUI
  // measures it (a ResizeObserver, a frame later); a child mounted before that has no place yet and
  // starts over the main. So a child waits two frames after its main mounts.
  const mainKey = main ? formatRef(main) : undefined;
  const [readyFor, setReadyFor] = useState<string>();
  useEffect(() => {
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => setReadyFor(mainKey));
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, [mainKey]);
  // One EUI history group for the main and its child.
  const historyKey = useRef(Symbol('nightshift-ownership-flyouts')).current;

  const closeAll = () =>
    set(
      {
        // On the Services list `team` is a filter, not a flyout: it stays.
        ...(allowTeamMain ? { [TEAM_FLYOUT_PARAM]: undefined } : {}),
        [SERVICE_FLYOUT_PARAM]: undefined,
        [CHILD_FLYOUT_PARAM]: undefined,
      },
      { push: true, hash: '' }
    );
  const closeChild = () => set({ [CHILD_FLYOUT_PARAM]: undefined }, { push: true });
  const openAsMain = (ref: ObjectRef, { evidence = false }: { evidence?: boolean } = {}) => {
    if (ref.kind === 'entry' || (ref.kind === 'team' && !allowTeamMain)) {
      // A team is the main flyout of the Teams list; an entry's own place is the wiki.
      application.navigateToUrl(
        application.getUrlForApp(NIGHTSHIFT_APP_ID, {
          path: `${objectPath(ref)}${evidence && ref.kind !== 'entry' ? EVIDENCE_HASH : ''}`,
        })
      );
      return;
    }
    set(
      {
        ...(allowTeamMain ? { [TEAM_FLYOUT_PARAM]: ref.kind === 'team' ? ref.id : undefined } : {}),
        [SERVICE_FLYOUT_PARAM]: ref.kind === 'service' ? ref.id : undefined,
        [CHILD_FLYOUT_PARAM]: undefined,
      },
      { push: true, hash: evidence ? EVIDENCE_HASH : '' }
    );
  };
  const navigation = {
    // One child at a time: opening another from either flyout replaces it.
    open: (ref: ObjectRef) => set({ [CHILD_FLYOUT_PARAM]: formatRef(ref) }, { push: true }),
    openAsMain,
    historyKey,
  };

  const render = (ref: ObjectRef, level: 'main' | 'child') => {
    const onClose = level === 'main' ? closeAll : closeChild;
    const onOpenAsMain = level === 'child' ? () => openAsMain(ref) : undefined;
    if (ref.kind === 'team') {
      return (
        <TeamFlyout
          key={`${level}-${formatRef(ref)}`}
          id={ref.id}
          level={level}
          onClose={onClose}
          onOpenAsMain={onOpenAsMain}
        />
      );
    }
    if (ref.kind === 'service') {
      return (
        <ServiceFlyout
          key={`${level}-${formatRef(ref)}`}
          id={ref.id}
          level={level}
          onClose={onClose}
          onOpenAsMain={onOpenAsMain}
        />
      );
    }
    return main ? (
      <EntryChildFlyout
        key={`${level}-${formatRef(ref)}`}
        id={ref.id}
        parent={main}
        onClose={closeChild}
        onOpen={navigation.open}
      />
    ) : null;
  };

  return (
    <ObjectFlyoutContext.Provider value={navigation}>
      {main ? render(main, 'main') : null}
      {main && child && readyFor === mainKey ? render(child, 'child') : null}
    </ObjectFlyoutContext.Provider>
  );
};
