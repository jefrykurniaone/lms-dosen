import { expect, type Download } from '@playwright/test';

export function expectDownloadName(download: Download, name: string) {
	const browser = download.page().context().browser()?.browserType().name();
	const received = download.suggestedFilename();
	if (browser !== 'webkit') return expect(received).toBe(name);
	expect([name, name.replaceAll(' ', '_')]).toContain(received);
}
