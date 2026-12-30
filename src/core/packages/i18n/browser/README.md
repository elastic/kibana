# @kbn/core-i18n-browser

When mounting a React tree, `coreStart.rendering.addContext` already provides translations for Kibana and EUI. If you mount a separate tree without that wrapper, put `coreStart.i18n.Context` at its root. It combines `I18nProvider` with the [EUI message mapping](src/i18n_eui_mapping.tsx).

[Browser bootstrap](/src/core/packages/root/browser-internal/src/kbn_bootstrap.ts) loads the [locale selected by the server](/src/core/packages/i18n/server/README.md) before Core setup. English uses the built-in messages without a fetch. If loading translations fails, bootstrap reports the error after setup, before start. That's why [I18nService](src/i18n_service.tsx) can supply a context to the fatal error screen before plugins get `coreStart.i18n`.
