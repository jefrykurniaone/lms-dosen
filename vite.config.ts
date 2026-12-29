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

export default defineConfig(({ mode }) => ({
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
