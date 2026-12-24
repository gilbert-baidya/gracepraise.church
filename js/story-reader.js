(() => {
    const root = document.documentElement;
    const bangla = root.lang === 'bn';
    const themeButton = document.querySelector('[data-theme-switch]');
    const progress = document.querySelector('.story-progress');
    const status = document.querySelector('[role="status"]');

    function applyTheme(dark) {
        root.dataset.theme = dark ? 'dark' : 'light';
        themeButton.setAttribute('aria-pressed', String(dark));
    }

    let preference;
    try {
        preference = localStorage.getItem('theme');
    } catch {
        // Use the system preference when storage is disabled.
    }
    applyTheme(preference ? preference === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches);
    themeButton.hidden = false;
    themeButton.addEventListener('click', () => {
        applyTheme(root.dataset.theme !== 'dark');
        try {
            localStorage.setItem('theme', root.dataset.theme);
        } catch {
            // The switch still works for this page.
        }
    });

    function updateProgress() {
        const distance = root.scrollHeight - root.clientHeight;
        const fraction = distance > 0 ? window.scrollY / distance : 1;
        progress.style.transform = 'scaleX(' + Math.max(0, Math.min(1, fraction)) + ')';
    }
    window.addEventListener('scroll', updateProgress, { passive: true });
    window.addEventListener('resize', updateProgress);
    document.fonts.ready.then(updateProgress);
    updateProgress();

    document.querySelector('.story-controls').hidden = false;
    document.querySelector('[data-print]').addEventListener('click', () => window.print());
    document.querySelector('[data-share]').addEventListener('click', async () => {
        const url = document.querySelector('link[rel="canonical"]').href;
        if (navigator.share) {
            try {
                await navigator.share({ title: document.title, url });
                return;
            } catch (error) {
                if (error.name === 'AbortError') return;
            }
        }
        try {
            await navigator.clipboard.writeText(url);
            status.textContent = bangla ? 'লিংক কপি হয়েছে।' : 'Link copied.';
        } catch {
            window.prompt(bangla ? 'লিংক কপি করুন' : 'Copy this link', url);
        }
    });
})();
