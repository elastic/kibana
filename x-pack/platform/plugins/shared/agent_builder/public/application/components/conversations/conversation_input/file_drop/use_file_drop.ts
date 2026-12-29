/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useRef, useState } from 'react';

/** Marks the element that is the drop area of the composers inside it. */
export const FILE_DROP_SCOPE_ATTRIBUTE = 'data-agent-builder-drop-scope';
export const fileDropScopeProps = { [FILE_DROP_SCOPE_ATTRIBUTE]: 'true' };

const hasFiles = (event: DragEvent): boolean =>
  Array.from(event.dataTransfer?.types ?? []).includes('Files');

/**
 * Lets the user drop files on the conversation the composer belongs to: the closest element marked
 * with FILE_DROP_SCOPE_ATTRIBUTE, or else the parent of the element given the `anchorRef`.
 * The listeners are on that element and not on the window, because the page and a flyout can both
 * show a composer at once and only the one that is dragged over should react.
 */
export const useFileDrop = ({
  onDropFiles,
  disabled,
}: {
  onDropFiles: (files: File[]) => void;
  disabled?: boolean;
}): { anchorRef: (element: HTMLElement | null) => void; dropArea: DOMRect | undefined } => {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [dropArea, setDropArea] = useState<DOMRect | undefined>();
  const onDropFilesRef = useRef(onDropFiles);
  onDropFilesRef.current = onDropFiles;

  useEffect(() => {
    const scope =
      anchor?.closest<HTMLElement>(`[${FILE_DROP_SCOPE_ATTRIBUTE}]`) ?? anchor?.parentElement;
    if (!scope) return;

    // Moving over a child fires dragenter on it before dragleave on the previous one.
    let depth = 0;
    const reset = () => {
      depth = 0;
      setDropArea(undefined);
    };

    const onDragEnter = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      if (disabled) return;
      depth += 1;
      if (depth === 1) setDropArea(scope.getBoundingClientRect());
    };
    // Without preventDefault on dragover the browser opens the file instead of dropping it. This
    // holds while disabled too, so a file dropped by mistake does not replace the page.
    const onDragOver = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
    };
    const onDragLeave = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDropArea(undefined);
    };
    const onDrop = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      if (disabled) return;
      const files = Array.from(event.dataTransfer?.files ?? []);
      reset();
      if (files.length > 0) onDropFilesRef.current(files);
    };

    scope.addEventListener('dragenter', onDragEnter);
    scope.addEventListener('dragover', onDragOver);
    scope.addEventListener('dragleave', onDragLeave);
    scope.addEventListener('drop', onDrop);
    return () => {
      scope.removeEventListener('dragenter', onDragEnter);
      scope.removeEventListener('dragover', onDragOver);
      scope.removeEventListener('dragleave', onDragLeave);
      scope.removeEventListener('drop', onDrop);
      reset();
    };
  }, [anchor, disabled]);

  return { anchorRef: setAnchor, dropArea };
};
