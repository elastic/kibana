/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiLoadingSpinner, EuiModal, EuiModalBody } from '@elastic/eui';
import React, { useEffect } from 'react';
import { i18n } from '@kbn/i18n';
import type { ActionsMenuPopoverProps } from './actions_menu_popover';
import { useKibana } from '../../../hooks/use_kibana';

/**
 * The actions menu is used by the YAML editor and by the visual editor, which are two separate lazy
 * chunks. Importing it statically from both would put a copy in each (the optimizer only shares a
 * module that 3+ chunks import), so both go through this ONE dynamic `import()` and the menu ships
 * as a single on-demand chunk. Do not import `./actions_menu_popover` or `./actions_menu` as a value
 * from anywhere else.
 */
const loadActionsMenuPopover = () => import('./actions_menu_popover');

/**
 * Stands in for the menu when its chunk could not be fetched: says so, closes the popover and
 * drops the failed `React.lazy`, which would otherwise keep failing until the page is reloaded.
 */
const ActionsMenuLoadFailure = ({ closePopover }: ActionsMenuPopoverProps) => {
  const { services } = useKibana();
  const toasts = services.notifications?.toasts;
  useEffect(() => {
    LazyActionsMenuPopover = createLazyActionsMenuPopover();
    toasts?.addDanger({
      title: i18n.translate('workflows.actionsMenu.loadErrorTitle', {
        defaultMessage: 'Could not open the actions menu',
      }),
      text: i18n.translate('workflows.actionsMenu.loadErrorText', {
        defaultMessage: 'Check your connection and try again.',
      }),
    });
    closePopover();
  }, [closePopover, toasts]);
  return null;
};

const createLazyActionsMenuPopover = () =>
  React.lazy<React.ComponentType<ActionsMenuPopoverProps>>(() =>
    loadActionsMenuPopover()
      .then((module) => ({ default: module.ActionsMenuPopover }))
      .catch(() => ({ default: ActionsMenuLoadFailure }))
  );

let LazyActionsMenuPopover = createLazyActionsMenuPopover();

/** Starts fetching the menu chunk. Safe to call any number of times. */
export const preloadActionsMenu = (): Promise<unknown> => loadActionsMenuPopover();

/** Fetches the menu chunk once the browser is idle, so the first open does not wait for it. */
export const useWarmActionsMenu = (): void => {
  useEffect(() => {
    const warm = () => {
      preloadActionsMenu().catch(() => {
        // A failed warm-up is harmless: opening the menu requests the chunk again.
      });
    };
    if (typeof window.requestIdleCallback === 'function') {
      const idleId = window.requestIdleCallback(warm, { timeout: 5000 });
      return () => window.cancelIdleCallback(idleId);
    }
    const timeoutId = window.setTimeout(warm, 2000);
    return () => window.clearTimeout(timeoutId);
  }, []);
};

/**
 * Same name and props as the real popover. Renders nothing while closed (as the real one does), so
 * the chunk is requested on the first open at the latest. Until it arrives, a loading modal that
 * can be closed stands in for the menu.
 */
export const ActionsMenuPopover = React.memo(function ActionsMenuPopover(
  props: ActionsMenuPopoverProps
) {
  if (!props.isOpen) return null;
  return (
    <React.Suspense
      fallback={
        <EuiModal
          onClose={props.closePopover}
          aria-label={i18n.translate('workflows.actionsMenu.loadingAriaLabel', {
            defaultMessage: 'Loading the actions menu',
          })}
          data-test-subj="actionsMenuLoading"
        >
          <EuiModalBody>
            <EuiLoadingSpinner size="xl" />
          </EuiModalBody>
        </EuiModal>
      }
    >
      <LazyActionsMenuPopover {...props} />
    </React.Suspense>
  );
});
