/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createContext, useContext } from 'react';
import type { AppSecondaryMountParameters } from '@kbn/core-application-browser';
import type { SecondaryChat } from './secondary_chat';

/** Present while Agent Builder renders in the secondary slot, next to the primary app. */
export interface SecondarySlot {
  chat: SecondaryChat;
  params: AppSecondaryMountParameters;
}

const SecondarySlotContext = createContext<SecondarySlot | undefined>(undefined);

export const SecondarySlotProvider = SecondarySlotContext.Provider;

/** Returns the secondary slot when Agent Builder is the secondary app, so it leaves global chrome to the primary app. */
export const useSecondarySlot = () => useContext(SecondarySlotContext);
