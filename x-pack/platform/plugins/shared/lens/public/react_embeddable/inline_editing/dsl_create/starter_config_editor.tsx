/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useState } from 'react';
import type { TypedLensSerializedState } from '@kbn/lens-common';
import type { PublishingSubject } from '@kbn/presentation-publishing';

type Attributes = TypedLensSerializedState['attributes'];

interface StarterConfigEditorProps {
  initialAttributes: Attributes;
  starterConfigRequest$?: PublishingSubject<Attributes | undefined>;
  renderEditor: (attributes: Attributes) => JSX.Element;
  /** Pushes the picked configuration to the panel state */
  onConfigSelected: (attributes: Attributes) => void;
}

/**
 * Wraps the inline editor of a new DSL panel. When a starter chart is picked on the panel
 * the editor is remounted with that configuration.
 */
export const StarterConfigEditor = ({
  initialAttributes,
  starterConfigRequest$,
  renderEditor,
  onConfigSelected,
}: StarterConfigEditorProps) => {
  const [editor, setEditor] = useState({ attributes: initialAttributes, version: 0 });

  useEffect(() => {
    const subscription = starterConfigRequest$?.subscribe((requested) => {
      if (!requested) return;
      onConfigSelected(requested);
      setEditor(({ version }) => ({ attributes: requested, version: version + 1 }));
    });
    return () => subscription?.unsubscribe();
  }, [starterConfigRequest$, onConfigSelected]);

  // the editor keeps its own state, so a new key is needed to load the picked configuration
  return (
    <div key={editor.version} css={{ display: 'contents' }}>
      {renderEditor(editor.attributes)}
    </div>
  );
};
