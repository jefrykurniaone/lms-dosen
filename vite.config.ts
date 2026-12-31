import { readFileSync } from 'node:fs';
import { paraglideVitePlugin } from '@inlang/paraglide-js';
import adapter from '@sveltejs/adapter-cloudflare';
import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, type Plugin } from 'vite';
import { serverCoverage } from './test/coverage-plugin.ts';

const E2E_ADAPTER_OPTIONS = {
	persistState: { path: '.cloudflare/state-e2e' },
	inspectorPort: false
} as const;
const BROWSER_ONLY_PACKAGE = /(^|\/)pdfjs-dist\//;
const BROWSER_ONLY_PREFIX = '\0browser-only:';

function keptOutOfWorker(): Plugin {
	return {
		name: 'kept-out-of-worker',
		enforce: 'pre',
		applyToEnvironment: (environment) => environment.name === 'ssr',
		resolveId: (source) =>
			BROWSER_ONLY_PACKAGE.test(source) ? `${BROWSER_ONLY_PREFIX}${source}` : null,
		load: (id) =>
			id.startsWith(BROWSER_ONLY_PREFIX) ? { code: 'export default "";', moduleType: 'js' } : null
	};
}

function previewOptions() {
	const certificate = process.env.E2E_CERTIFICATE;
	if (!certificate) return {};
	const pem = readFileSync(certificate);
	return { https: { key: pem, cert: pem } };
}

export default defineConfig(({ mode }) => ({
	preview: previewOptions(),
	plugins: [
		keptOutOfWorker(),
		tailwindcss(),
		sveltekit({ adapter: adapter(mode === 'e2e' ? E2E_ADAPTER_OPTIONS : {}) }),
		paraglideVitePlugin({
			project: './project.inlang',
			outdir: './src/lib/paraglide',
			strategy: ['localStorage', 'baseLocale'],
			emitTsDeclarations: true
		}),
		...(mode === 'test' ? [serverCoverage()] : [])
	]
}));
