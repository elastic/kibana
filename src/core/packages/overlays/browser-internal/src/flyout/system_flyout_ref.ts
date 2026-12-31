/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { Subject, firstValueFrom } from 'rxjs';
import { unmountComponentAtNode } from 'react-dom';
import type { Root } from 'react-dom/client';
import type { OverlayRef } from '@kbn/core-mount-utils-browser';

/**
 * A SystemFlyoutRef is a reference to an opened system flyout panel.
 * It provides methods to close the flyout and integrates with the EUI Flyout Manager.
 */
export class SystemFlyoutRef implements OverlayRef {
  public readonly onClose: Promise<void>;
  private _isClosed = false;
  private closeSubject = new Subject<void>();
  private container: HTMLElement;
  private root: Root | null;
  /** Wired by the service once the flyout is rendered. */
  public titleSetter: ((title: string) => void) | null = null;

  constructor(container: HTMLElement, root?: Root) {
    this.container = container;
    this.root = root ?? null;
    this.onClose = firstValueFrom(this.closeSubject);
  }

  public setTitle(title: string): void {
    if (!this._isClosed) this.titleSetter?.(title);
  }

  public get isClosed(): boolean {
    return this._isClosed;
  }

  public close(): Promise<void> {
    if (!this._isClosed) {
      this._isClosed = true;
      if (this.root) {
        this.root.unmount();
        this.root = null;
      } else {
        unmountComponentAtNode(this.container);
      }
      this.container.remove();

      this.closeSubject.next();
      this.closeSubject.complete();
    }
    return this.onClose;
  }
}
