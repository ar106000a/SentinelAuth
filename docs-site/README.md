# docs.sentinelauth.org

The developer documentation, built with [Starlight](https://starlight.astro.build)
into static files.

```bash
pnpm --filter docs-site dev    # http://localhost:3003
pnpm --filter docs-site build  # into docs-site/dist
```

- **Pages** are in `src/content/docs`. A new one also needs a place in the sidebar
  (`astro.config.mjs`) and in the visit counter (`api/src/services/visits.service.ts`;
  a test reminds you).
- **Code that people copy** is in `src/code` and shown with `<Source>`, so that it
  can be run exactly as it is printed. Run it when you change it. The quickstart's
  pages come from `dashboard/lib/quickstart-files.ts`, which the setup command
  uses too.
- **The API reference** is made from `api/openapi.json`. A test holds that file
  against the API.
- **The error list** is held against the API's source by `api/src/tests/docs.test.ts`.
