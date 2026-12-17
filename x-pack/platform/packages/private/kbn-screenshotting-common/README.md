# @kbn/screenshotting-common

Code shared by Kibana's two screenshot capture backends: the `screenshotting` plugin, which runs Chromium inside Kibana, and the `page_render_screenshotting` plugin, which renders through page-render-service.

Anything that decides how a capture is sized or shaped belongs here, so the two backends produce the same report for the same request.
