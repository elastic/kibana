/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiLink } from '@elastic/eui';
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import React, { createContext, useCallback, useContext } from 'react';
import { servicePath, teamPath } from '../../common/ownership_urls';
import { useKibana } from '../../hooks/use_kibana';
import { oneLine } from './flyout_section';

/** What every object flyout shares: how to name an object and how to move between them. */

export type ObjectKind = 'team' | 'service' | 'entry';
export interface ObjectRef {
  kind: ObjectKind;
  id: string;
}

const KINDS: readonly ObjectKind[] = ['team', 'service', 'entry'];

/** `service:aws-infra` → { kind: 'service', id: 'aws-infra' }. Entry ids keep their own colons. */
export const parseRef = (value: string | null | undefined): ObjectRef | undefined => {
  const at = value?.indexOf(':') ?? -1;
  if (!value || at <= 0) {
    return undefined;
  }
  const kind = value.slice(0, at) as ObjectKind;
  const id = value.slice(at + 1);
  return KINDS.includes(kind) && id ? { kind, id } : undefined;
};

export const formatRef = ({ kind, id }: ObjectRef): string => `${kind}:${id}`;

/** Where an object lives on its own, for links from outside any flyout. */
export const objectPath = ({ kind, id }: ObjectRef): string => {
  if (kind === 'team') {
    return teamPath(id);
  }
  if (kind === 'service') {
    return servicePath(id);
  }
  const at = id.indexOf(':');
  const store = id.slice(0, at);
  const key = id.slice(at + 1);
  const param = store === 'memory' ? 'memory' : store === 'tree' ? 'tree' : 'page';
  return `/knowledge/wiki?${param}=${encodeURIComponent(key)}`;
};

/** A detection source suggested for an object, to review and create. */
export interface SourceDraft {
  title: string;
  description: string;
  tags: string[];
  esql: string;
}

export interface ObjectNavigation {
  /**
   * Opens the source form with these values, as a child flyout over the current one. Not a link
   * of its own: a draft is not saved anywhere until the person creates it.
   */
  openSource?: (draft: SourceDraft) => void;
  /**
   * Opens another object from inside a flyout as a child flyout, stacked on the current one in
   * EUI's history; its own Back returns. With no flyout open it opens as the main flyout.
   */
  open: (ref: ObjectRef) => void;
  /** Opens a suggestion's detail as a child flyout of the object it is about. */
  openSuggestion?: (target: ObjectRef, key: string) => void;
  /** Shows another suggestion for the same field in the open suggestion's flyout. */
  selectSuggestion?: (key: string) => void;
  /** The same as EUI's Back button: closes the top child flyout and returns to the one below. */
  back?: () => void;
}

/** Set by whatever hosts the flyouts; without it a related object opens on its own page. */
export const ObjectFlyoutContext = createContext<ObjectNavigation | undefined>(undefined);

export const useOpenObject = (): ((ref: ObjectRef) => void) => {
  const navigation = useContext(ObjectFlyoutContext);
  const { application } = useKibana().services;
  return useCallback(
    (ref: ObjectRef) =>
      navigation
        ? navigation.open(ref)
        : application.navigateToUrl(
            application.getUrlForApp(NIGHTSHIFT_APP_ID, { path: objectPath(ref) })
          ),
    [navigation, application]
  );
};

/** A related object's name: it opens as a child flyout on top of the one it is in. */
export const RelatedLink = ({
  to,
  children,
  truncate = false,
}: {
  to: ObjectRef;
  children?: React.ReactNode;
  /** One line with an ellipsis, the full name on hover. */
  truncate?: boolean;
}) => {
  const open = useOpenObject();
  return (
    <EuiLink
      onClick={() => open(to)}
      title={
        truncate && typeof (children ?? to.id) === 'string' ? String(children ?? to.id) : undefined
      }
      css={truncate ? oneLine : undefined}
      data-test-subj={`nightshiftRelated-${formatRef(to)}`}
    >
      {children ?? to.id}
    </EuiLink>
  );
};
