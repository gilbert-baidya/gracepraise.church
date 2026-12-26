import { test, expect, type Page } from '@playwright/test';
import { mockSongbookSession } from '../fixtures/songbook-session';

async function openSongById(page: Page, id: number) {
  await page.evaluate(async (songId) => {
    const db = await (window as any).ensureSongsDataLoaded();
    const song = db.find((s: any) => s.id === songId);
    if (!song) throw new Error(`Song ${songId} not found`);
    await (window as any).openSong(song);
  }, id);
  await expect(page.locator('#songModal')).toBeVisible();
  await expect(page.locator('#songModal')).toHaveAttribute('aria-hidden', 'false');
}

async function stubClipboard(page: Page) {
  await page.addInitScript(() => {
    (window as any).__copiedTexts = [];
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          (window as any).__copiedTexts.push(text);
        }
      }
    });
  });
}

test.describe('GPBC Smart Song Reader — comprehensive UI/UX, security & regression validation', () => {
  test('header order, song-data counts, Bangla non-chorded/chorded, phonetic, English, chords, transpose, reset, font size', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', err => errors.push(err.message));
    page.on('console', msg => {
      if (msg.type() !== 'error') return;
      const text = msg.text();
      if (/iconName = (?:invalid|pip|airplay)-placard|cloudfunctions\.net/i.test(text)) return;
      errors.push(text);
    });

    await mockSongbookSession(page, true);
    await page.goto('/songbook.html');
    await expect(page.locator('#userInfo')).toBeVisible();

    // Verify unchanged song-data counts (1410 Bengali, 82 English, 288 chorded)
    const counts = await page.evaluate(async () => {
      const db = await (window as any).ensureSongsDataLoaded();
      const bn = db.filter((s: any) => !((window as any).isEnglishSong(s)));
      const en = db.filter((s: any) => (window as any).isEnglishSong(s));
      const chorded = db.filter((s: any) => (window as any).hasChords(s));
      return { total: db.length, bn: bn.length, en: en.length, chorded: chorded.length };
    });
    expect(counts).toEqual({ total: 1492, bn: 1410, en: 82, chorded: 288 });

    // 1. Bangla song WITHOUT chords (ID 1)
    await openSongById(page, 1);
    // Verify top-right header action order: Copy, Focus, More, Close
    const actionIds = await page.locator('.ssr-header-actions > button').evaluateAll(els => els.map(el => el.id));
    expect(actionIds).toEqual(['readerCopyBtn', 'readerFocusBtn', 'readerMoreBtn', 'readerCloseBtn']);
    await expect(page.locator('#readerCopyBtn')).toBeVisible();
    await expect(page.locator('#showBangla')).toHaveText('বাংলা');
    await expect(page.locator('#togglePhonetic')).toHaveText('Phonetic');
    await expect(page.locator('#readerTransposeGroup')).toBeHidden();
    await expect(page.locator('#toggleChords')).toHaveAttribute('data-chords-available', 'false');
    await expect(page.locator('#songPhoneticTitle')).toBeHidden();
    await page.locator('#readerCloseBtn').click();

    // 2. Bangla song WITH chords (ID 2)
    await openSongById(page, 2);
    await expect(page.locator('#toggleChords')).toHaveAttribute('data-chords-available', 'true');
    await expect(page.locator('#toggleChords')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#readerTransposeGroup')).toBeVisible();
    await expect(page.locator('#transposeKey')).toHaveText('Key: F#');
    await expect(page.locator('#transposeReset')).toBeDisabled();

    // 3. Phonetic switching preserves chords & shows compact phonetic title only in phonetic mode
    await page.locator('#togglePhonetic').click();
    await expect(page.locator('#togglePhonetic')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#songPhoneticTitle')).toBeVisible();
    await expect(page.locator('#songContent')).toContainText('Onek ager');
    await expect(page.locator('#songContent .songbook-v18__reader-anchored-chord').first()).toBeVisible();

    // 5. Chords OFF / ON toggle
    await page.locator('#toggleChords').click();
    await expect(page.locator('#toggleChords')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('#songContent .songbook-v18__reader-anchored-chord')).toHaveCount(0);
    await page.locator('#toggleChords').click();
    await expect(page.locator('#toggleChords')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#songContent .songbook-v18__reader-anchored-chord').first()).toBeVisible();

    // 6 & 7. Positive & negative transposition + reset to original key
    await page.locator('#transposeUp').click();
    await expect(page.locator('#transposeKey')).toHaveText('Key: G');
    await expect(page.locator('#transposeKey')).toHaveAttribute('data-transposed', 'true');
    await expect(page.locator('#transposeReset')).toBeEnabled();
    await expect(page.locator('#songContent .songbook-v18__reader-anchored-chord').first()).toHaveText('G');

    await page.locator('#transposeDown').click();
    await page.locator('#transposeDown').click();
    await expect(page.locator('#transposeKey')).toHaveText('Key: F');
    await expect(page.locator('#songContent .songbook-v18__reader-anchored-chord').first()).toHaveText('F');

    await page.locator('#transposeReset').click();
    await expect(page.locator('#transposeKey')).toHaveText('Key: F#');
    await expect(page.locator('#transposeKey')).toHaveAttribute('data-transposed', 'false');
    await expect(page.locator('#transposeReset')).toBeDisabled();

    // 8. Font size adjustment
    await page.locator('#increaseFontSize').click();
    await page.locator('#increaseFontSize').click();
    const largerSize = await page.locator('#songContent').evaluate(el => getComputedStyle(el).fontSize);
    expect(parseFloat(largerSize)).toBeGreaterThanOrEqual(19.5);
    await page.locator('#decreaseFontSize').click();
    const steppedSize = await page.locator('#songContent').evaluate(el => getComputedStyle(el).fontSize);
    expect(parseFloat(steppedSize)).toBeLessThan(parseFloat(largerSize));

    await page.locator('#showBangla').click();
    await page.locator('#readerCloseBtn').click();

    // 4. English song (ID 1411): language selector hidden, chords & transposition work
    await openSongById(page, 1411);
    await expect(page.locator('.songbook-v18__reader-language-group')).toBeHidden();
    await expect(page.locator('#songPhoneticTitle')).toBeHidden();
    await expect(page.locator('#readerTransposeGroup')).toBeVisible();
    await expect(page.locator('#songTitle')).toContainText('10,000');
    await page.locator('#readerCloseBtn').click();

    // 18. Song without known key (synthetic check — never defaults to D)
    await page.evaluate(async () => {
      await (window as any).openSong({
        id: 99998,
        title: 'Unknown Key Song',
        category: 'Worship',
        lyrics: 'Line one without chord header\nLine two with only words'
      });
    });
    await expect(page.locator('#readerTransposeGroup')).toBeHidden();
    await expect(page.locator('#transposeKey')).not.toContainText('D');
    await page.locator('#readerCloseBtn').click();

    expect(errors).toEqual([]);
  });

  test('authorized one-click copy formatting and unauthorized copy enforcement', async ({ page }) => {
    await stubClipboard(page);
    await mockSongbookSession(page, true);
    await page.goto('/songbook.html');
    await expect(page.locator('#userInfo')).toBeVisible();

    // Copy Bangla song with transposed chords (ID 2)
    await openSongById(page, 2);
    await page.locator('#transposeUp').click(); // F# -> G
    await page.locator('#readerCopyBtn').click();
    await expect(page.locator('#readerCopyBtn')).toHaveAttribute('data-copy-state', 'copied');
    await expect(page.locator('#readerToast')).toBeVisible();
    await expect(page.locator('#readerToast')).toHaveText('Copied!');

    const copiedBanglaTransposed = await page.evaluate(() => (window as any).__copiedTexts.at(-1));
    expect(copiedBanglaTransposed).toContain('অনেক আগের কথা এক যে ছিল নোহ');
    expect(copiedBanglaTransposed).toContain('Key: G');
    expect(copiedBanglaTransposed).toContain('১। একদিন প্রভু');
    expect(copiedBanglaTransposed).toContain('৩। এরপর প্রভুর');
    expect(copiedBanglaTransposed).toContain('শুরু হল বৃষ্টি;');

    // Copy Phonetic version with chords OFF
    await page.locator('#togglePhonetic').click();
    await page.locator('#toggleChords').click(); // OFF
    await page.locator('#readerCopyBtn').click();
    const copiedPhoneticNoChords = await page.evaluate(() => (window as any).__copiedTexts.at(-1));
    expect(copiedPhoneticNoChords).toContain('Onek ager');
    expect(copiedPhoneticNoChords).not.toContain('Key: G');

    // Long multi-verse song copies complete song including verses below viewport (ID 1425)
    await page.locator('#readerCloseBtn').click();
    await openSongById(page, 1425);
    await page.locator('#readerCopyBtn').click();
    const copiedLong = await page.evaluate(() => (window as any).__copiedTexts.at(-1));
    expect(copiedLong).toContain('BEFORE THE THRONE OF GOD ABOVE');
    expect(copiedLong.split('\n').length).toBeGreaterThan(25);
    await page.locator('#readerCloseBtn').click();

    // Unauthorized user: Copy button hidden/disabled, calling copyCurrentSong triggers copyright modal & never copies
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(page.locator('#authButton')).toBeVisible();
    await openSongById(page, 2);
    await expect(page.locator('#readerCopyBtn')).toBeHidden();
    await expect(page.locator('#readerCopyBtn')).toBeDisabled();
    await expect(page.locator('body')).toHaveClass(/copy-protected/);

    const countBefore = await page.evaluate(() => (window as any).__copiedTexts.length);
    const result = await page.evaluate(() => (window as any).copyCurrentSong());
    expect(result).toBe(false);
    const countAfter = await page.evaluate(() => (window as any).__copiedTexts.length);
    expect(countAfter).toBe(countBefore);
    await expect(page.locator('#copyrightModal')).toBeVisible();
  });

  test('Focus Mode, More Settings (Auto-fit, Theme, Columns, Wake Lock, Auto-scroll, Preferences & Reset), and Escape order', async ({ page }) => {
    await page.addInitScript(() => {
      let releaseCount = 0;
      let requestCount = 0;
      (window as any).__wakeLockStats = () => ({ requestCount, releaseCount });
      Object.defineProperty(navigator, 'wakeLock', {
        configurable: true,
        value: {
          request: async () => {
            requestCount++;
            return {
              released: false,
              addEventListener() {},
              async release() {
                this.released = true;
                releaseCount++;
              }
            };
          }
        }
      });
    });

    await mockSongbookSession(page, true);
    await page.goto('/songbook.html');
    await openSongById(page, 1425); // Long song for scrolling & 2-col

    // Scroll down, enter Focus Mode, confirm toolbar hidden & scroll preserved
    await page.locator('#songContent').evaluate(el => { el.scrollTop = 180; });
    await page.locator('#readerFocusBtn').click();
    await expect(page.locator('#songModal')).toHaveClass(/is-focus-mode/);
    await expect(page.locator('#readerToolbar')).toBeHidden();
    await expect(page.locator('#readerFocusBtn')).toHaveAttribute('aria-pressed', 'true');
    const scrollInFocus = await page.locator('#songContent').evaluate(el => el.scrollTop);
    expect(scrollInFocus).toBeGreaterThanOrEqual(150);

    // Escape exits Focus Mode first (does NOT close modal)
    await page.keyboard.press('Escape');
    await expect(page.locator('#songModal')).toBeVisible();
    await expect(page.locator('#songModal')).not.toHaveClass(/is-focus-mode/);
    await expect(page.locator('#readerToolbar')).toBeVisible();

    // Open More Settings menu; Escape closes More Settings first
    await page.locator('#readerMoreBtn').click();
    await expect(page.locator('#readerMoreMenu')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#readerMoreMenu')).toBeHidden();
    await expect(page.locator('#songModal')).toBeVisible();

    // Re-open More Settings & test Theme, Columns, Auto-fit, Wake Lock, Auto-scroll
    await page.locator('#readerMoreBtn').click();
    const siteThemeBefore = await page.locator('html').getAttribute('data-theme');
    await page.locator('[data-reader-theme-opt="dark"]').click();
    await expect(page.locator('#songModal')).toHaveAttribute('data-reader-theme', 'dark');
    expect(await page.locator('html').getAttribute('data-theme')).toBe(siteThemeBefore);

    const supportsTwoCol = (page.viewportSize()?.width ?? 1200) >= 768;
    if (supportsTwoCol) {
      await page.locator('[data-reader-cols-opt="2"]').click();
      await expect(page.locator('#songModal')).toHaveAttribute('data-reader-columns', '2');
    }

    await page.locator('#readerAutoFitToggle').click();
    await expect(page.locator('#readerAutoFitToggle')).toHaveAttribute('aria-checked', 'true');
    const fittedSize = await page.locator('#songContent').evaluate(el => parseFloat(getComputedStyle(el).fontSize));
    expect(fittedSize).toBeGreaterThanOrEqual(15);

    await page.locator('#readerWakeLockToggle').click();
    await expect(page.locator('#readerWakeLockToggle')).toHaveAttribute('aria-checked', 'true');
    expect((await page.evaluate(() => (window as any).__wakeLockStats())).requestCount).toBe(1);

    // Auto-scroll start, pause, stop (ensure 1 Col so long song has vertical scroll range on tall desktops)
    if (supportsTwoCol) {
      await page.locator('[data-reader-cols-opt="1"]').click();
    }
    await page.locator('#songContent').evaluate(el => { el.scrollTop = 0; });
    await page.locator('#readerAutoScrollSpeed').selectOption('3');
    await page.locator('#readerAutoScrollToggle').click();
    await expect(page.locator('#readerAutoScrollBar')).toBeVisible();
    await page.waitForTimeout(450);
    const scrolledAfterAuto = await page.locator('#songContent').evaluate(el => el.scrollTop);
    expect(scrolledAfterAuto).toBeGreaterThan(0);
    await page.locator('#readerAutoScrollPauseBtn').click();
    await expect(page.locator('#readerAutoScrollPauseBtn')).toContainText('Resume');
    await page.locator('#readerAutoScrollStopBtn').click();
    await expect(page.locator('#readerAutoScrollBar')).toBeHidden();
    // Restore 2 Col to verify persistence across reload
    if (supportsTwoCol) {
      await page.locator('#readerMoreBtn').click();
      await page.locator('[data-reader-cols-opt="2"]').click();
    }

    // Closing releases wake lock cleanly
    await page.locator('#readerCloseBtn').click();
    await expect(page.locator('#songModal')).toBeHidden();
    expect((await page.evaluate(() => (window as any).__wakeLockStats())).releaseCount).toBeGreaterThanOrEqual(1);

    // Verify localStorage stores ONLY safe display prefs (no lyrics or tokens) & persists across reload
    const rawPrefs = await page.evaluate(() => localStorage.getItem('gpbc_smart_song_reader_prefs_v1'));
    expect(rawPrefs).toBeTruthy();
    expect(rawPrefs).not.toContain('BEFORE THE THRONE');
    expect(rawPrefs).not.toContain('member@example.test');

    await page.reload();
    await openSongById(page, 2);
    await expect(page.locator('#songModal')).toHaveAttribute('data-reader-theme', 'dark');
    if (supportsTwoCol) {
      await expect(page.locator('#songModal')).toHaveAttribute('data-reader-columns', '2');
    }

    // Reset reader preferences
    await page.locator('#readerMoreBtn').click();
    await page.locator('#readerResetPrefsBtn').click();
    await expect(page.locator('#songModal')).toHaveAttribute('data-reader-theme', 'site');
    await expect(page.locator('#songModal')).toHaveAttribute('data-reader-columns', '1');
    await expect(page.locator('#readerAutoFitToggle')).toHaveAttribute('aria-checked', 'false');
    await expect(page.locator('#readerWakeLockToggle')).toHaveAttribute('aria-checked', 'false');

    // Repeated open/close cycles restore overflow & leave zero stuck states
    for (let i = 0; i < 4; i++) {
      await page.locator('#readerCloseBtn').click();
      await expect(page.locator('#songModal')).toBeHidden();
      expect(await page.evaluate(() => document.body.style.overflow)).toBe('');
      await openSongById(page, i % 2 === 0 ? 1 : 2);
    }
    await page.keyboard.press('Escape');
    await expect(page.locator('#songModal')).toBeHidden();
  });

  test('responsive matrix (320px to 2560px), long titles, zero overflow, mobile space savings >= 60%', async ({ page }) => {
    await mockSongbookSession(page, true);
    const viewports = [
      { name: 'mobile-320', width: 320, height: 568 },
      { name: 'mobile-375', width: 375, height: 667 },
      { name: 'mobile-390', width: 390, height: 844 },
      { name: 'mobile-430', width: 430, height: 932 },
      { name: 'mobile-landscape', width: 844, height: 390 },
      { name: 'ipad-768', width: 768, height: 1024 },
      { name: 'ipad-820', width: 820, height: 1180 },
      { name: 'ipad-1194', width: 1194, height: 834 },
      { name: 'desktop-1280', width: 1280, height: 800 },
      { name: 'desktop-1440', width: 1440, height: 900 },
      { name: 'desktop-2560', width: 2560, height: 1440 }
    ];

    await page.goto('/songbook.html');

    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await openSongById(page, 2); // Bangla song with chords

      const check = await page.evaluate(() => {
        const dialog = document.querySelector('#songModal .songbook-v18__reader-dialog') as HTMLElement;
        const header = document.querySelector('#songModal .songbook-v18__reader-header') as HTMLElement;
        const toolbar = document.querySelector('#songModal .songbook-v18__reader-toolbar') as HTMLElement;
        const content = document.querySelector('#songContent') as HTMLElement;
        const buttons = Array.from(document.querySelectorAll('#songModal .ssr-header-actions button:not([hidden]), #songModal .ssr-toolbar button:not([hidden])')) as HTMLElement[];
        const dialogRect = dialog.getBoundingClientRect();
        const clipped = buttons.filter(btn => {
          const r = btn.getBoundingClientRect();
          return r.width > 0 && (r.right > dialogRect.right + 2 || r.left < dialogRect.left - 2);
        }).map(b => b.id);
        return {
          docOverflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
          dialogOverflowX: dialog.scrollWidth > dialog.clientWidth + 1,
          headerHeight: Math.round(header.getBoundingClientRect().height),
          toolbarHeight: Math.round(toolbar.getBoundingClientRect().height),
          contentHeight: Math.round(content.getBoundingClientRect().height),
          clipped
        };
      });

      expect(check.docOverflowX, `${vp.name} doc overflow`).toBe(false);
      expect(check.dialogOverflowX, `${vp.name} dialog overflow`).toBe(false);
      expect(check.clipped, `${vp.name} clipped controls`).toEqual([]);
      expect(check.contentHeight, `${vp.name} lyrics area visible`).toBeGreaterThan(150);

      // Verify >= 60% reduction from 470px baseline on 390px mobile
      if (vp.name === 'mobile-390') {
        const combined = check.headerHeight + check.toolbarHeight;
        const reductionPct = ((470 - combined) / 470) * 100;
        expect(reductionPct).toBeGreaterThanOrEqual(60);
      }

      await page.locator('#readerCloseBtn').click();

      // Long title check (ID 136)
      if (vp.width <= 390 || vp.width === 1440) {
        await openSongById(page, 136);
        const titleCheck = await page.evaluate(() => {
          const dialog = document.querySelector('#songModal .songbook-v18__reader-dialog') as HTMLElement;
          return {
            titleText: document.getElementById('songTitle')?.textContent || '',
            overflowX: dialog.scrollWidth > dialog.clientWidth + 1
          };
        });
        expect(titleCheck.titleText).toContain('আহা ধন্য সেই জন');
        expect(titleCheck.overflowX).toBe(false);
        await page.locator('#readerCloseBtn').click();
      }
    }
  });

  test('regression smoke tests on unrelated GPBC pages', async ({ page }) => {
    const pages = ['/index.html', '/daily-devotion.html', '/prayer-request.html', '/give.html'];
    for (const url of pages) {
      const pageErrors: string[] = [];
      page.removeAllListeners('pageerror');
      page.on('pageerror', err => {
        if (/cloudfunctions\.net|access control checks/i.test(err.message)) return;
        pageErrors.push(err.message);
      });
      await page.goto(url, { waitUntil: 'domcontentloaded' });
      await expect(page.locator('header')).toBeVisible();
      await expect(page.locator('main')).toBeVisible();
      const overflowX = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      expect(overflowX, `${url} horizontal overflow`).toBe(false);
      expect(pageErrors, `${url} page errors`).toEqual([]);
    }
  });
});
