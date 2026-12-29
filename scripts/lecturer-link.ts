import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { LOCAL_DATABASE_ID } from '../cloudflare.config.ts';
import {
	hashSetupToken,
	issueSetupLinkStatements,
	newSetupToken,
	SETUP_LINK_TTL_MS,
	type SqlStatement
} from '../src/lib/server/setup-links.ts';
import { isValidUsername, normalizeUsername } from '../src/lib/username.ts';

export type LinkTarget =
	{ kind: 'local'; persistTo?: string } | { kind: 'remote'; databaseId: string };

export type LinkRequest = { target: LinkTarget; username: string; name: string; origin: string };

type RunSql = (cfArguments: string[]) => void;

const CF = fileURLToPath(new URL('../node_modules/.bin/cf', import.meta.url));
const PROJECT_ROOT = fileURLToPath(new URL('..', import.meta.url));
const DATABASE_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const MAXIMUM_NAME_LENGTH = 100;
const MINUTE_MS = 60_000;
const SQL_FAILED =
	'cf could not run the SQL, so no link was made. A message about setup_links.user_id means that the username belongs to a student.';
const USAGE = `Creates or recovers a lecturer account and prints a one-time link.

  Local database, for development and browser tests:
    node scripts/lecturer-link.ts --local --username <username> --name "<name>" --origin http://localhost:5173

  Real database, run by the owner of the Cloudflare account:
    node scripts/lecturer-link.ts --remote --database-id <uuid> --username <username> --name "<name>" --origin https://<address>

  --persist-to <dir>  With --local: the folder of the local database
  --dry-run           Print the cf command and run nothing`;

export class UsageError extends Error {}

function runCf(cfArguments: string[]): void {
	try {
		execFileSync(CF, cfArguments, {
			cwd: PROJECT_ROOT,
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'inherit']
		});
	} catch (error) {
		const { stdout = '' } = error as { stdout?: string };
		throw new Error(`${SQL_FAILED}\n${stdout}`.trim(), { cause: error });
	}
}

export function cfArguments(target: LinkTarget, statements: SqlStatement[]): string[] {
	const batch = ['--batch', JSON.stringify(statements)];
	if (target.kind === 'remote') return ['d1', 'query', target.databaseId, ...batch];
	const persistTo = target.persistTo ? ['--persist-to', target.persistTo] : [];
	return ['d1', 'raw', LOCAL_DATABASE_ID, '--local', ...persistTo, ...batch];
}

function checkedOrigin(origin: string, target: LinkTarget): string {
	if (!URL.canParse(origin)) throw new UsageError(`--origin is not an address: ${origin}`);
	const { protocol, origin: normalized } = new URL(origin);
	if (target.kind === 'remote' && protocol !== 'https:') {
		throw new UsageError('--origin must start with https:// for the real database');
	}
	return normalized;
}

function checkedRequest(request: LinkRequest): LinkRequest {
	const username = normalizeUsername(request.username);
	const name = request.name.trim();
	if (!isValidUsername(username)) {
		throw new UsageError('--username needs 3 to 30 of: a-z, 0-9, dot, underscore, hyphen');
	}
	if (name.length === 0 || name.length > MAXIMUM_NAME_LENGTH) {
		throw new UsageError(`--name needs 1 to ${MAXIMUM_NAME_LENGTH} characters`);
	}
	if (request.target.kind === 'remote' && !DATABASE_ID.test(request.target.databaseId)) {
		throw new UsageError('--database-id must be the UUID of the D1 database');
	}
	return { ...request, username, name, origin: checkedOrigin(request.origin, request.target) };
}

export async function issueLecturerLink(input: LinkRequest, run: RunSql = runCf): Promise<string> {
	const { target, username, name, origin } = checkedRequest(input);
	const token = newSetupToken();
	const statements = issueSetupLinkStatements({
		userId: randomUUID(),
		linkId: randomUUID(),
		username,
		name,
		tokenHash: await hashSetupToken(token),
		now: new Date()
	});
	run(cfArguments(target, statements));
	return `${origin}/setup#token=${token}&username=${encodeURIComponent(username)}`;
}

function targetFrom(values: Record<string, string | boolean | undefined>): LinkTarget {
	if (Boolean(values.local) === Boolean(values.remote)) {
		throw new UsageError('Choose the database: --local or --remote');
	}
	if (values.local) {
		if (values['database-id']) throw new UsageError('--database-id belongs to --remote');
		return { kind: 'local', persistTo: values['persist-to'] as string | undefined };
	}
	if (values['persist-to']) throw new UsageError('--persist-to belongs to --local');
	return { kind: 'remote', databaseId: String(values['database-id'] ?? '') };
}

function readArguments(argv: string[]) {
	try {
		return parseArgs({
			args: argv,
			options: {
				local: { type: 'boolean' },
				remote: { type: 'boolean' },
				'database-id': { type: 'string' },
				'persist-to': { type: 'string' },
				username: { type: 'string' },
				name: { type: 'string' },
				origin: { type: 'string' },
				'dry-run': { type: 'boolean' }
			}
		}).values;
	} catch (error) {
		throw new UsageError(error instanceof Error ? error.message : String(error), { cause: error });
	}
}

async function main(argv: string[]): Promise<void> {
	const values = readArguments(argv);
	const target = targetFrom(values);
	const { username, name, origin } = values;
	if (!username || !name || !origin) {
		throw new UsageError('--username, --name and --origin are required');
	}
	const printCommand: RunSql = (cfArgs) => console.log(['cf', ...cfArgs].join(' '));
	const run = values['dry-run'] ? printCommand : undefined;
	const link = await issueLecturerLink({ target, username, name, origin }, run);
	if (values['dry-run']) return;
	const database = target.kind === 'local' ? 'the local database' : 'the REAL database';
	console.log(`Lecturer "${normalizeUsername(username)}" is ready in ${database}.`);
	console.log(`Every session of this account is signed out and its lock is cleared.`);
	console.log(
		`Send this link once. It works one time, for ${SETUP_LINK_TTL_MS / MINUTE_MS} minutes:`
	);
	console.log(link);
}

if (import.meta.main) {
	try {
		await main(process.argv.slice(2));
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		console.error(error instanceof UsageError ? `${message}\n\n${USAGE}` : message);
		process.exitCode = 1;
	}
}
