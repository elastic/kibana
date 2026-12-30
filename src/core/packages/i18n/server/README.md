# @kbn/core-i18n-server

`coreSetup.i18n.getLocale()` returns the server's [configured default](src/i18n_config.ts), **not necessarily the language the user sees**. During preboot and setup, [I18nService](src/i18n_service.ts) registers Kibana and plugin translations for the configured locales and initializes server-side translations in `i18n.defaultLocale`.

For each page, [Rendering chooses the display language](/src/core/packages/rendering/server-internal/src/resolve_locale.ts) in this order: the user's profile, the `KBN_LOCALE` cookie, a non-English server default, the browser's `Accept-Language`, then English. `i18n.allowLocaleCookie` and `i18n.detectBrowserLocale` control the cookie and browser steps respectively.

When locale cookies are enabled, Rendering saves the resolved locale in `KBN_LOCALE`. Changing `i18n.defaultLocale` won't override a returning browser's valid cookie.

For non-English pages, Rendering gives the [browser](/src/core/packages/i18n/browser/README.md) a translation URL. Unless Kibana uses a CDN, the URL includes a hash for that locale. The [translation route](src/routes/translations.ts) serves the default locale from memory, loads other locales on demand and returns `404` for an unknown locale or stale hash.
