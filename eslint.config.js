import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import svelte from 'eslint-plugin-svelte';
import { defineConfig, includeIgnoreFile } from 'eslint/config';
import globals from 'globals';
import path from 'node:path';
import ts from 'typescript-eslint';

const GENERATED_COMPONENTS = 'src/lib/components/ui/**';
const TYPED_PARSER_OPTIONS = { projectService: true, extraFileExtensions: ['.svelte'] };
const AUTH_MODULE = 'src/lib/server/auth.ts';
const PASSWORD_HASH_SPECIFIER = '(^|[^\\w-])password-hash([.?]|$)';
const AUTH_SPECIFIER = '(^|[^\\w-])auth([.?]|$)';
const PASSWORD_HASH_MESSAGE =
	'Use checkPassword or storedPasswordHash from #lib/server/auth.ts, so that every check counts as an attempt.';
const AUTH_MESSAGE =
	'Use the named functions of #lib/server/auth.ts: getAuth would bypass the login lockout.';

function dynamicImportOf(specifier) {
	return [
		`ImportExpression > Literal.source[value=/${specifier}/i]`,
		`ImportExpression > TemplateLiteral.source > TemplateElement[value.cooked=/${specifier}/i]`
	].join(', ');
}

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
	},
	{
		ignores: [AUTH_MODULE, '**/*.test.ts'],
		rules: {
			'no-restricted-imports': [
				'error',
				{
					patterns: [
						{ regex: PASSWORD_HASH_SPECIFIER, message: PASSWORD_HASH_MESSAGE },
						{ regex: AUTH_SPECIFIER, importNames: ['getAuth'], message: AUTH_MESSAGE }
					]
				}
			],
			'no-restricted-syntax': [
				'error',
				{ selector: dynamicImportOf(PASSWORD_HASH_SPECIFIER), message: PASSWORD_HASH_MESSAGE },
				{ selector: dynamicImportOf(AUTH_SPECIFIER), message: AUTH_MESSAGE }
			]
		}
	}
);
