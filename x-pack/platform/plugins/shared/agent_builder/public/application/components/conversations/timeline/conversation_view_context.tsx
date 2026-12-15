/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { createContext, useContext } from 'react';

const ConversationViewContext = createContext(true);

interface ConversationViewProviderProps {
  isMultiUser: boolean;
  children: React.ReactNode;
}

export const ConversationViewProvider: React.FC<ConversationViewProviderProps> = ({
  isMultiUser,
  children,
}) => (
  <ConversationViewContext.Provider value={isMultiUser}>
    {children}
  </ConversationViewContext.Provider>
);

export const useIsMultiUserView = (): boolean => useContext(ConversationViewContext);
