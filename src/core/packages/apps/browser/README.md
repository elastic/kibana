# @kbn/core-apps-browser

During setup, [CoreAppsService](src/core_app.ts) registers two built-in apps with [Application](/src/core/packages/application/browser-internal/src/application_service.tsx). Neither appears in navigation. This package has no public exports for plugins.

- **Server Status** runs without Chrome at `/status`. When the [server route](/src/core/packages/apps/server-internal/src/core_app.ts) allows anonymous access, Core also registers `/status` as an anonymous path in the browser. The [status loader](src/status/lib/load_status.ts) handles both full and redacted `/api/status` responses. A `503` with a Kibana status payload is still useful: the page can show what's unavailable.
- **App Error** shows an [application error page](src/errors/error_application.tsx) while Kibana is still running. Keep its import synchronous so a failed network request can't prevent the error page itself from loading.

At start, the service [warns about a missing `server.publicBaseUrl`](src/errors/public_base_url.tsx) unless the browser is on `localhost` or `127.0.0.1`, or the user has muted the warning.
