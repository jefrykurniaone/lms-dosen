import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import svelte from 'eslint-plugin-svelte';
import { defineConfig, includeIgnoreFile } from 'eslint/config';
import globals from 'globals';
import path from 'node:path';
import ts from 'typescript-eslint';

const GENERATED_COMPONENTS = 'src/lib/components/ui/**';
const TYPED_PARSER_OPTIONS = { projectService: true, extraFileExtensions: ['.svelte'] };

export default defineConfig(
	includeIgnoreFile(path.resolve(import.meta.dirname, '.gitignore')),
	js.configs.recommended,
	ts.configs.recommendedTypeChecked,
	svelte.configs.recommended,
	prettier,
	svelte.configs.prettier,
	{
		languageOptions: {
			globals: { ...globals.browser, ...globals.node },
			parserOptions: TYPED_PARSER_OPTIONS
		},
		rules: {
			'@typescript-eslint/no-deprecated': 'error',
			'no-undef': 'off'
		}
	},
	{
		files: ['**/*.svelte', '**/*.svelte.ts'],
		languageOptions: { parserOptions: { ...TYPED_PARSER_OPTIONS, parser: ts.parser } }
	},
	{
		files: [GENERATED_COMPONENTS],
		rules: {
			'@typescript-eslint/no-unsafe-argument': 'off',
			'@typescript-eslint/no-unsafe-assignment': 'off',
			'svelte/no-navigation-without-resolve': 'off'
		}
	},
	{
		ignores: [GENERATED_COMPONENTS],
		rules: {
			complexity: ['error', 15],
			'max-depth': ['error', 3],
			'max-lines': ['error', 300],
			'max-lines-per-function': ['error', 40],
			'no-nested-ternary': 'error'
		}
	},
	{
		files: ['**/*.test.ts', '**/*.spec.ts'],
		rules: { 'max-lines-per-function': 'off' }
	}
);
