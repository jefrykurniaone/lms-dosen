import { AxeBuilder } from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

const WCAG_22_AA_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function useMode(page: Page, isDark: boolean) {
	await page.evaluate((shouldBeDark) => {
		document.documentElement.classList.toggle('dark', shouldBeDark);
		for (const animation of document.getAnimations()) {
			if (animation.effect?.getComputedTiming().endTime !== Infinity) animation.finish();
		}
	}, isDark);
}

async function violations(page: Page): Promise<string[]> {
	const results = await new AxeBuilder({ page }).withTags(WCAG_22_AA_TAGS).analyze();
	return results.violations.flatMap(({ id, nodes }) =>
		nodes.map(({ target, failureSummary }) => `${id} ${target.join(' ')}: ${failureSummary}`)
	);
}

export async function expectAccessible(page: Page) {
	const isInitiallyDark = await page.evaluate(() =>
		document.documentElement.classList.contains('dark')
	);
	for (const isDark of [false, true]) {
		await useMode(page, isDark);
		expect(await violations(page), isDark ? 'dark mode' : 'light mode').toEqual([]);
	}
	await useMode(page, isInitiallyDark);
}
