import { env } from 'cloudflare:workers';
import { fillPlaceholders, sql, type Column, type Query } from 'drizzle-orm';

type Values = Record<string, unknown>;

type PreparedQuery<Result> = {
	getQuery(): Query;
	execute(values: Values): Promise<Result>;
};

export type CompiledQuery<Result> = {
	execute(values: Values): Promise<Result>;
	bind(values: Values): D1PreparedStatement;
};

export function valueFor(column: Column, name: string) {
	return sql.param<unknown, unknown>(sql.placeholder(name), column);
}

export function compileQuery<Result>(
	build: () => { prepare(): PreparedQuery<Result> }
): CompiledQuery<Result> {
	let prepared: PreparedQuery<Result> | undefined;
	const compiled = () => (prepared ??= build().prepare());
	return {
		execute: (values) => compiled().execute(values),
		bind: (values) => {
			const { sql: text, params } = compiled().getQuery();
			return env.DB.prepare(text).bind(...fillPlaceholders(params, values));
		}
	};
}
