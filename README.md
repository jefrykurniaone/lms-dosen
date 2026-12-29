# lms-dosen

A web app for one lecturer to share course materials, manage assignments, and publish grades to the students of each class.

Status: the lecturer can sign in, set up study programs, courses, terms and classes, add, import and remove students, and reset their passwords. Students can sign in, set their own password and see their classes; course materials, assignments and grades come next.

## Stack

- SvelteKit 3 and Svelte 5, rendered in the browser
- Tailwind CSS and shadcn-svelte
- Paraglide for Indonesian (default) and English
- Drizzle ORM on Cloudflare D1
- Cloudflare Workers for hosting

## Getting started

You need Node.js 26 or newer.

```bash
npm ci
```

Before the first start, set `SERVER_SECRET` in `.dev.vars` and apply the migrations to the local database. [Local database](docs/lecturer-account.md#local-database) gives the commands, and how to create the lecturer account. Then:

```bash
npm run dev
```

The app opens on http://localhost:5173 with a local database, so no Cloudflare account is needed.

## Checks

```bash
npm run check
npm run lint
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

CI runs the same commands on every pull request and sends the coverage to SonarCloud. Without the `SONAR_TOKEN` secret, that last step is skipped with a warning.

## Working on the code

- [CLAUDE.md](CLAUDE.md) describes the conventions, the API contract, and how to write tests.
- [GLOSSARY.md](GLOSSARY.md) maps the Indonesian terms on screen to the names in the code.
