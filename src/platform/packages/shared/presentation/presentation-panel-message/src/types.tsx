/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';

import { i18n } from '@kbn/i18n';
import type { MouseEvent, ReactNode } from 'react';
import { FormattedMessage } from '@kbn/i18n-react';

export type PanelMessageSeverity = 'error' | 'warning' | 'info';

interface PanelMessageActionBase {
  readonly label: string;
  readonly 'data-test-subj'?: string;
}

/** An action that runs a handler, such as reloading the panel. */
interface PanelMessageHandlerAction extends PanelMessageActionBase {
  readonly onClick: (event: MouseEvent<HTMLElement>) => void;
  readonly href?: undefined;
}

/**
 * An action that navigates. With `onClick`, a plain click runs it instead of following `href`, and
 * modified clicks such as Cmd+click open `href` in a new tab. Without `onClick` it is a regular link.
 */
interface PanelMessageLinkAction extends PanelMessageActionBase {
  readonly href: string;
  readonly onClick?: (event: MouseEvent<HTMLElement>) => void;
}

export type PanelMessageAction = PanelMessageHandlerAction | PanelMessageLinkAction;

export interface PanelMessageProps {
  readonly severity: PanelMessageSeverity;
  /** What happened, in plain words. Sentence case, no end period. */
  readonly title: string;
  /** What to do next, as inline content. Two short sentences at most. */
  readonly body: ReactNode;
  /** Replaces the default icon for the severity. Give it an accessible name if it carries meaning. */
  readonly icon?: ReactNode;
  /** The action that starts the fix. Omit it when the user lacks permission for it. */
  readonly primaryAction?: PanelMessageAction;
  /** Rendered as links at the end of the body. */
  readonly secondaryActions?: readonly PanelMessageAction[];
  /** Adds a "View details" link to the end of the body, used to reveal the raw Elasticsearch error. */
  readonly onViewDetails?: () => void;
  readonly 'data-test-subj'?: string;
}

export class PresentationPanelError extends Error {
  public readonly panelMessage: PanelMessageProps;

  constructor(panelMessage: PanelMessageProps) {
    super(panelMessage.title);
    this.name = 'PresentationPanelMessage';
    this.panelMessage = panelMessage;
  }
}
