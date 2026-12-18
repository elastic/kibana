/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { createContext, useContext, useMemo } from 'react';
import type { PropsWithChildren } from 'react';
import { DEFAULT_LANGUAGE } from './code_examples/languages';
import type { Language } from './code_examples/languages';
import { useStorageKey } from './context';
import { useLocalStorage } from './hooks/use_local_storage';

const CODE_LANGUAGE_KEY_SUFFIX = 'codeLanguage';

interface CodeLanguageContextValue {
  language: Language;
  setLanguage: (language: Language) => void;
}

const CodeLanguageContext = createContext<CodeLanguageContextValue | null>(null);

/** Shares one persisted code language between the install tabs and code examples below it. */
export const CodeLanguageProvider = ({ children }: PropsWithChildren) => {
  const getStorageKey = useStorageKey();
  const [language, setLanguage] = useLocalStorage<Language>(
    getStorageKey(CODE_LANGUAGE_KEY_SUFFIX),
    DEFAULT_LANGUAGE
  );
  const value = useMemo(() => ({ language, setLanguage }), [language, setLanguage]);

  return <CodeLanguageContext.Provider value={value}>{children}</CodeLanguageContext.Provider>;
};

/** Reads and sets the code language shared by the install tabs and code examples. */
export const useCodeLanguage = (): CodeLanguageContextValue => {
  const value = useContext(CodeLanguageContext);
  if (!value) {
    throw new Error('useCodeLanguage must be called inside a <CodeLanguageProvider>');
  }
  return value;
};
