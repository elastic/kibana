/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import { EuiLoadingSpinner } from '@elastic/eui';
import React, { Suspense, useEffect, useMemo, useRef, type ReactNode } from 'react';
import {
  ENTRY_FLYOUT_PARAM,
  FOCUS_FLYOUT_PARAM,
  FROM_FLYOUT_PARAM,
  LEGACY_CHILD_FLYOUT_PARAM,
  SERVICE_FLYOUT_PARAM,
  TEAM_FLYOUT_PARAM,
  parseFlyoutFocus,
  type FlyoutFocus,
} from '../../common/ownership_urls';
import { useOwnershipTeams } from '../../data/ownership/use_ownership_api';
import { useKibana } from '../../hooks/use_kibana';
import { EntryFlyout } from '../knowledge/wiki/entry_flyout';
import type { KnowledgeNode } from '../knowledge/wiki/knowledge_graph';
import { useEntryGraph } from './entry_graph';
import {
  ObjectFlyoutStack,
  entryKey,
  objectEntry,
  useObjectFlyoutStack,
  type ObjectFlyoutStackApi,
  type StackEntry,
  type StackEntryContext,
} from './flyout_stack';
import { useUrlParams } from './list_controls';

const SourceFlyoutContent = React.lazy(() =>
  import('../../components/entities/source/source_flyout/source_flyout').then(
    ({ SourceFlyoutContent: Content }) => ({ default: Content })
  )
);
import {
  ObjectFlyoutContext,
  objectPath,
  parseRef,
  type ObjectNavigation,
  type ObjectRef,
} from './object_navigation';
import { ServiceFlyout } from './service_flyout';
import { SuggestionFlyout } from './suggestion_flyout';
import { SUGGESTION_FLYOUT_PARAM } from './suggestions';
import { TeamFlyout } from './team_flyout';

/** The flyout to open for a wiki node: teams and services open their record, the rest an entry. */
export const refForNode = (node: KnowledgeNode): ObjectRef =>
  node.kind === 'team' && node.teamSlug
    ? { kind: 'team', id: node.teamSlug }
    : node.kind === 'service'
      ? { kind: 'service', id: node.service ?? node.label }
      : { kind: 'entry', id: node.id };

/** What the flyouts of an entry need from the page that hosts them. */
interface EntryRenderOptions {
  /** From a Review link: which section of the top-most object to focus. */
  focus?: FlyoutFocus;
  /** The entry the URL names last: `focus` is about it. */
  focusEntryKey?: string;
}

/** The entry's template, in the frame the stack made for it. */
const useRenderEntry = (
  navigation: ObjectNavigation,
  { focus, focusEntryKey }: EntryRenderOptions
) => {
  const graph = useEntryGraph();
  return (entry: StackEntry, { onClose }: StackEntryContext): ReactNode => {
    if (entry.type === 'source') {
      return (
        <Suspense fallback={<EuiLoadingSpinner size="l" />}>
          <SourceFlyoutContent initialValues={entry.draft} isDraft onClose={onClose} />
        </Suspense>
      );
    }
    if (entry.type === 'suggestion') {
      return (
        <SuggestionFlyout
          target={entry.ref}
          suggestionKey={entry.key}
          onClose={onClose}
          onSelect={(key) => navigation.selectSuggestion?.(key)}
          onDone={() => navigation.back?.()}
        />
      );
    }
    const { ref } = entry;
    const own = entryKey(entry) === focusEntryKey ? focus : undefined;
    if (ref.kind === 'team') {
      return <TeamFlyout id={ref.id} focus={own} onClose={onClose} />;
    }
    if (ref.kind === 'service') {
      return <ServiceFlyout id={ref.id} focus={own} onClose={onClose} />;
    }
    return (
      <EntryFlyout
        graph={graph}
        node={graph.byId.get(ref.id)}
        onClose={onClose}
        onOpen={(node) => navigation.open(refForNode(node))}
      />
    );
  };
};

/**
 * What EUI's history calls a flyout, read once as it opens: the team's name when the list has it,
 * the wiki entry's title, the service's name, or what the object is called in the URL.
 */
const useTitleOf = () => {
  const graph = useEntryGraph();
  const { data: teams } = useOwnershipTeams();
  return (entry: StackEntry): string => {
    if (entry.type === 'source') {
      return 'Create source';
    }
    if (entry.type === 'suggestion') {
      return 'Suggestion';
    }
    const { ref } = entry;
    if (ref.kind === 'team') {
      return teams?.teams.find((team) => team.slug === ref.id)?.name ?? ref.id;
    }
    return ref.kind === 'entry' ? (graph.byId.get(ref.id)?.label ?? ref.id) : ref.id;
  };
};

/** The navigation every flyout of a stack shares: open as a child, a suggestion, Back. */
const stackNavigation = (
  stack: ObjectFlyoutStackApi,
  open: (ref: ObjectRef) => void
): ObjectNavigation => ({
  open,
  openSuggestion: (target, key) => stack.push({ type: 'suggestion', ref: target, key }),
  openSource: (draft) => {
    const top = stack.entries[stack.entries.length - 1];
    if (top) {
      stack.push({ type: 'source', ref: top.ref, draft });
    }
  },
  selectSuggestion: (key) => {
    const top = stack.entries[stack.entries.length - 1];
    if (top?.type === 'suggestion') {
      stack.replaceTop({ ...top, key });
    }
  },
  back: stack.back,
});

/**
 * The flyouts of a page that has no URL for them (and of the investigation flyout, which can wrap
 * its content in this): `open(ref)` through {@link ObjectFlyoutContext}, or `useOpenObject`, shows
 * the object as the main flyout, and anything opened from inside it is a child flyout. It has to
 * sit inside the Nightshift app's providers (Kibana services, React Query).
 */
export const ObjectFlyoutProvider = ({
  children,
  onClosed,
  overlay,
  inheritSession,
}: {
  children?: ReactNode;
  /** Float over the page with a mask, for a host page that has no flyout space of its own. */
  overlay?: boolean;
  /**
   * Open as a child of the active flyout session (investigation): used by the ownership host so a
   * team/service badge sits beside the investigation instead of replacing it.
   */
  inheritSession?: boolean;
  /** Called when the last flyout of an opened stack closes, so a host can unmount itself. */
  onClosed?: () => void;
}) => {
  const stack = useObjectFlyoutStack();
  const hadEntries = useRef(false);
  const onClosedRef = useRef(onClosed);
  onClosedRef.current = onClosed;
  useEffect(() => {
    if (stack.entries.length > 0) {
      hadEntries.current = true;
    } else if (hadEntries.current) {
      hadEntries.current = false;
      onClosedRef.current?.();
    }
  }, [stack.entries.length]);
  const navigation = useMemo(
    () => stackNavigation(stack, (ref) => stack.push(objectEntry(ref))),
    // The stack's actions are stable; its entries are read when one is used.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [stack.push, stack.replaceTop, stack.back, stack.entries]
  );
  const renderEntry = useRenderEntry(navigation, {});
  const titleOf = useTitleOf();
  return (
    <ObjectFlyoutContext.Provider value={navigation}>
      {children}
      <ObjectFlyoutStack
        stack={stack}
        titleOf={titleOf}
        renderEntry={renderEntry}
        overlay={overlay}
        inheritSession={inheritSession}
      />
    </ObjectFlyoutContext.Provider>
  );
};

/**
 * The flyouts of a page, read from its URL: a team (`?team=` on the Teams list), a service
 * (`?service=`) or a wiki entry (`?entry=`) is the main flyout, and the URL always names the
 * top-most open object so it can be linked. Opening an object from inside one opens a child flyout
 * (EUI's own Back, no link of ours), and Back or closing puts the URL back. A suggestion
 * (`&suggestion=`) is a child flyout of its object. Old links still open: `&child=` and `&from=`
 * name an object that sits above or below the main one.
 */
export const OwnershipFlyouts = ({ allowTeamMain = false }: { allowTeamMain?: boolean }) => {
  const { params, set } = useUrlParams();
  const { application } = useKibana().services;
  const teamId = allowTeamMain ? params.get(TEAM_FLYOUT_PARAM) : null;
  const serviceId = params.get(SERVICE_FLYOUT_PARAM);
  const entryId = params.get(ENTRY_FLYOUT_PARAM);
  const urlMain: ObjectRef | undefined = teamId
    ? { kind: 'team', id: teamId }
    : serviceId
      ? { kind: 'service', id: serviceId }
      : entryId
        ? { kind: 'entry', id: entryId }
        : undefined;
  const legacyChild = urlMain ? parseRef(params.get(LEGACY_CHILD_FLYOUT_PARAM)) : undefined;
  const legacyFrom = urlMain ? parseRef(params.get(FROM_FLYOUT_PARAM)) : undefined;
  const suggestionKey = urlMain ? params.get(SUGGESTION_FLYOUT_PARAM) : null;
  const focus = parseFlyoutFocus(params.get(FOCUS_FLYOUT_PARAM));

  const urlEntries = useMemo<StackEntry[] | undefined>(() => {
    if (!urlMain) {
      return undefined;
    }
    // An old link names the object it came from (`from`) or one opened beside it (`child`).
    const chain = [legacyFrom, urlMain, legacyChild].filter(
      (ref, index, all): ref is ObjectRef =>
        ref !== undefined &&
        (index === 0 || ref.kind + ref.id !== (all[index - 1]?.kind ?? '') + all[index - 1]?.id)
    );
    const top = chain[chain.length - 1];
    return [
      ...chain.map(objectEntry),
      ...(suggestionKey ? [{ type: 'suggestion' as const, ref: top, key: suggestionKey }] : []),
    ];
    // Compared by what they name, so a re-render with the same URL keeps the stack.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    urlMain?.kind,
    urlMain?.id,
    legacyChild?.kind,
    legacyChild?.id,
    legacyFrom?.kind,
    legacyFrom?.id,
    suggestionKey,
  ]);

  /** Every param that belongs to an open object; opening or closing clears them. */
  const cleared = {
    // On the Services list `team` is a filter, not a flyout: it stays.
    ...(allowTeamMain ? { [TEAM_FLYOUT_PARAM]: undefined } : {}),
    [SERVICE_FLYOUT_PARAM]: undefined,
    [ENTRY_FLYOUT_PARAM]: undefined,
    [LEGACY_CHILD_FLYOUT_PARAM]: undefined,
    [FROM_FLYOUT_PARAM]: undefined,
    [SUGGESTION_FLYOUT_PARAM]: undefined,
    [FOCUS_FLYOUT_PARAM]: undefined,
  };

  const stack = useObjectFlyoutStack({
    urlEntries,
    writeUrl: (top, mode) => {
      // A source draft has no URL: the page stays on the object it was opened from.
      if (top?.type === 'source') {
        return;
      }
      if (!top) {
        set(cleared, { push: true, hash: '' });
        return;
      }
      const { ref } = top;
      set(
        {
          ...cleared,
          ...(allowTeamMain && ref.kind === 'team' ? { [TEAM_FLYOUT_PARAM]: ref.id } : {}),
          ...(ref.kind === 'service' ? { [SERVICE_FLYOUT_PARAM]: ref.id } : {}),
          ...(ref.kind === 'entry' ? { [ENTRY_FLYOUT_PARAM]: ref.id } : {}),
          ...(top.type === 'suggestion' ? { [SUGGESTION_FLYOUT_PARAM]: top.key } : {}),
        },
        // A new object starts on its own tab; a suggestion leaves the object's tab alone.
        { push: mode === 'push', ...(top.type === 'object' ? { hash: '' } : {}) }
      );
    },
  });

  const navigation = useMemo(
    () =>
      stackNavigation(stack, (ref) => {
        if (ref.kind === 'team' && !allowTeamMain) {
          // On the Services list `team` is a filter: the team opens on the Teams list.
          application.navigateToUrl(
            application.getUrlForApp(NIGHTSHIFT_APP_ID, { path: objectPath(ref) })
          );
          return;
        }
        stack.push(objectEntry(ref));
      }),
    // The stack's actions are stable; its entries are read when one is used.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [stack.push, stack.replaceTop, stack.back, stack.entries, allowTeamMain, application]
  );
  const urlTop = urlEntries?.[urlEntries.length - 1];
  const renderEntry = useRenderEntry(navigation, {
    focus,
    focusEntryKey: urlTop ? entryKey(urlTop) : undefined,
  });
  const titleOf = useTitleOf();

  return (
    <ObjectFlyoutContext.Provider value={navigation}>
      <ObjectFlyoutStack stack={stack} titleOf={titleOf} renderEntry={renderEntry} />
    </ObjectFlyoutContext.Provider>
  );
};
