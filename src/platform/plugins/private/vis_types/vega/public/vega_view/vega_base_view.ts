/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { IExternalUrl } from '@kbn/core/public';
import type { Loader, LoggerInterface, View, ViewOptions } from 'vega';
import { loader, logger, Warn, expressionFunction } from 'vega';
import { expressionInterpreter } from 'vega-interpreter';
import { i18n } from '@kbn/i18n';
import { VEGA_FUNCTION_NAMES } from '@kbn/vega-sandbox';
import { Utils } from '../data_model/utils';
import { TooltipHandler } from './vega_tooltip';

import { getEnableExternalUrls } from '../services';
import type { IServiceSettings } from './vega_map_view/service_settings/service_settings_types';
import type { VegaRenderDescriptor } from '../data_model/types';
import type { VegaFilterActionHandler } from '../types';
import type { createVegaStateRestorer } from '../lib/vega_state_restorer';

export interface VegaViewParams {
  parentEl: HTMLDivElement;
  descriptor: VegaRenderDescriptor;
  /** Receives every error the view displays, so the parent can surface it (e.g. in the inspector). */
  onError: (message: string) => void;
  /** Receives the live Vega view once it is created, so the parent can inspect its data and signals. */
  onViewCreated: (view: View) => void;
  onFilterAction: VegaFilterActionHandler;
  serviceSettings: IServiceSettings;
  vegaStateRestorer: ReturnType<typeof createVegaStateRestorer>;
  externalUrl: IExternalUrl;
  showWarnings: boolean;
}

const ALLOWED_LOADER_OPTIONS = ['target', 'rel'] as const;

/** vega's `Loader` type omits the `options` the loader applies when sanitizing hyperlinks. */
type VegaLoader = Loader & {
  options?: Partial<Record<(typeof ALLOWED_LOADER_OPTIONS)[number], string>>;
};

export interface VegaViewConfig extends ViewOptions {
  loader: VegaLoader;
  logger: LoggerInterface;
}

/** A Vega view carrying the Kibana view that renders it, read by the global expression functions. */
type KibanaVegaView = View & { _kibanaView?: VegaBaseView };

type DestroyHandler = () => void;

// Vega's extension functions are global. When called, we forward the call to the instance's
// parent as a filter action; the parent validates it, so the view never builds filters itself.
for (const funcName of VEGA_FUNCTION_NAMES) {
  if (!expressionFunction(funcName)) {
    expressionFunction(
      funcName,
      function handlerFwd(
        this: {
          context: {
            dataflow: { _kibanaView: VegaBaseView; runAfter: (fn: () => void) => void };
          };
        },
        ...args: unknown[]
      ) {
        const view = this.context.dataflow;
        view.runAfter(() => view._kibanaView.emitFilterAction(funcName, args));
      }
    );
  }
}

const getExternalUrlsAreNotEnabledError = () =>
  new Error(
    i18n.translate('visTypeVega.vegaParser.baseView.externalUrlsAreNotEnabledErrorMessage', {
      defaultMessage:
        'External URLs are not enabled. Add {enableExternalUrls} to {kibanaConfigFileName}',
      values: {
        enableExternalUrls: 'vis_type_vega.enableExternalUrls: true',
        kibanaConfigFileName: 'kibana.yml',
      },
    })
  );

const getExternalUrlServiceError = (uri: string) =>
  new Error(
    i18n.translate('visTypeVega.vegaParser.baseView.externalUrlServiceErrorMessage', {
      defaultMessage:
        'External URL [{uri}] was denied by ExternalUrl service. You can configure external URL policies using "{externalUrlPolicy}" setting in {kibanaConfigFileName}.',
      values: {
        uri,
        externalUrlPolicy: 'externalUrl.policy',
        kibanaConfigFileName: 'kibana.yml',
      },
    })
  );

export abstract class VegaBaseView {
  readonly _descriptor: VegaRenderDescriptor;
  protected readonly _onViewCreated: VegaViewParams['onViewCreated'];
  protected readonly _serviceSettings: IServiceSettings;
  protected readonly _vegaStateRestorer: VegaViewParams['vegaStateRestorer'];
  _container: HTMLDivElement | null = null;
  protected _controls: HTMLDivElement | null = null;
  protected _vegaViewConfig: VegaViewConfig | null = null;

  private readonly _parentEl: HTMLDivElement;
  private readonly _trustedDataUrls: Set<string>;
  private readonly _onError: VegaViewParams['onError'];
  private readonly _onFilterAction: VegaFilterActionHandler;
  private readonly _externalUrl: IExternalUrl;
  private readonly _enableExternalUrls: boolean;
  private readonly _showWarnings: boolean;
  private _view: View | null = null;
  private _messages: HTMLUListElement | null = null;
  private _destroyHandlers: DestroyHandler[] | null = [];
  private _ongoingDestroy?: Promise<void[]>;
  private _initialized = false;

  constructor(opts: VegaViewParams) {
    this._parentEl = opts.parentEl;
    this._descriptor = opts.descriptor;
    this._trustedDataUrls = new Set(opts.descriptor.trustedDataUrls);
    this._onError = opts.onError;
    this._onViewCreated = opts.onViewCreated;
    this._serviceSettings = opts.serviceSettings;
    this._onFilterAction = opts.onFilterAction;
    this._externalUrl = opts.externalUrl;
    this._enableExternalUrls = getEnableExternalUrls();
    this._showWarnings = opts.showWarnings;
    this._vegaStateRestorer = opts.vegaStateRestorer;
  }

  /** Builds the Vega view inside the container; each concrete view type renders differently. */
  protected abstract _initViewCustomizations(): Promise<void>;

  protected onViewContainerResize?(): void | Promise<void>;

  async init(): Promise<void> {
    if (this._initialized) throw new Error(); // safety
    this._initialized = true;

    try {
      if (this._descriptor.useResize) {
        this._parentEl.classList.add('vgaVis--autoresize');
      } else {
        this._parentEl.classList.remove('vgaVis--autoresize');
      }
      this._parentEl.replaceChildren();
      this._parentEl.classList.add('vgaVis');
      this._parentEl.style.flexDirection = this._descriptor.containerDir;

      // bypass the onWarn warning checks - in some cases warnings may still need to be shown despite being disabled
      for (const warn of this._descriptor.warnings) {
        this._addMessage('warn', warn);
      }

      if (this._descriptor.error) {
        this.onError(this._descriptor.error);
        return;
      }

      this._container = document.createElement('div');
      this._container.classList.add('vgaVis__view');
      this._parentEl.append(this._container);

      this._controls = document.createElement('div');
      this._controls.classList.add(
        `vgaVis__controls`,
        `vgaVis__controls--${this._descriptor.controlsDir}`
      );
      this._parentEl.append(this._controls);

      this._addDestroyHandler(() => {
        if (this._container) {
          this._container.remove();
          this._container = null;
        }
        if (this._controls) {
          this._controls.remove();
          this._controls = null;
        }
        if (this._messages) {
          this._messages.remove();
          this._messages = null;
        }
        if (this._view) {
          const state = this._view.getState();
          if (state) {
            this._vegaStateRestorer.save(state);
          }
          this._view.finalize();
        }
        this._view = null;
        this._vegaViewConfig = null;
      });

      this._vegaViewConfig = this.createViewConfig();

      await this._initViewCustomizations();
    } catch (err) {
      this.onError(err);
    }
  }

  private handleExternalUrlError(externalUrlError: Error): never {
    this.onError(externalUrlError);
    throw externalUrlError;
  }

  createViewConfig(): VegaViewConfig {
    // Override URL sanitizer to prevent external data loading (if disabled)
    const vegaLoader: VegaLoader = loader();
    const originalSanitize = vegaLoader.sanitize.bind(vegaLoader);
    vegaLoader.sanitize = async (uri, options) => {
      // URLs Kibana resolved on the spec's behalf (e.g. EMS files) skip the check.
      const isTrustedUrl = this._trustedDataUrls.has(uri);
      if (!isTrustedUrl && !this._externalUrl.isInternalUrl(uri)) {
        if (!this._enableExternalUrls) {
          this.handleExternalUrlError(getExternalUrlsAreNotEnabledError());
        } else if (!this._externalUrl.validateUrl(uri)) {
          this.handleExternalUrlError(getExternalUrlServiceError(uri));
        }
      }
      const result: { href: string; crossOrigin?: null } = await originalSanitize(uri, options);
      // This will allow Vega users to load images from any domain.
      result.crossOrigin = null;

      return result;
    };

    const vegaSpec = this._descriptor.isVegaLite ? this._descriptor.vlspec : this._descriptor.spec;
    const usermetaLoaderOptions = vegaSpec.usermeta?.embedOptions?.loader;
    const sanitizedLoaderOptions: VegaLoader['options'] = {};
    for (const key of ALLOWED_LOADER_OPTIONS) {
      if (usermetaLoaderOptions?.[key] != null) {
        sanitizedLoaderOptions[key] = String(usermetaLoaderOptions[key]);
      }
    }
    vegaLoader.options = sanitizedLoaderOptions;

    const vegaLogger = logger(Warn);

    vegaLogger.warn = (...args) => {
      this.onWarn(...args);
      return vegaLogger;
    };
    vegaLogger.error = (...args) => {
      this.onError(...args);
      return vegaLogger;
    };

    return {
      expr: expressionInterpreter,
      renderer: this._descriptor.renderer,
      loader: vegaLoader,
      logger: vegaLogger,
    };
  }

  onError(...args: unknown[]): void {
    const error = Utils.formatErrorToStr(...args);
    this._addMessage('err', error);
    this._onError(error);
  }

  onWarn(...args: unknown[]): void {
    if (this._showWarnings && (!this._descriptor || !this._descriptor.hideWarnings)) {
      this._addMessage('warn', Utils.formatWarningToStr(...args));
    }
  }

  private _addMessage(type: 'warn' | 'err', text: string): void {
    if (!this._messages) {
      this._messages = document.createElement('ul');
      this._messages.classList.add('vgaVis__messages');
      this._parentEl.append(this._messages);
    }
    const isMessageAlreadyDisplayed = [
      ...this._messages.querySelectorAll(`:scope pre.vgaVis__messageCode`),
    ].some((element) => element.textContent === text);
    if (!isMessageAlreadyDisplayed) {
      const messageCodeEl = document.createElement('pre');
      messageCodeEl.classList.add('vgaVis__messageCode');
      messageCodeEl.textContent = text;

      const messageItemEl = document.createElement('li');
      messageItemEl.classList.add(`vgaVis__message`, `vgaVis__message--${type}`);
      messageItemEl.append(messageCodeEl);

      this._messages.append(messageItemEl);
    }
  }

  async resize(dimensions?: { height: number; width: number }): Promise<void> {
    if (this._descriptor.useResize && this._view) {
      this.updateVegaSize(this._view, dimensions);
      await this._view.runAsync();

      this.onViewContainerResize?.();
    }
  }

  protected updateVegaSize(view: View, dimensions?: { height: number; width: number }): boolean {
    const width = Math.floor(Math.max(0, dimensions?.width ?? this._container.clientWidth - 1));
    const height = Math.floor(Math.max(0, dimensions?.height ?? this._container.clientHeight - 1));

    if (view.width() !== width || view.height() !== height) {
      view.width(width).height(height);
      return true;
    }
    return false;
  }

  protected async setView(view: KibanaVegaView): Promise<void> {
    if (this._view === view) return;

    if (this._view) {
      this._view.finalize();
    }

    this._view = view;

    if (view) {
      // Global vega expression handler uses it to call custom functions
      view._kibanaView = this;

      if (this._descriptor.tooltips) {
        // position and padding can be specified with
        // {config:{kibana:{tooltips: {position: 'top', padding: 15 } }}}
        const tthandler = new TooltipHandler(this._container, view, this._descriptor.tooltips);

        // Vega bug workaround - need to destroy tooltip by hand
        this._addDestroyHandler(() => tthandler.hideTooltip());
      }

      const state = this._vegaStateRestorer.restore();

      if (state) {
        await view.setState(state);
      } else {
        await view.runAsync();
      }
    }
  }

  /** Forwards a filter action raised by the spec to the parent, displaying any error it reports. */
  async emitFilterAction(fn: string, args: readonly unknown[]): Promise<void> {
    try {
      await this._onFilterAction({ fn, args });
    } catch (err) {
      this.onError(err);
    }
  }

  destroy(): Promise<void[]> {
    // properly handle multiple destroy() calls by converting this._destroyHandlers
    // into the _ongoingDestroy promise, while handlers are being disposed
    if (this._destroyHandlers) {
      // If no destroy is yet running, execute all handlers and wait for all of them to resolve.
      this._ongoingDestroy = Promise.all(this._destroyHandlers.map((v) => v()));
      this._destroyHandlers = null;
    }
    return this._ongoingDestroy;
  }

  protected _addDestroyHandler(handler: DestroyHandler): void {
    // If disposing hasn't started yet, enqueue it, otherwise dispose right away
    // This creates a minor issue - if disposing has started but not yet finished,
    // and we dispose the new handler right away, the destroy() does not wait for it.
    // This behavior is no different from the case when disposing has already completed,
    // so it shouldn't create any issues.
    if (this._destroyHandlers) {
      this._destroyHandlers.push(handler);
    } else {
      handler();
    }
  }
}
