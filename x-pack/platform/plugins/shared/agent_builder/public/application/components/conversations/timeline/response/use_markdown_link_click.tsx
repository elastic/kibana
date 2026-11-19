/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useState } from 'react';
import { useKibana } from '../../../../hooks/use_kibana';
import { useConversationContext } from '../../../../context/conversation/conversation_context';
import { ExternalLinkModal } from './external_link_modal';
import { useSecondarySlot } from '../../../../../secondary/secondary_slot_context';

interface UseMarkdownLinkClick {
  handleLinkClick: (href: string, e: React.MouseEvent<HTMLAnchorElement>) => void;
  externalLinkModal: React.ReactNode;
}

/** Handles clicks on links rendered in conversation markdown. */
export const useMarkdownLinkClick = (): UseMarkdownLinkClick => {
  const { isEmbeddedContext } = useConversationContext();
  const isSecondary = useSecondarySlot() !== undefined;
  const isPanel = isEmbeddedContext || isSecondary;
  const {
    services: { http, application },
  } = useKibana();

  const [pendingExternalUrl, setPendingExternalUrl] = useState<string | null>(null);

  const handleLinkClick = useCallback(
    (href: string, e: React.MouseEvent<HTMLAnchorElement>) => {
      const internal = http?.externalUrl?.isInternalUrl(href);
      if (!internal) {
        // External links always show the confirmation modal
        e.preventDefault();
        setPendingExternalUrl(href);
      } else if (isPanel) {
        // Internal link in a panel next to the app: navigate in current window
        e.preventDefault();
        // The current URL may carry the secondary app's segment, so resolve from the base path.
        const base = `${window.location.origin}${http?.basePath.get() ?? ''}/`;
        application.navigateToUrl(new URL(href, base).toString());
      }
      // Internal link in full page: target="_blank" handles navigation
    },
    [isPanel, http?.externalUrl, http?.basePath, application]
  );

  const externalLinkModal = (
    <ExternalLinkModal url={pendingExternalUrl} onClose={() => setPendingExternalUrl(null)} />
  );

  return { handleLinkClick, externalLinkModal };
};
