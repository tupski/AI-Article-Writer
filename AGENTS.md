# Repository guide

- Use Node.js 18 or newer. Run `npm start` to serve the app and `npm test` before handing off changes.
- [server.js](server.js) serves [public/index.html](public/index.html) and handles search, source extraction, and router requests. Edit the served page for browser changes.
- Keep server and browser changes in sync when changing API payloads. Use mock DNS, HTTP transport, and router responses for tests that cover network behavior.
- Keep real credentials in local environment settings. Use placeholders in [.env.example](.env.example) and never stage local environment files.
- Check Git status before edits and commits. Leave unrelated work and staged entries intact. Keep the README aligned with behavior verified in source.
