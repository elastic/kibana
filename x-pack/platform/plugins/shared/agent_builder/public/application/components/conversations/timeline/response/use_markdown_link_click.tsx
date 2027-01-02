/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useState } from 'react';
import { AGENTBUILDER_APP_ID } from '../../../../../../common/features';
import { useKibana } from '../../../../hooks/use_kibana';
import { useConversationContext } from '../../../../context/conversation/conversation_context';
import { ExternalLinkModal } from './external_link_modal';

interface UseMarkdownLinkClick {
  handleLinkClick: (href: string, e: React.MouseEvent<HTMLAnchorElement>) => void;
  externalLinkModal: React.ReactNode;
}

/** Handles clicks on links rendered in conversation markdown. */
export const useMarkdownLinkClick = (): UseMarkdownLinkClick => {
  const { isEmbeddedContext: isSidebar } = useConversationContext();
  const {
    services: { http, application, appParams },
  } = useKibana();

  const [pendingExternalUrl, setPendingExternalUrl] = useState<string | null>(null);

  const handleLinkClick = useCallback(
    (href: string, e: React.MouseEvent<HTMLAnchorElement>) => {
      const normalizedHref =
        href.startsWith('/app/') && http?.basePath ? http.basePath.prepend(href) : href;
      const internal = http?.externalUrl?.isInternalUrl(normalizedHref);
      if (!internal) {
        // External links always show the confirmation modal
        e.preventDefault();
        setPendingExternalUrl(href);
      } else if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
        // Let the browser open modified/middle clicks in a new tab
        return;
      } else if (application.secondary && !isSidebar) {
        e.preventDefault();
        const targetUrl = new URL(normalizedHref, window.location.href).toString();
        const loc = !application.secondary.isOpen() ? appParams?.history?.location : undefined;
        const dockingPath = loc ? `${loc.pathname}${loc.search}${loc.hash}` : undefined;
        void application.navigateToUrl(targetUrl).then(() => {
          if (dockingPath !== undefined) {
            application.secondary?.open(AGENTBUILDER_APP_ID, {
              path: dockingPath,
              mode: 'sideBySide',
            });
          }
        });
      } else if (isSidebar) {
        // Internal link in flyout: navigate in current window
        e.preventDefault();
        application.navigateToUrl(new URL(normalizedHref, window.location.href).toString());
      }
      // Internal link in full page: target="_blank" handles navigation
    },
    [isSidebar, http?.externalUrl, http?.basePath, application, appParams?.history]
  );

  const externalLinkModal = (
    <ExternalLinkModal url={pendingExternalUrl} onClose={() => setPendingExternalUrl(null)} />
  );

  return { handleLinkClick, externalLinkModal };
};
