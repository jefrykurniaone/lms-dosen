# lms-dosen

A web app for one lecturer to share materials, manage assignments and publish grades. SvelteKit 3 rendered in the browser (`ssr = false`), API endpoints and D1 on one Cloudflare Worker.

## Privacy

This repository is public. Never write a client name, campus, city, real student number, contact detail or secret into a file, fixture, test or commit message. Sample data is fictional.

## Commands

| Command                   | Does                                                                                                                                                     |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run dev`             | Local app with a local D1                                                                                                                                |
| `npm run check`           | Generates types, then type-checks                                                                                                                        |
| `npm run lint`            | Prettier and ESLint, 0 warnings. `npm run format` fixes formatting                                                                                       |
| `npm test`                | Builds the Worker in mode `test`, runs Vitest in the Workers runtime. Fails under 80% line coverage of `src/**/*.ts`, or of `workers/backup/src/**/*.ts` |
| `npm run build`           | Production build into `.cloudflare/output`                                                                                                               |
| `npm run build:backup`    | Builds the backup Worker in `workers/backup`. No secret needed in the default mode                                                                       |
| `npm run deploy:backup`   | Deploys that build to the real Cloudflare account. Needs `-- --mode uji` or `produksi`                                                                   |
| `npm run test:e2e`        | Playwright at 390 px and 1920 px against `npm run preview:e2e`. Set `E2E_PORT` when 4173 is taken                                                        |
| `npm run test:e2e:webkit` | The same tests at 390 px in WebKit, over HTTPS. Runs in CI, because Playwright has no WebKit for Fedora                                                  |

Vitest runs the built Worker, so use `npm test`; `npx vitest run` alone tests the previous build.

## Conventions

- Code is in English. `GLOSSARY.md` maps the Indonesian domain terms to the names used in code.
- No comments in code, except directives a tool needs. Functions stay within 40 lines and files within 300.
- Import app modules through `#lib/...` with the file extension, for example `#lib/api-client.ts`. `$lib` does not exist in SvelteKit 3.
- TypeScript stays on 6.0.x until `typescript-eslint` accepts a newer version.
- `main` takes changes only through a pull request with green checks. The owner can bypass this rule; an agent never does, even when signed in as the owner.

## API

- Endpoints live in `src/routes/api/<plural-noun>/+server.ts` and answer with `Response.json(...)`. JSON is camelCase, timestamps are ISO 8601 UTC, and the HTTP status is honest.
- `/api/auth/sign-in/username`, `/api/auth/sign-out` and `/api/auth/get-session` follow the Better Auth names on purpose, so the plural-noun rule does not apply to them.
- Every error has one shape, with `fields` empty when no field is at fault:

  ```json
  {
  	"error": {
  		"code": "validation_failed",
  		"message": "Request body is invalid",
  		"status": 422,
  		"fields": [{ "field": "username", "code": "required" }]
  	}
  }
  ```

- Endpoints throw and never build error responses. `src/lib/server/api-error.ts` has `ApiError`, `apiErrorForStatus(404)`, `validationFailed(fields)` and `readJson(request)`. `src/hooks.server.ts` shapes the response and logs a 5xx once, without bound query values.
- A new server hook goes after `handle` in a `sequence`, so its thrown errors get the same shape.
- `message` is for developers. The screen picks the user's text from `code`.
- An import is sent in batches of `STUDENTS_PER_BATCH` from `#lib/student-import/send-batches.ts`, each stored once under (Kelas, import ID, batch number): resend a batch unchanged, or get 409 `import_batch_mismatch`.
- The browser calls the API with `apiRequest` from `#lib/api-client.ts`. It throws `ApiRequestError` with `code`, `status` and `fields`; no answer is `network_error`, and an answer that is not JSON is `unexpected_response`.
- SvelteKit rejects a cross-site POST, PUT, PATCH or DELETE without a JSON `content-type` before any hook runs. Tests send `content-type: application/json` on those methods.

## Sign-in and secrets

- `requireSession(request.headers)` from `#lib/server/auth.ts` returns the signed-in user or throws 401 `unauthenticated`. It checks neither `role` nor `mustChangePassword`.
- `requireLecturer(headers)` from `#lib/server/access.ts` returns the signed-in lecturer, or throws 401 or 403 `forbidden`.
- `openSection(headers, sectionId)` from `access.ts` returns `{ user, section }` for its lecturer or an actively enrolled student, else throws 404 `section_not_found`.
- `manageSection(headers, sectionId)` is `openSection` for a change: a student who may open the Kelas gets 403.
- Never read `accounts.password` or mount `auth.handler`, because a password may only be checked after `login-attempts.ts` has recorded the attempt. Check one with `checkPassword` and hash a new one with `storedPasswordHash`, both from `auth.ts`.
- After a successful `checkPassword`, a password change or a new session counts only while the checked hash is still stored: put `isCurrentPasswordHash(userId, hash)` from `login-attempts.ts` in the `where` of the write. `openSession(user, hash)` does this and returns `null` if the password was replaced meanwhile, so answer that like a wrong password.
- ESLint rejects importing `password-hash.ts`, or `getAuth`, outside `auth.ts` and tests. A new config block that sets `no-restricted-imports` or `no-restricted-syntax` replaces that fence.
- Make an initial password with `generatePassword()` from `#lib/generated-password.ts`.
- While `mustChangePassword` is set, a hook answers 403 `password_change_required` on every API address except the session check, logout and `/api/password-changes`. The list is in `src/lib/server/password-gate.ts`.
- `SERVER_SECRET` needs at least 32 characters, or every API address answers 500 `server_misconfigured`. Server code reads it through `serverSecret()` from `auth.ts`.
- A local server takes it from `.dev.vars` (copy `.dev.vars.example`, never commit it). `npm run dev` reads that file once, at start, through Node's env file: restart after a change. A value already set in the shell wins.
- A secret starting with `insecure-test-only-` is public and works only in the test builds, which set their own.

## Lecturer titles

- `PUT /api/lecturer-profiles/mine` `{ "titlePrefix", "titleSuffix" }`, each text or `null`, answers 200 `{ "user": SessionUser }`, for the lecturer only. Both titles are `null` in a student's `SessionUser`.
- Show a lecturer's name with `displayName` from `#lib/display-name.ts`, never `name` alone. `section.lecturer` holds what it needs.

## Database

- `getDb()` in `src/lib/server/db/client.ts` returns Drizzle on the `DB` binding. Bindings are declared in `cloudflare.config.ts` and typed by `npm run sync`; read them from `cloudflare:workers`.
- Migrations live in `drizzle/`. After changing `schema.ts`, `coursework-schema.ts` or `grading-schema.ts` in `src/lib/server/db/`, make one with `npx drizzle-kit generate --name <name>`. Vitest applies them when the folder exists. A local server needs `cf d1 migrations apply <local id from cloudflare.config.ts> --dir drizzle --local`, with `--persist-to .cloudflare/state-e2e` inside the `preview:e2e` script for browser tests.
- Never run `cf d1` without `--local`, `cf deploy` or `npm run deploy:backup`, unless the owner asked for it: all reach the real Cloudflare account.
- `violationOf(error)` from `#lib/server/catalog.ts` answers `unique`, `foreign_key` or `null` for a failed Drizzle query.
- A query on the path of file upload or download, of reading the score table, of saving one personal score or of a student's score page goes through `compileQuery` from `#lib/server/db/compiled-query.ts`, because of the measured CPU limit: building SQL text took over half the CPU time of the app code in an upload. Write it once at module level with `sql.placeholder(name)`, or `valueFor(column, name)` for a timestamp in a condition or in `sql` text; then call `execute(values)`, or `bind(values)` inside `env.DB.batch`, whose rows stay raw. Other queries use `getDb()` directly.

## Files and materials

```
POST   /api/sections/{sectionId}/files?name=<name>   body = the file   -> 201 { "file": { "id", "name", "format", "sizeBytes" } }
GET    /api/sections/{sectionId}/files/{fileId}                        -> 200, the file
DELETE /api/sections/{sectionId}/files/{fileId}                        -> 204, only the uploader's own file that nothing uses
GET    /api/sections/{sectionId}/materials                             -> 200 { "materials": [{ "id", "title", "createdAt", "file" }] }
POST   /api/sections/{sectionId}/materials           { "title", "fileId" }   -> 201 { "material" }
PATCH  /api/sections/{sectionId}/materials/{materialId}   { "title"?, "fileId"? }   -> 200 { "material" }
DELETE /api/sections/{sectionId}/materials/{materialId}                -> 204, its file is deleted too
PUT    /api/sections/{sectionId}/material-order      { "materialIds": [...] }   -> 200 { "materials" }, or 409 when the ids are not exactly those of the Kelas
```

- A file is opened through one address only, `GET /api/sections/{sectionId}/files/{fileId}`, where `openFile` in `#lib/server/file-access.ts` decides from what uses the file. Never serve an R2 object from anywhere else. A new kind of use gets its condition there.
- A file is `reserved` while it uploads, `stored` once checked, `attached` while something uses it, then `deleting`. Code outside the upload service uses and releases files only through `#lib/server/file-store.ts`.
- To use files, run one Drizzle `batch`: your own insert with `areAllAttachable(ids, userId)` in its `where`, then `attachFiles(ids, userId)`. A file that is missing, of another account or already used writes nothing: answer 422 `validation_failed` on its field, code `unavailable`.
- To release files, run `releaseFiles(ids | subquery, condition?)` in the `batch` before the statement that deletes the references, then `purgeFiles(ids)` after the `batch`. It deletes the R2 object first and the row second, so recorded space is never smaller than the bucket, and it never throws. A `stored` or `reserved` file older than 24 hours is removed by a later upload.
- A D1 `batch` fails for `db.run(sql...)` or `db.all(sql...)` with parameters: use query builder statements.
- A join inside a D1 `batch` answers shifted columns when two tables share a column name, such as `materials.id` and `files.id`: read such a list outside the `batch`.
- On a screen, `FileUpload.svelte` uploads one file and `FileLink.svelte` shows one. A stored file that is not saved is deleted with `discardUpload` from `#lib/file-upload.ts`.
- A form with a `FileUpload` binds `hasProblem`, true while the last choice was refused or failed to upload. While it is true, saving sends nothing and moves focus to that upload.
- The groups of an assignment live under `/api/sections/{sectionId}/assignments/{assignmentId}`: `groups`, `group-memberships/{studentId}` and `group-copies`, for the lecturer only. A change there carries its conditions in the `where` of the write: the assignment is a group assignment of the Kelas, the student is actively enrolled, and a deleted group has no submission (409 `in_use`) and no group score (409 `group_scored`). `GroupView` has `hasScore` and `score`, and `GroupRoster.ownScores` has the individual score of each listed student who has one.
- A student reads and writes a Jawaban at `GET` and `PUT /api/sections/{sectionId}/assignments/{assignmentId}/submissions/mine`. The answer carries `state`, computed by `submissionStateAt` in `#lib/server/submission-state.ts`, so a screen never repeats the deadline rule.
- After the deadline, a late or missing Jawaban that has been graded is `graded`, and `PUT` answers 409 `submission_graded`; emptying the score makes it `late` again. `closed`, `ungrouped` and `locked` win over it. Graded means `isAnswerGraded`, published or not.
- A row of `GET .../assignments/{assignmentId}/submissions` has `isChangedAfterGrading`, computed on each read: the Jawaban was sent after its score was last saved. The same answer has `isScored` and `removedSubmissionCount`, the part of `submissionCount` that comes from students removed from the Kelas.
- `PUT submissions/mine` takes an optional `groupId`, the `group.id` last seen or `null`. Another group than the current one gets 409 `submission_changed`.
- `submissions` and `submission_items` are written only through `submit` in `#lib/server/submission-writes.ts`. The first statement of its `batch` checks everything in its own `where`: enrollment, assignment open, deadline, current group, `revision` and files. The later ones run only for the row with the `revision` that this request drew.
- `revision` is a random number, not a counter: compare it for equality only. A counter would let the loser of two simultaneous submissions pass for the winner.
- Late is never stored. Compute it with `isLate(submittedAt, dueAt)` from `submission-state.ts`: exactly at the deadline is on time.
- A YouTube link is checked with `youtubeLinkOf` from `#lib/youtube-link.ts`, on the screen and on the server.
- A browser test that leaves materials or assignments calls `clearCoursework()` from `e2e/classroom.ts` in `afterEach`, because a Kelas with either cannot be deleted. It also empties the grading tables. `saveSampleScheme(page, sectionId)` saves a scheme and answers its components.

## Grading

```
GET /api/sections/{sectionId}/grading-scheme   -> 200 { "scheme": Scheme | null, "parallelSections": [{ "id", "name" }] }
PUT /api/sections/{sectionId}/grading-scheme   { "revision", "components": [{ "id", "name", "weight" }], "rubricMinimums", "letterGrades": [{ "name", "minimum" }] }   -> 200, the same as GET
POST /api/sections/{sectionId}/assessments      { "componentId", "name", "hasRubric", "assignmentId": id | null }   -> 201 { "assessment" }
PATCH /api/sections/{sectionId}/assessments/{assessmentId}   { "name"?, "componentId"?, "hasRubric"?, "isPublished"? }   -> 200 { "assessment" }
DELETE /api/sections/{sectionId}/assessments/{assessmentId}?scoreCount=<n>   -> 204, only an unpublished assessment
PUT /api/sections/{sectionId}/assessment-links/{assignmentId}   { "assessmentId" }   -> 200 { "link": { "assignmentId", "assessmentId" } }
DELETE /api/sections/{sectionId}/assessment-links/{assignmentId}   -> 204
GET /api/sections/{sectionId}/scores   -> 200 { "scheme", "parallelSections", "students": [{ "id", "studentNumber", "name", "status" }], "groups": [{ "id", "assessmentId", "name", "studentIds" }], "scores": { assessmentId: { studentId: value } }, "groupScores": { assessmentId: { groupId: value } } }
PUT /api/sections/{sectionId}/assessments/{assessmentId}/scores/{studentId}   { "value": 0..10000 | null, "groupId": id | null }   -> 200 { "score": { "value", "effective" } }
PUT /api/sections/{sectionId}/assessments/{assessmentId}/group-scores/{groupId}   { "value": 0..10000 | null }   -> 200 { "groupScore": { "value" } }
POST /api/sections/{sectionId}/assessments/{assessmentId}/zero-fills   {}   -> 200 { "filledStudents" }
GET /api/sections/{sectionId}/score-changes?studentId=<id>   -> 200 { "changes": [{ "assessmentId", "cause", "oldValue", "newValue", "changedAt", "changedBy": { "name" } }] }, newest first
GET /api/sections/{sectionId}/scores/mine   -> 200 { "scores": null | { "components": [{ "name", "weight", "score", "assessments": [{ "name", "isPublished", "value", "rubricIndex" }] }], "finalScore", "letterGrade", "collected" } }
```

- Scores, weights and minimums are integers in hundredths in the database, the API and every calculation: 82.5 is `8250` and 25% is `2500`. Only `#lib/scoring/score-text.ts` turns them into text and back.
- `src/lib/scoring/` holds pure modules for the browser and the server, without Paraglide, Svelte or server code: `final-score.ts` and `grades.ts` compute, `score-text.ts` reads and writes numbers, and `scheme-rules.ts` lists the problems of a scheme per field.
- The screens use more modules of `src/lib/scoring/`: `score-sheet.ts` derives cells, summaries and counts from one `GET /scores` answer, `parallel-sheets.ts` reads that answer for every parallel Kelas and fails as a whole, `score-queue.ts` saves typed scores, and `rubric-texts.ts` and `default-scheme.ts` name the rubric grades and propose the first scheme.
- Parallel sections (Kelas paralel) have the same lecturer, course, program and term, and share one grading scheme. The scheme is found through those four columns and never stored in the Kelas. A Kelas without a saved scheme has `"scheme": null`.
- `scores/mine` is for an actively enrolled student only (the lecturer gets 403), and `scores` is `null` without a saved scheme. An unpublished score is never read from the database for it, and a filled draft answers the same as an empty one.
- The other grading addresses are for the lecturer only. `assignmentId` of an assessment is the assignment linked in the opened Kelas, or `null`.
- `revision` is the random number last seen, or `null` when there is no scheme yet. Another one gets 409 `grading_scheme_changed`. A new component is sent with `"id": null`, and one that is not sent is deleted.
- A component that still holds assessments gets 409 `component_in_use`, with `{ "field": "components.<component id>", "code": "in_use" }` for each one.
- `grading_components` is written only by `saveScheme` in `#lib/server/grading-schemes.ts`, because `revision` must change with it. The same module has `readScheme(section)` for the hot path, `schemeIdOf(sectionId)` as a subquery, and the condition `isAssessmentOf(assessmentId, sectionId)`.
- `#lib/server/score-conditions.ts` has the conditions for the `where` of a write: `isScoredIn(assessmentId, sectionId)`, `isAssignmentScored(target)` and `isAnswerGraded(target, { studentId } | { groupId })`. An override does not grade the answer of a group.
- An empty score is a missing row, never 0 or `null`.
- An assessment belongs to all parallel sections, a link to an assignment only to the opened Kelas. An assignment has at most one assessment, and an assessment at most one assignment per Kelas: otherwise 409 `assessment_linked`.
- A link that involves a group assignment cannot be made, removed or replaced while the Kelas has a score for the assessment: 409 `assessment_scored`.
- `isPublished: true` sets `published_at` once and never moves it, `false` empties it. It counts for all parallel sections, and writing scores ignores it.
- `scoreCount` is the number of rows of `scores` and `group_scores` of the assessment in all parallel sections, as the sender has seen it. Another number gets 409 `scores_changed`, and a published assessment 409 `assessment_published`: both are checked in the `where` of the write, and a refused request removes nothing. The deletion removes the scores, the history and the links, and keeps the assignments. Only `deleteAssessment` in `#lib/server/assessment-removal.ts` does it.
- The effective score of a student is their row in `scores`, otherwise the score of their group. A row in `scores` of a group member is an override (nilai khusus), and `null` as value removes it. Only a linked assignment of kind `group` gives an assessment groups. In SQL it is `effectiveScoreOf` from `#lib/server/section-scores.ts`.
- `groupId` with a personal score is the group the lecturer sees, `null` for none. Another one gets 409 `group_changed`, so a stale screen never creates an override by accident.
- `scores` and `group_scores` are written only by `score-writes.ts`, `group-score-writes.ts` and `zero-fills.ts` in `#lib/server/`, and `score_changes` only through `recordChanges` from `score-changes.ts`. Nothing changes a stored change. Deleting an assessment is the one removal of scores and stored changes.
- While the Kelas has a score for an assignment, a change never drops it silently. The condition is in the `where` of the write, from `score-conditions.ts`. Scores of a parallel Kelas do not count, and an assignment whose scores are all empty again is free.

  | Action in that Kelas              | Result                                                                    |
  | --------------------------------- | ------------------------------------------------------------------------- |
  | Delete the assignment             | 409 `assignment_scored`                                                   |
  | Change the kind of the assignment | 409 `assignment_scored`                                                   |
  | Delete a group with a group score | 409 `group_scored`                                                        |
  | Copy groups to the assignment     | 409 `assignment_scored`                                                   |
  | Move a student to another group   | Accepted. The score of the new group applies, unless there is an override |
  | Remove a student from their group | Accepted. The score is empty, unless there is an override                 |

- A move or removal that changes the effective score writes one `group_changed` change in the same `batch`, from `group-memberships.ts`.
- A write is one `batch`: `recordChanges` first, reading the scores as they were, then the score, both with the same conditions in their `where`. The last change of every student, a removed one included, equals the effective score. `recordChanges` writes no row when the score stays the same.
- Read changes by `changed_at` and then `rowid`, both descending. `recordChanges` never stores a time before the last change of that student, so this is the order of the writes even when two Workers' clocks differ.

## Tests

- A module that Vitest runs imports Paraglide messages as types only.
- Test behaviour through the public interface, beside the source: `<name>.test.ts`. Files named `+*` belong to routes, so a route test is `<route>.test.ts` in the same folder.
- Call an endpoint with `exports.default!.fetch('https://lms.example/api/...')` and read D1 through `env.DB`, both from `cloudflare:workers`.
- `test/setup.ts` empties every binding and reapplies the migrations before each test.
- `test/setup.ts` also exports `send`, `signIn`, `issueLink`, `createLecturer`, `count`, `everyStoredValue` and sample values such as `ORIGIN` and `SAMPLE_KEY`. A new table goes into its `TABLES`, which `everyStoredValue` reads.
- For signed-in accounts and Kelas data, `test/setup.ts` has `createAccount`, `createRecord`, `createSampleSection`, `createParallelSection`, `createAssessment` and `enroll`.
- To test a race, `beforeNextBatch(step)` from `test/setup.ts` runs a step between the read and the write of the next request, and `holdBatches(n)` lets `n` writes start together.
- Browser tests live in `e2e/*.spec.ts`. They share one D1 in `.cloudflare/state-e2e`, which is recreated on every run.
- Call `expectAccessible(page)` from `e2e/axe.ts` for every screen and open dialog. It checks WCAG 2.2 AA in light and dark mode.
- Below 768 px a signed-in header keeps its account controls, language and mode in a burger panel: reach them with the helpers in `e2e/header.ts`, never with `isVisible()` on the control itself.

## Screens

- Times are stored in UTC, and typed and shown in WIB whatever the device's time zone, through `#lib/wib-time.ts`. A deadline is typed to the minute and lasts to the end of it.
- Every user-facing string, `aria-label` included, is a message in both languages, in `messages/{id,en}.json` or a feature file below, used as `m.key()` from `#lib/paraglide/messages.js`. Indonesian is the default.
- Texts of a feature go in `messages/{id,en}/<feature>.json`: `materials`, `files`, `storage`, `assignments`, `groups`, `submissions`, `profile`, `grading`, `assessments`, `scores`, `results`, `reading` or `export`. Every key starts with its feature name, such as `materials_empty`, because the same key in two files overwrites one of them without a warning. A new file also goes into `pathPattern` in `project.inlang/settings.json`.
- Light mode is the default and ignores the system preference. Dark mode is the `dark` class on `<html>`, managed by `#lib/theme.svelte.ts`.
- `+layout.svelte` owns the header, the `<main>` element and the toaster. A page adds one `h1`, a `<title>` and its own width. Show a toast with `toast` from `svelte-sonner`.
- Under `/sections/[sectionId]`, the section layout owns the `h1` and writes `<title>` only while the Kelas is loading, not found or failed. Each page there writes its own `<title>`, with the Kelas name from `label` of the `opened-section` context, and adds its menu entry to `LECTURER_MENU` or `STUDENT_MENU` in that layout.
- A lecturer's page there fills the right panel by setting `opened.panel = { label, content }` of the `opened-section` context in an `$effect`, where `content` is a snippet. The layout clears it when the route or the Kelas changes; a component that drops its panel while the page stays sets `null`. Below 1024 px the panel stacks under the page. Students have none.
- Every `toast.error` passes `{ duration: Number.POSITIVE_INFINITY }`, so it stays until closed; a message that can repeat also passes a fixed `id`.
- Colours are the tokens in `src/app.css`:

  | Token                            | Use                                         |
  | -------------------------------- | ------------------------------------------- |
  | `background`, `card`             | Page and panel                              |
  | `foreground`, `muted-foreground` | Text and secondary text                     |
  | `border`                         | Separators only                             |
  | `input`                          | Borders of inputs and buttons, 3:1 contrast |
  | `brand`                          | Links, selection and focus                  |
  | `destructive`                    | Warnings and errors                         |

- `src/lib/components/ui/` comes from the shadcn-svelte generator, then its strings, borders and focus rings were adapted. Do not regenerate a file with `--overwrite`.
- WCAG 2.2 AA: text 4.5:1, controls 3:1, visible focus, everything by keyboard, targets of at least 24 px, a label on every input, readable at 320 px.
