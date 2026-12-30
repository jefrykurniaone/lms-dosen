import { readFileSync } from 'node:fs';
import { paraglideVitePlugin } from '@inlang/paraglide-js';
import adapter from '@sveltejs/adapter-cloudflare';
import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';
import { serverCoverage } from './test/coverage-plugin.ts';

const E2E_ADAPTER_OPTIONS = {
	persistState: { path: '.cloudflare/state-e2e' },
	inspectorPort: false
} as const;

function previewOptions() {
	const certificate = process.env.E2E_CERTIFICATE;
	if (!certificate) return {};
	const pem = readFileSync(certificate);
	return { https: { key: pem, cert: pem } };
}

export default defineConfig(({ mode }) => ({
	preview: previewOptions(),
	plugins: [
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
