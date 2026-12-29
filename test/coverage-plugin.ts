import { createInstrumenter } from 'istanbul-lib-instrument';
import type { Plugin } from 'vite';

const SERVER_ENVIRONMENT = 'ssr';
const APP_TYPESCRIPT = /\/src\/.*\.ts$/;
const BUILT_COPY_SUFFIX = '?built';

export function serverCoverage(): Plugin {
	const instrumenter = createInstrumenter({
		esModules: true,
		compact: false,
		coverageVariable: '__VITEST_COVERAGE__',
		coverageGlobalScope: 'globalThis',
		coverageGlobalScopeFunc: false
	});

	return {
		name: 'server-coverage',
		enforce: 'post',
		apply: 'build',
		transform(code, id) {
			if (this.environment.name !== SERVER_ENVIRONMENT || !APP_TYPESCRIPT.test(id)) return;
			const sourceMap = this.getCombinedSourcemap();
			return {
				code: instrumenter.instrumentSync(code, id + BUILT_COPY_SUFFIX, {
					...sourceMap,
					version: String(sourceMap.version),
					sources: sourceMap.sources.map((source) => source ?? id)
				}),
				map: JSON.stringify(instrumenter.lastSourceMap())
			};
		}
	};
}
