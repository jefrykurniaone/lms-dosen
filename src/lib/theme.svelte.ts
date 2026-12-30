type Theme = 'light' | 'dark';

const STORAGE_KEY = 'theme';
const DARK_CLASS = 'dark';

class ThemeState {
	current = $state<Theme>(
		document.documentElement.classList.contains(DARK_CLASS) ? 'dark' : 'light'
	);

	toggle() {
		this.current = this.current === 'dark' ? 'light' : 'dark';
		document.documentElement.classList.toggle(DARK_CLASS, this.current === 'dark');
		localStorage.setItem(STORAGE_KEY, this.current);
	}
}

export const theme = new ThemeState();
