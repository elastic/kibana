/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type React from 'react';
import { useEffect, useRef, useState } from 'react';

/**
 * The text of a name field. Applying a name can ask the user to confirm it (a rename that steps
 * refer to), and a confirmation that opens on every key press takes the focus from the field after
 * each one. So when `shouldDefer` says the name is one that asks, the text is applied once, when the
 * field is left or Enter is pressed; otherwise every change is applied as it is typed. An empty name
 * goes back to the applied one.
 *
 * `shouldDefer` is read once per typing session, on its first key.
 */
export const useNameDraft = (
  name: string,
  apply: (next: string) => void,
  shouldDefer: () => boolean
): {
  readonly value: string;
  readonly onChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
  readonly onBlur: () => void;
  readonly onKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => void;
} => {
  const [typed, setTyped] = useState(name);
  // Whether the name being typed waits for the field to be left; unset between typing sessions.
  const deferredRef = useRef<boolean | undefined>(undefined);

  useEffect(() => {
    setTyped(name);
  }, [name]);

  const finish = () => {
    const wasDeferred = deferredRef.current === true;
    deferredRef.current = undefined;
    if (!wasDeferred) return;
    if (typed.trim() !== '' && typed !== name) apply(typed);
    // The applied name comes back as `name`; one that was not applied (empty, or asked about and
    // not confirmed) leaves the field showing the name that stands.
    setTyped(name);
  };

  return {
    value: typed,
    onChange: (event) => {
      const next = event.target.value;
      if (deferredRef.current === undefined) deferredRef.current = shouldDefer();
      setTyped(next);
      if (!deferredRef.current) apply(next);
    },
    onBlur: finish,
    onKeyDown: (event) => {
      if (event.key === 'Enter') finish();
    },
  };
};
