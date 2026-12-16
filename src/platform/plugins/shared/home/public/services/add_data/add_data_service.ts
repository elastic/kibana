/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ComponentType } from 'react';

/** @public */
export interface AddDataTab {
  id: string;
  name: string;
  getComponent: () => JSX.Element;
}

/** @public */
export interface CloudConnectStatusResult {
  isCloudConnected: boolean;
  isLoading: boolean;
}

/** @public */
export type CloudConnectStatusHook = () => CloudConnectStatusResult;

/** @public */
export interface AddIntegrationsModalProps {
  /** Called when the user closes the modal, or picks an integration. */
  onClose: () => void;
  /**
   * Called with `true` when the modal starts opening the picked integration, and with `false` once
   * it is done, so the button can show progress and not open the modal again in the meantime.
   */
  onNavigatingChange: (isNavigating: boolean) => void;
}

/**
 * A modal that the Add integrations button on the home page opens instead of linking to the
 * Integrations app. Registered by Fleet, which home can't depend on.
 * @public
 */
export interface AddIntegrationsModal {
  /** Hook: whether the button opens the modal. Call it in a React component. */
  useIsEnabled: () => boolean;
  /** The modal. It handles the selection itself. */
  Component: ComponentType<AddIntegrationsModalProps>;
}

const defaultCloudConnectStatusHook: CloudConnectStatusHook = () => ({
  isCloudConnected: false,
  isLoading: true,
});

export class AddDataService {
  private addDataTabs: Record<string, AddDataTab> = {};
  private cloudConnectStatusHook: CloudConnectStatusHook = defaultCloudConnectStatusHook;
  private addIntegrationsModal?: AddIntegrationsModal;

  public setup() {
    return {
      /**
       * Registers a component that will be rendered as a new tab in the Add data page
       */
      registerAddDataTab: (tab: AddDataTab) => {
        if (this.addDataTabs[tab.id]) {
          throw new Error(`Tab ${tab.id} already exists`);
        }
        this.addDataTabs[tab.id] = tab;
      },
      /**
       * Registers a hook that returns the cloud connect status.
       * Used by the cloud_connect plugin to provide connection status to the home page.
       */
      registerCloudConnectStatusHook: (hook: CloudConnectStatusHook) => {
        this.cloudConnectStatusHook = hook;
      },
      /**
       * Registers the modal that the Add integrations button on the home page opens.
       * Used by the fleet plugin, since home can't depend on it.
       */
      registerAddIntegrationsModal: (modal: AddIntegrationsModal) => {
        this.addIntegrationsModal = modal;
      },
    };
  }

  public getAddDataTabs() {
    return Object.values(this.addDataTabs);
  }

  public getCloudConnectStatusHook(): CloudConnectStatusHook {
    return this.cloudConnectStatusHook;
  }

  public getAddIntegrationsModal(): AddIntegrationsModal | undefined {
    return this.addIntegrationsModal;
  }
}

export type AddDataServiceSetup = ReturnType<AddDataService['setup']>;
