# @kbn/core-fatal-errors-browser

Use `core.fatalErrors.add(error, source)` only when Kibana can't continue. On the first fatal error, [browser Core](/src/core/packages/root/browser-internal/src/core_system.ts) stops plugins and services before [FatalErrorsService](src/fatal_errors_service.tsx) replaces the page with the error screen. **`add` throws the original error and never returns.** For a recoverable failure, keep the app running and show a notification instead.

`core.fatalErrors.catch` customizes the screen. It doesn't let the app recover. The [screen](src/fatal_error_screen.tsx) collects subsequent errors. The first registered condition that matches **every** collected error selects the handler. A later, unrelated error can therefore switch the screen back to the [default view](src/generic_error.tsx), which shows the Kibana version, build and error details.

The screen can appear before Core finishes starting. Custom handlers shouldn't depend on running plugins or start services. Core gets its [translation context](/src/core/packages/i18n/browser/README.md) early for this reason.

The [package root](index.ts) exports the public contract types. Core uses [`/internal`](internal.ts); tests can import `fatalErrorsServiceMock` from [`@kbn/core-fatal-errors-browser/mocks`](mocks.ts).
