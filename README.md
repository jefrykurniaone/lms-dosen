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

CI runs the same commands on every pull request and every push to `main`. They are split over jobs that run side by side:

- **Code checks** runs all of them except the browser tests.
- **Browser tests** runs `npm run test:e2e` twice, once for the `phone` project and once for the `desktop` project, each on its own runner.
- **Verify** passes only when both of these succeeded. A failed, cancelled or skipped job turns it red.

CI also runs:

- `npm audit --audit-level=high`, which fails on a known vulnerability of level high or critical.
- SonarCloud, which fails when the quality gate is red. Without the `SONAR_TOKEN` secret, as on a Dependabot pull request, this step is skipped with a warning.
- `npm run test:e2e:webkit`, the browser tests at 390 px in WebKit, the engine of Safari. It has its own job, **Phone in WebKit**, and runs over HTTPS with a certificate made for that run, because WebKit drops the secure session cookie on `http://localhost`. Playwright supports WebKit on Debian and Ubuntu but not on Fedora, so there it runs in CI only. On Debian or Ubuntu, run `npx playwright install --with-deps webkit` first.

`main` accepts changes only through a pull request with green checks. It rejects a force push and cannot be deleted. The owner of the repository can bypass these rules.

## Working on the code

- [CLAUDE.md](CLAUDE.md) describes the conventions, the API contract, and how to write tests.
- [GLOSSARY.md](GLOSSARY.md) maps the Indonesian terms on screen to the names in the code.
