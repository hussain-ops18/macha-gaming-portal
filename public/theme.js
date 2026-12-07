(function () {
    const storageKey = 'macha-theme';
    const root = document.documentElement;
    const savedTheme = localStorage.getItem(storageKey);

    root.dataset.theme = savedTheme === 'dark' ? 'dark' : 'light';

    document.addEventListener('DOMContentLoaded', () => {
        document.querySelectorAll('[data-theme-toggle]').forEach(button => {
            const label = button.querySelector('[data-theme-label]');
            const icon = button.querySelector('[data-theme-icon]');

            function updateButton() {
                const isDark = root.dataset.theme === 'dark';
                button.setAttribute('aria-pressed', String(isDark));
                button.setAttribute('aria-label', `Switch to ${isDark ? 'light' : 'dark'} theme`);
                if (label) label.textContent = `Switch to ${isDark ? 'light' : 'dark'}`;
                if (icon) icon.textContent = isDark ? '☾' : '☼';
            }

            button.addEventListener('click', () => {
                const nextTheme = root.dataset.theme === 'dark' ? 'light' : 'dark';
                root.dataset.theme = nextTheme;
                localStorage.setItem(storageKey, nextTheme);
                updateButton();
            });

            updateButton();
        });
    });
})();
