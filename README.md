# lms-dosen

A web app for one lecturer to share course materials, manage assignments, and publish grades to the students of each class.

Status: the application shell and the quality checks are in place. Sign-in and classes come next.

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
npm run dev
```

The app opens on http://localhost:5173 with a local database, so no Cloudflare account is needed. Local secrets go into `.dev.vars`; copy `.dev.vars.example` to start.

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
