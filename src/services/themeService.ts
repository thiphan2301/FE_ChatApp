import type { ThemeMode } from '../types';

const resolveTheme = (mode: ThemeMode): 'light' | 'dark' => {
    if (mode === 'dark' || mode === 'light') return mode;
    if (typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches) {
        return 'dark';
    }
    return 'light';
};

export const applyTheme = (mode: ThemeMode): 'light' | 'dark' => {
    const resolved = resolveTheme(mode);
    if (typeof document !== 'undefined') {
        const root = document.documentElement;
        root.dataset.theme = resolved;
        root.style.colorScheme = resolved;
    }
    return resolved;
};

export const initThemeSync = (readMode: () => ThemeMode): (() => void) => {
    applyTheme(readMode());
    if (typeof window === 'undefined') return () => {};

    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const handleMediaChange = () => {
        if (readMode() === 'system') applyTheme('system');
    };
    const handleStorageChange = () => {
        applyTheme(readMode());
    };

    mediaQuery.addEventListener('change', handleMediaChange);
    window.addEventListener('storage', handleStorageChange);
    return () => {
        mediaQuery.removeEventListener('change', handleMediaChange);
        window.removeEventListener('storage', handleStorageChange);
    };
};
