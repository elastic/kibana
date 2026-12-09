/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createContext, useContext } from 'react';

import type { AddIntegrationModalStart } from '../applications/integrations/add_integration_modal/types';

/** The Add integration modal from Fleet's start contract, for Fleet's own apps to host it. */
export const AddIntegrationModalContext = createContext<AddIntegrationModalStart | undefined>(
  undefined
);

/** The Add integration modal, or undefined outside an app that provides it. */
export const useAddIntegrationModal = (): AddIntegrationModalStart | undefined =>
  useContext(AddIntegrationModalContext);
