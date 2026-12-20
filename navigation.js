/**
 * ============================================
 * GLOBAL NAVIGATION SYSTEM - LOCKED
 * ============================================
 * 
 * NAVIGATION LOCK — DO NOT MODIFY WITHOUT REVIEW
 * 
 * This file controls ALL navigation behavior across the entire site.
 * Any changes here affect EVERY page.
 * 
 * Desktop: Hover-based dropdowns
 * Mobile: Accordion-style expandable menus
 * 
 * @version 2.1.0 - Mobile menu context-aware navigation
 * @locked true
 */

(() => {
    'use strict';

    // ============================================
    // NAVIGATION LOCK — DO NOT MODIFY WITHOUT REVIEW
    // ============================================

    // Canonical breakpoint constant (unified across all files)
    const NAV_BREAKPOINT = 1024;
    const drawerStyle = document.createElement('link');
    drawerStyle.rel = 'stylesheet';
    drawerStyle.href = new URL('assets/css/mobile-drawer.css', document.currentScript.src).href;
    drawerStyle.addEventListener('load', () => {
        document.documentElement.dataset.drawerStyles = 'ready';
    });
    document.head.appendChild(drawerStyle);

    // Telemetry markers (console only, no external calls)
    const NAV_TELEMETRY = {
        navReadyTime: null,
        firstNavClick: null,
        dropdownToggles: 0,
        fastTapBlocks: 0,
        log(event, data) {
            if (location.hostname === 'localhost' || location.hostname === '127.0.0.1') {
                console.log(`[NAV] ${event}`, data || '');
            }
        }
    };

    // Enable JS-dependent features (disables no-JS fallbacks)
    document.documentElement.classList.add('js-enabled');

    // Navigation elements (will be refreshed after partials load)
    let header = document.querySelector('header');
    let mobileMenuBtn = document.querySelector('.mobile-menu-btn');
    let navLinks = document.querySelector('.nav-links');
    let mobileOverlay = document.querySelector('.mobile-overlay');
    let navDropdowns = [];
    let navNestedDropdowns = [];
    let countdownBanner = document.getElementById('specialEventBanner') || document.querySelector('.inline-countdown-banner');
    let navInitialized = false;
    let bannerObserver;
    let resizeListenerAdded = false;
    let orientationListenerAdded = false;
    let headerHeightListenerAdded = false;
    let scrollListenerAdded = false;
    let keydownListenerAdded = false;

    // Animation lock variables for deterministic tap handling
    let isAnimating = false;
    let animationLockTimer = null;
    let lastDropdownToggleTime = 0;
    const DEBOUNCE_MS = 300;
    let isNavigatingToAnchor = false;
    let outsideClickListenerAdded = false;
    let retryTimeout = null;
    let initAttempts = 0;
    const MAX_INIT_ATTEMPTS = 3;
    const root = document.documentElement;


    // Phase 4: Deterministic State Machine
    let currentNavMode = 'UNKNOWN'; // 'MOBILE' | 'DESKTOP'
    let lastModeChangeTime = 0;

    function getNavMode() {
        return window.innerWidth <= NAV_BREAKPOINT ? 'MOBILE' : 'DESKTOP';
    }

    function applyNavModeIfChanged() {
        const newMode = getNavMode();
        if (newMode === currentNavMode) return;

        // console.log(`[NAV] Mode transition: ${currentNavMode} -> ${newMode}`);
        const previousMode = currentNavMode;
        currentNavMode = newMode;
        lastModeChangeTime = Date.now();

        // RECONCILE UI STATE
        if (newMode === 'DESKTOP') {
            // Switching to Desktop: Clean up mobile mess
            if (navLinks.classList.contains('mobile-open')) {
                toggleMobileMenu(); // Close menu
            }
            closeAllDropdowns(); // Reset dropdowns
            navLinks.style.transition = 'none'; // Prevent layout thrashing animation
            setTimeout(() => { navLinks.style.transition = ''; }, 50);
        } else {
            // Switching to Mobile: Reset state only on actual transition
            if (previousMode !== 'MOBILE') {
                closeAllDropdowns();
            }
            // Ensure proper ARIA state
            if (navLinks) {
                navLinks.setAttribute('aria-hidden', 'true');
                navLinks.setAttribute('inert', '');
            }
        }

        // Expose diagnostics
        if (typeof window !== 'undefined') {
            window.__NAV_DIAG__ = {
                mode: currentNavMode,
                lastChange: lastModeChangeTime,
                width: window.innerWidth
            };
        }
    }

    function refreshNavElements() {
        header = document.querySelector('header');
        mobileMenuBtn = document.querySelector('.mobile-menu-btn');
        navLinks = document.querySelector('.nav-links');
        mobileOverlay = document.querySelector('.mobile-overlay');
        navDropdowns = Array.from(document.querySelectorAll('.nav-dropdown'));
        navNestedDropdowns = Array.from(document.querySelectorAll('.nav-dropdown-nested'));
        countdownBanner = document.getElementById('specialEventBanner') || document.querySelector('.inline-countdown-banner');
    }

    function handleResize() {
        debouncedUpdateScrollPadding();
        debouncedApplyNavMode();
        refreshDesktopDropdowns();
    }

    function handleDropdownLayoutChange() {
        requestAnimationFrame(refreshDesktopDropdowns);
    }

    function handleOrientationChange() {
        // Stabilization lock: prevent taps during rotation transition
        isAnimating = true;

        // FORCE LAYOUT REFLOW
        document.body.style.display = 'none';
        document.body.offsetHeight; // force reflow
        document.body.style.display = '';

        updateScrollPadding();
        applyNavModeIfChanged(); // Immediate check on orientation
        setTimeout(() => {
            applyNavModeIfChanged(); // Safety check after rotation animation
            isAnimating = false; // Release stabilization lock
        }, 400);
    }

    function cleanupGlobalListeners() {
        if (scrollListenerAdded) {
            window.removeEventListener('scroll', handleScroll);
            scrollListenerAdded = false;
        }
        if (resizeListenerAdded) {
            window.removeEventListener('resize', handleResize);
            window.removeEventListener('gpbc:languagechange', handleDropdownLayoutChange);
            document.fonts?.removeEventListener('loadingdone', handleDropdownLayoutChange);
            resizeListenerAdded = false;
        }
        if (orientationListenerAdded) {
            window.removeEventListener('orientationchange', handleOrientationChange);
            orientationListenerAdded = false;
        }
        if (outsideClickListenerAdded) {
            document.removeEventListener('click', handleDocumentClick);
            outsideClickListenerAdded = false;
        }
        if (keydownListenerAdded) {
            document.removeEventListener('keydown', handleGlobalKeydown);
            keydownListenerAdded = false;
        }
        if (mobileMenuBtn) {
            mobileMenuBtn.removeEventListener('click', toggleMobileMenu);
        }
        if (mobileOverlay) {
            mobileOverlay.removeEventListener('click', toggleMobileMenu);
        }
        navInitialized = false;
        if (typeof window !== 'undefined') {
            window.PLATFORM_NAV_READY = false;
        }
    }

    function attachHeaderHeightListener() {
        if (headerHeightListenerAdded) return;
        document.addEventListener('gpbc:headerHeightChanged', updateScrollPadding);
        headerHeightListenerAdded = true;
    }

    function scheduleInitRetry() {
        if (retryTimeout) {
            return;
        }
        if (initAttempts >= MAX_INIT_ATTEMPTS) {
            console.warn('Navigation init retry limit reached');
            return;
        }
        initAttempts += 1;
        retryTimeout = setTimeout(() => {
            retryTimeout = null;
            initializeNavigationSystem();
        }, 80);
    }

    // ============================================
    // SCROLL PADDING — HEADER + BANNER OFFSET
    // ============================================

    function getVisibleHeight(element) {
        if (!element) return 0;
        const style = window.getComputedStyle(element);
        if (style.display === 'none' || style.visibility === 'hidden') {
            return 0;
        }
        return element.offsetHeight || 0;
    }

    let headerStabilityTimer;
    function GPBC_updateHeaderTotalHeight() {
        const headerEl = document.querySelector('header');
        if (!headerEl) return;

        clearTimeout(headerStabilityTimer);
        headerStabilityTimer = setTimeout(() => {
            const height = headerEl.getBoundingClientRect().height;
            const currentHeight = parseFloat(
                getComputedStyle(document.documentElement)
                    .getPropertyValue('--gpbc-header-total-height') || '0'
            );

            // Only update if height actually changed by more than 2px
            if (Math.abs(height - currentHeight) > 2) {
                document.documentElement.style.setProperty('--gpbc-header-total-height', `${height}px`);
            }
        }, 50); // Wait for logo/font/banner to settle
    }

    if (typeof window !== 'undefined') {
        window.GPBC_updateHeaderTotalHeight = GPBC_updateHeaderTotalHeight;
    }

    // Debounce utility for resize listener
    function debounce(func, wait) {
        let timeout;
        return function executedFunction(...args) {
            const later = () => {
                clearTimeout(timeout);
                func(...args);
            };
            clearTimeout(timeout);
            timeout = setTimeout(later, wait);
        };
    }

    function updateScrollPadding() {
        GPBC_updateHeaderTotalHeight();
        const headerHeight = header ? header.offsetHeight : 0;
        const bannerHeight = getVisibleHeight(countdownBanner);
        const bannerInHeader = header && countdownBanner ? header.contains(countdownBanner) : false;

        // Fix: If banner is inside header, header.offsetHeight already includes it.
        // Only add bannerHeight if it's OUTSIDE the header.
        const totalOffset = bannerInHeader ? headerHeight : (headerHeight + bannerHeight);

        // Set scroll padding for anchor links
        root.style.scrollPaddingTop = `${totalOffset}px`;
        root.style.setProperty('--scroll-padding-top', `${totalOffset}px`);

        // 🆕 CRITICAL FIX: Set body padding only for fixed headers (sticky headers stay in flow)
        root.style.setProperty('--header-total-height', `${totalOffset}px`);
        if (header) {
            const headerPosition = getComputedStyle(header).position;
            const isFixedHeader = headerPosition === 'fixed';
            if (isFixedHeader) {
                document.body.style.paddingTop = `${totalOffset}px`;
            } else if (headerPosition === 'sticky' || headerPosition === 'absolute') {
                // Clear the fixed-header offset only after CSS has confirmed a
                // non-fixed layout. During stylesheet startup, preserve the
                // CSS reservation instead of writing a transient 0px offset.
                document.body.style.paddingTop = '0px';
            }
        }

        // Dynamically adjust header top position if banner is visible
        if (header) {
            header.style.top = bannerInHeader ? '0px' : `${bannerHeight}px`;
        }
        refreshDesktopDropdowns();
    }

    const debouncedUpdateScrollPadding = debounce(updateScrollPadding, 150);
    const debouncedApplyNavMode = debounce(applyNavModeIfChanged, 150);

    document.addEventListener('gpbc:headerHeightChanged', () => {
        GPBC_updateHeaderTotalHeight();
        updateScrollPadding();
    });

    document.addEventListener('gpbc:logoLoaded', () => {
        GPBC_updateHeaderTotalHeight();
        updateScrollPadding();
    });

    document.addEventListener('gpbc:navReady', () => {
        GPBC_updateHeaderTotalHeight();
        updateScrollPadding();
    });

    // Expose the updater so other scripts can request a recalculation after DOM changes (e.g., logo height updates)
    if (typeof window !== 'undefined') {
        window.GPBC_updateHeaderPadding = updateScrollPadding;
    }

    // ============================================
    // STICKY HEADER BEHAVIOR (DESKTOP)
    // ============================================

    let lastScroll = 0;
    let scrollTimer;
    let scrollPosition = 0;
    let bodyScrollStyles;

    function placeDrawerLanguage(open) {
        const choices = header?.querySelector('.site-language-choices');
        const row = header?.querySelector('.site-language-row');
        if (!choices || !row) return;
        let holder = navLinks.querySelector('[data-drawer-language]');
        if (open && !holder) {
            holder = document.createElement('li');
            holder.setAttribute('data-drawer-language', '');
            navLinks.prepend(holder);
        }
        const source = open ? row : holder;
        if (source) (open ? holder : row).append(...source.childNodes);
        if (!open) holder?.remove();
    }

    function setAnimationLock(durationMs) {
        if (!navLinks) return;

        isAnimating = true;

        const onTransitionEnd = (event) => {
            if (event.target !== navLinks) return;
            isAnimating = false;
            navLinks.removeEventListener('transitionend', onTransitionEnd);
            if (animationLockTimer) {
                clearTimeout(animationLockTimer);
                animationLockTimer = null;
            }
        };

        navLinks.addEventListener('transitionend', onTransitionEnd);

        if (animationLockTimer) {
            clearTimeout(animationLockTimer);
            animationLockTimer = null;
        }

        animationLockTimer = setTimeout(() => {
            if (isAnimating) {
                isAnimating = false;
                NAV_TELEMETRY.log('ANIMATION_LOCK_FALLBACK', `${durationMs}ms timeout`);
            }
            navLinks.removeEventListener('transitionend', onTransitionEnd);
            animationLockTimer = null;
        }, durationMs);
    }

    function toggleMobileMenu() {
        if (!navLinks || !mobileMenuBtn || !mobileOverlay) return;

        const isOpening = !navLinks.classList.contains('mobile-open');
        const lockDuration = window.innerWidth <= NAV_BREAKPOINT ? 220 : 320;

        if (isOpening) {
            // Save current scroll position before locking
            scrollPosition = window.pageYOffset || document.documentElement.scrollTop;
            bodyScrollStyles = Object.fromEntries(['position', 'top', 'left', 'right', 'width'].map(key => [key, document.body.style[key]]));
            Object.assign(document.body.style, { position: 'fixed', top: `-${scrollPosition}px`, left: '0', right: '0', width: '100%' });

            // Phase 4: Update ARIA expanded BEFORE visual transition
            mobileMenuBtn.setAttribute('aria-expanded', 'true');
            // Phase 5: Ensure menu is visible to accessibility tree
            navLinks.removeAttribute('aria-hidden');
            navLinks.removeAttribute('inert');
        } else {
            // Phase 4: Update ARIA expanded BEFORE visual transition
            mobileMenuBtn.setAttribute('aria-expanded', 'false');
            // Phase 5: Hide menu from accessibility tree when closed
            navLinks.setAttribute('aria-hidden', 'true');
            navLinks.setAttribute('inert', '');

            closeAllDropdowns();
        }

        // THEN toggle visual state
        navLinks.classList.toggle('mobile-open');
        mobileOverlay.classList.toggle('active');
        document.body.classList.toggle('menu-open');
        placeDrawerLanguage(isOpening);
        navLinks.querySelectorAll('.nav-dropdown, .nav-dropdown-nested').forEach(updateDropdownArrow);
        if (!isOpening) {
            Object.assign(document.body.style, bodyScrollStyles);
            if (!isNavigatingToAnchor) window.scrollTo({ top: scrollPosition, left: 0, behavior: 'instant' });
            isNavigatingToAnchor = false;
        }

        // Keep lock deterministic around menu transitions to avoid stale toggle states.
        setAnimationLock(lockDuration);

        if (isOpening) {
            // Phase 5: Focus first link for keyboard users
            setTimeout(() => {
                const firstLink = navLinks.querySelector('a');
                if (firstLink && navLinks.classList.contains('mobile-open')) firstLink.focus({ preventScroll: true });
            }, 100);
            // Phase 6: Focus trap within mobile menu
            navLinks.addEventListener('keydown', trapFocusInMenu);
        } else {
            // Return focus to burger button on close
            navLinks.removeEventListener('keydown', trapFocusInMenu);
            mobileMenuBtn.focus({ preventScroll: true });
        }
    }

    function trapFocusInMenu(e) {
        if (e.key !== 'Tab') return;
        const focusableEls = navLinks.querySelectorAll('a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])');
        if (!focusableEls.length) return;
        const firstEl = focusableEls[0];
        const lastEl = focusableEls[focusableEls.length - 1];
        if (e.shiftKey && document.activeElement === firstEl) {
            e.preventDefault();
            lastEl.focus();
        } else if (!e.shiftKey && document.activeElement === lastEl) {
            e.preventDefault();
            firstEl.focus();
        }
    }

    // Phase 2: Performance-optimized scroll handler (No layout reads)
    let isTicking = false;
    function handleScroll() {
        if (!isTicking) {
            window.requestAnimationFrame(() => {
                const currentScroll = window.pageYOffset;
                if (!header) {
                    isTicking = false;
                    return;
                }

                // Only write to DOM if state changed
                const isScrolled = currentScroll > 50;
                if (isScrolled !== header.classList.contains('scrolled')) {
                    header.classList.toggle('scrolled', isScrolled);
                    // Note: Body padding doesn't need to update on scroll
                    // Header is fixed, and padding is already correct
                }

                const countdownInHeader = countdownBanner && header && header.contains(countdownBanner);
                if (countdownInHeader) {
                    const isBannerScrolling = !countdownBanner.classList.contains('is-scrolling');
                    if (isBannerScrolling) {
                        countdownBanner.classList.add('is-scrolling');
                    }
                    clearTimeout(scrollTimer);
                    scrollTimer = setTimeout(() => {
                        countdownBanner.classList.remove('is-scrolling');
                    }, 250);
                }

                lastScroll = currentScroll;
                isTicking = false;
            });
            isTicking = true;
        }
    }

    // ============================================
    // DROPDOWN MANAGEMENT (MOBILE & DESKTOP)
    // ============================================

    function updateDropdownArrow(dropdown) {
        const arrow = dropdown.querySelector(':scope > a .dropdown-arrow');
        if (!arrow) return;
        if (!arrow.hasAttribute('data-desktop-arrow')) arrow.dataset.desktopArrow = arrow.textContent;
        arrow.textContent = getNavMode() === 'MOBILE'
            ? dropdown.classList.contains('mobile-dropdown-open') ? '▴' : '▾'
            : arrow.dataset.desktopArrow;
    }

    function closeAllDropdowns(dismiss = true) {
        header?.classList.remove('desktop-dropdown-open');
        navLinks.querySelectorAll('.nav-dropdown, .nav-dropdown-nested').forEach(dropdown => {
            clearDesktopGrace(dropdown);
            dropdown.removeAttribute('data-nav-pinned');
            dropdown.classList.remove('mobile-dropdown-open');
            dropdown.removeAttribute('data-nav-scrollable');
            dropdown.querySelector(':scope > :is(.dropdown-menu, .dropdown-menu-nested)')
                ?.style.removeProperty('--nav-menu-max-height');
            if (dismiss) dropdown.setAttribute('data-nav-dismissed', '');
            const toggle = dropdown.querySelector('a');
            if (toggle) {
                toggle.setAttribute('aria-expanded', 'false');
            }
        });
        navLinks.querySelectorAll('.nav-dropdown, .nav-dropdown-nested').forEach(updateDropdownArrow);
    }

    function inferHrefPrefix() {
        const navAnchors = document.querySelectorAll('.nav-links a[href]');
        for (const anchor of navAnchors) {
            const rawHref = (anchor.getAttribute('href') || '').trim();
            if (!rawHref ||
                rawHref.startsWith('#') ||
                rawHref.startsWith('javascript:') ||
                rawHref.startsWith('mailto:') ||
                rawHref.startsWith('tel:')) {
                continue;
            }

            if (rawHref.startsWith('/')) return '/';
            if (/^https?:\/\//i.test(rawHref) || rawHref.startsWith('//')) return '';

            const noQuery = rawHref.split('?')[0].split('#')[0];
            const lastSlash = noQuery.lastIndexOf('/');
            return lastSlash >= 0 ? noQuery.slice(0, lastSlash + 1) : '';
        }
        return '';
    }

    function ensureDevotionDropdownLinks() {
        const prefix = inferHrefPrefix();
        const devotionDropdowns = navDropdowns.filter(dropdown => {
            const toggle = dropdown.querySelector('a');
            return toggle && /devotion/i.test((toggle.textContent || '').trim());
        });

        devotionDropdowns.forEach(dropdown => {
            let menu = dropdown.querySelector('.dropdown-menu');
            if (!menu) {
                menu = document.createElement('ul');
                menu.className = 'dropdown-menu';
                dropdown.appendChild(menu);
            }

            const hasToday = !!menu.querySelector('a[href*="daily-devotion.html"]');
            const hasLent = !!menu.querySelector('a[href*="fasting-40days.html"], a[href*="lent-fasting.html"]');

            if (!hasToday) {
                const item = document.createElement('li');
                const link = document.createElement('a');
                link.href = `${prefix}daily-devotion.html`;
                link.textContent = "Today's Devotion";
                item.appendChild(link);
                menu.appendChild(item);
            }

            if (!hasLent) {
                const item = document.createElement('li');
                const link = document.createElement('a');
                link.href = `${prefix}fasting-40days.html`;
                link.textContent = 'Lent - 40 Days';
                item.appendChild(link);
                menu.appendChild(item);
            }
        });
    }

    function addSongbookShortcut() {
        const about = navLinks.querySelector('.nav-dropdown > a[href*="about.html"]')?.parentElement;
        const menu = about?.querySelector(':scope > .dropdown-menu');
        const songbook = menu?.querySelector('.dropdown-menu-nested a[href*="songbook.html"]');
        if (!songbook || menu.querySelector(':scope > li:not(.nav-dropdown-nested) > a[href*="songbook.html"]')) return;

        // Preserve page-relative URLs, language and feature controls from Tools.
        const item = document.createElement('li');
        item.append(songbook.cloneNode(true));
        menu.firstElementChild.after(item);
    }

    function revealMobileOptions(dropdown) {
        // Scroll only the drawer, keeping the heading and first choices together.
        const bounds = navLinks.getBoundingClientRect();
        const section = dropdown.getBoundingClientRect();
        const overflow = section.bottom - bounds.bottom;
        if (overflow > 0) navLinks.scrollTop += Math.min(overflow, section.top - bounds.top);
        else if (section.top < bounds.top) navLinks.scrollTop += section.top - bounds.top;
    }

    function initDelegatedNavigation() {
        if (navLinks.dataset.delegatedInit === 'true') return;
        navLinks.dataset.delegatedInit = 'true';

        // SINGLE DELEGATED HANDLER FOR ALL NAV INTERACTIONS
        navLinks.addEventListener('click', (e) => {
            const target = e.target;
            const link = target.closest('a');

            // 1. If not a link/toggle, ignore
            if (!link || link.matches('[data-site-language]')) return;

            // DEBUG
            // updateDebugLog(`Click: ${link.textContent.trim().substring(0, 15)}... Class: ${link.className}`);

            // 2. Check Mode - dynamic runtime check
            const mode = getNavMode();

            // 3. Identification
            const parentDropdown = link.closest('.nav-dropdown');
            const isToggle = parentDropdown && link.parentNode === parentDropdown;
            const nestedDropdown = link.closest('.nav-dropdown-nested');
            const isNestedToggle = nestedDropdown && link.parentNode === nestedDropdown;

            // Labels retain their destinations. The arrow holds the menu via focus.
            if (mode === 'DESKTOP' && (isToggle || isNestedToggle) && target.closest('.dropdown-arrow')) {
                e.preventDefault();
                const dropdown = isToggle ? parentDropdown : nestedDropdown;
                if (dropdown.hasAttribute('data-nav-pinned')) {
                    if (isNestedToggle) {
                        closeNestedDropdown(dropdown);
                        // A pointer dismissal should release About for sibling hover.
                        link.blur();
                    } else {
                        closeAllDropdowns();
                    }
                } else {
                    link.focus({ preventScroll: true });
                    dropdown.setAttribute('data-nav-pinned', '');
                    openDesktopDropdown(dropdown);
                }
                return;
            }

            // ============================================
            // MOBILE / TABLET INTERACTION MODEL
            // ============================================
            if (mode === 'MOBILE') {
                // Handle Top-Level Dropdown Toggles
                if (isToggle) {
                    const hitArrow = target.classList.contains('dropdown-arrow') || target.closest('.dropdown-arrow');
                    const href = link.getAttribute('href');
                    const hasNavigableHref = !!href && href !== '#' && !href.startsWith('javascript:');
                    const isAlreadyOpen = parentDropdown.classList.contains('mobile-dropdown-open');

                    // Mobile/iPad UX contract:
                    // - First tap on label opens dropdown (same as arrow tap).
                    // - Second tap on an already-open label with real href navigates.
                    if (!hitArrow && hasNavigableHref && isAlreadyOpen) {
                        NAV_TELEMETRY.log('NAV_CLICK', href);
                        return;
                    }

                    // TOGGLE INTENT
                    e.preventDefault();
                    e.stopPropagation();

                    // GATE 1: Menu must be open
                    if (!navLinks.classList.contains('mobile-open')) return;

                    // GATE 2: Animation Lock
                    if (isAnimating) {
                        NAV_TELEMETRY.fastTapBlocks++;
                        return;
                    }

                    // GATE 3: Debounce
                    const now = Date.now();
                    if ((now - lastDropdownToggleTime) < 200) {
                        return;
                    }

                    // TOGGLE LOGIC
                    lastDropdownToggleTime = now;
                    NAV_TELEMETRY.dropdownToggles++;

                    // Accordion: Close others
                    navDropdowns.forEach(d => {
                        if (d !== parentDropdown) {
                            d.classList.remove('mobile-dropdown-open');
                            d.querySelector('a')?.setAttribute('aria-expanded', 'false');
                            updateDropdownArrow(d);
                        }
                    });

                    // Toggle Current
                    parentDropdown.classList.toggle('mobile-dropdown-open');
                    const newState = parentDropdown.classList.contains('mobile-dropdown-open');

                    // Let CSS handle display via mobile-dropdown-open class
                    link.setAttribute('aria-expanded', newState);
                    updateDropdownArrow(parentDropdown);
                    if (newState) revealMobileOptions(parentDropdown);
                    return;
                }

                // Handle Nested Dropdowns
                if (isNestedToggle) {
                    e.preventDefault();
                    e.stopPropagation();
                    nestedDropdown.classList.toggle('mobile-dropdown-open');
                    const expanded = nestedDropdown.classList.contains('mobile-dropdown-open');
                    link.setAttribute('aria-expanded', expanded);
                    updateDropdownArrow(nestedDropdown);
                    if (expanded) revealMobileOptions(nestedDropdown);
                    return;
                }
            }

            // ============================================
            // SHARED / DESKTOP / LINK CLICK
            // ============================================
            // If we are here, it's a standard link click or desktop hover interaction (handled by CSS)
            // Mobile rule: close menu on any real navigation click
            if (mode === 'MOBILE') {
                const href = (link.getAttribute('href') || '').trim();
                const isNavigationLink = !!href && href !== '#' && !href.startsWith('javascript:');

                if (isNavigationLink && navLinks.classList.contains('mobile-open')) {
                    if (href.startsWith('#') || href.includes('#')) {
                        isNavigatingToAnchor = true;
                    }
                    toggleMobileMenu();
                }
            }
        });
    }

    // ============================================
    // ACCESSIBILITY: KEYBOARD NAVIGATION
    // ============================================

    const desktopCloseTimers = new WeakMap();

    function clearDesktopGrace(dropdown) {
        clearTimeout(desktopCloseTimers.get(dropdown));
        desktopCloseTimers.delete(dropdown);
        dropdown.removeAttribute('data-nav-grace');
    }

    function bindDesktopDropdown(dropdown, toggle) {
        const open = () => openDesktopDropdown(dropdown);
        const collapse = () => {
            clearDesktopGrace(dropdown);
            if (getNavMode() !== 'DESKTOP' || dropdown.matches(':hover, :focus-within')) return;
            toggle.setAttribute('aria-expanded', 'false');
            if (!navLinks.querySelector('.nav-dropdown > a[aria-expanded="true"]')) {
                header.classList.remove('desktop-dropdown-open');
            }
        };
        dropdown.addEventListener('mouseenter', () => {
            if (getNavMode() !== 'DESKTOP') return;
            // Hover must not hide a focused submenu or override a pinned heading.
            const focused = document.activeElement?.closest('.nav-dropdown');
            if (focused && navLinks.contains(focused) && focused !== dropdown.closest('.nav-dropdown') &&
                (focused.querySelector('[data-nav-pinned]') || focused.hasAttribute('data-nav-pinned') ||
                    focused.querySelector('.dropdown-menu')?.contains(document.activeElement))) {
                dropdown.setAttribute('data-nav-dismissed', '');
                return;
            }
            open();
        });
        dropdown.addEventListener('mouseleave', () => {
            if (getNavMode() !== 'DESKTOP' || dropdown.hasAttribute('data-nav-dismissed')) return;
            dropdown.setAttribute('data-nav-grace', '');
            desktopCloseTimers.set(dropdown, setTimeout(collapse, 400));
        });
        dropdown.addEventListener('focusout', event => {
            if (dropdown.contains(event.relatedTarget)) return;
            dropdown.removeAttribute('data-nav-pinned');
            queueMicrotask(collapse);
        });
        dropdown.addEventListener('focusin', event => {
            if (!dropdown.contains(event.relatedTarget)) open();
        });
        return open;
    }

    function openDesktopDropdown(dropdown) {
        if (getNavMode() !== 'DESKTOP') return;
        const toggle = dropdown.querySelector(':scope > a');
        const menu = dropdown.querySelector(':scope > :is(.dropdown-menu, .dropdown-menu-nested)');
        if (!toggle || !menu) return;
        clearDesktopGrace(dropdown);
        if (dropdown.classList.contains('nav-dropdown')) {
            for (const sibling of navLinks.querySelectorAll('.nav-dropdown')) {
                if (sibling === dropdown) continue;
                clearDesktopGrace(sibling);
                sibling.setAttribute('data-nav-dismissed', '');
                sibling.removeAttribute('data-nav-pinned');
                sibling.querySelector(':scope > a')?.setAttribute('aria-expanded', 'false');
            }
        }
        const scrollTop = menu.scrollTop;
        const inline = dropdown.classList.contains('nav-dropdown-nested') &&
            dropdown.closest('.nav-dropdown[data-nav-scrollable]');
        dropdown.setAttribute('data-nav-preparing', '');
        dropdown.removeAttribute('data-nav-dismissed');
        dropdown.removeAttribute('data-nav-scrollable');
        menu.style.removeProperty('--nav-menu-max-height');
        menu.style.setProperty('--nav-menu-shift', '0px');
        menu.style.setProperty('--nav-menu-lift', '0px');
        const box = menu.getBoundingClientRect();
        const parentMenu = dropdown.parentElement.closest('.dropdown-menu');
        const minimumTop = parentMenu ? parentMenu.getBoundingClientRect().top : box.top;
        if (!inline) {
            const available = Math.max(0, innerHeight - minimumTop - 12);
            menu.style.setProperty('--nav-menu-max-height', `${available}px`);
            // Fractional height differences can round to zero scrollable pixels.
            dropdown.toggleAttribute('data-nav-scrollable', box.height > available &&
                menu.scrollHeight > menu.clientHeight);
        }
        const constrainedBox = menu.getBoundingClientRect();
        if (parentMenu && !inline) {
            const lift = Math.max(minimumTop - constrainedBox.top, Math.min(0, innerHeight - 12 - constrainedBox.bottom));
            menu.style.setProperty('--nav-menu-lift', `${lift}px`);
        }
        const shift = constrainedBox.right > innerWidth - 12 ? innerWidth - 12 - constrainedBox.right
            : constrainedBox.left < 12 ? 12 - constrainedBox.left : 0;
        menu.style.setProperty('--nav-menu-shift', `${shift}px`);
        menu.scrollTop = scrollTop;
        header.classList.add('desktop-dropdown-open');
        toggle.setAttribute('aria-expanded', 'true');
        dropdown.removeAttribute('data-nav-preparing');
    }

    function refreshDesktopDropdowns() {
        if (getNavMode() !== 'DESKTOP' || !navLinks) return;
        [...navDropdowns, ...navNestedDropdowns].filter(dropdown =>
            !dropdown.hasAttribute('data-nav-dismissed') && dropdown.matches(':hover, :focus-within'))
            .forEach(dropdown => {
                openDesktopDropdown(dropdown);
                const menu = dropdown.querySelector(':scope > :is(.dropdown-menu, .dropdown-menu-nested)');
                if (menu?.contains(document.activeElement)) {
                    document.activeElement.scrollIntoView({ block: 'nearest', inline: 'nearest' });
                }
            });
    }

    function closeNestedDropdown(dropdown) {
        clearDesktopGrace(dropdown);
        dropdown.removeAttribute('data-nav-pinned');
        dropdown.setAttribute('data-nav-dismissed', '');
        const toggle = dropdown.querySelector(':scope > a');
        toggle?.setAttribute('aria-expanded', 'false');
        focusDropdownLink(toggle);
    }

    function focusDropdownLink(link) {
        if (!link) return;
        link.focus({ preventScroll: true });
        link.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }

    function initKeyboardNavigation() {
        navDropdowns.forEach(dropdown => {
            const toggle = dropdown.querySelector('a');
            const menu = dropdown.querySelector('.dropdown-menu');

            if (!toggle || !menu) return;
            if (dropdown.dataset.keyboardInit === 'true') return;
            dropdown.dataset.keyboardInit = 'true';
            const open = bindDesktopDropdown(dropdown, toggle);
            toggle.addEventListener('keydown', event => {
                if (getNavMode() === 'DESKTOP' && event.key === 'ArrowDown') {
                    event.preventDefault();
                    open();
                    requestAnimationFrame(() => {
                        if (toggle.getAttribute('aria-expanded') === 'true') focusDropdownLink(menu.querySelector('a'));
                    });
                }
            });

            // ESC key closes dropdown
            toggle.addEventListener('keydown', (e) => {
                if (e.key === 'Escape') {
                    closeAllDropdowns(true);
                }
            });

            // Arrow keys navigation
            const menuLinks = menu.querySelectorAll(':scope > li > a');
            menuLinks.forEach((link, index) => {
                link.addEventListener('keydown', (e) => {
                    if (getNavMode() !== 'DESKTOP') return;
                    if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        const nextLink = menuLinks[index + 1] || menuLinks[0];
                        focusDropdownLink(nextLink);
                    } else if (e.key === 'ArrowUp') {
                        e.preventDefault();
                        const prevLink = menuLinks[index - 1] || menuLinks[menuLinks.length - 1];
                        focusDropdownLink(prevLink);
                    } else if (e.key === 'Escape') {
                        e.preventDefault();
                        e.stopPropagation();
                        if (link.parentElement.classList.contains('nav-dropdown-nested') &&
                            link.getAttribute('aria-expanded') === 'true') {
                            closeNestedDropdown(link.parentElement);
                            return;
                        }
                        closeAllDropdowns(true);
                        toggle.focus();
                    }
                });
            });
        });
        navLinks.querySelectorAll('.nav-dropdown-nested').forEach(dropdown => {
            if (dropdown.dataset.keyboardInit === 'true') return;
            const toggle = dropdown.querySelector(':scope > a');
            const menu = dropdown.querySelector(':scope > .dropdown-menu-nested');
            if (!toggle || !menu) return;
            dropdown.dataset.keyboardInit = 'true';
            const open = bindDesktopDropdown(dropdown, toggle);
            toggle.addEventListener('keydown', event => {
                if (getNavMode() !== 'DESKTOP') return;
                if (['ArrowRight', 'Enter', ' '].includes(event.key)) {
                    event.preventDefault();
                    event.stopPropagation();
                    open();
                    requestAnimationFrame(() => focusDropdownLink(menu.querySelector('a')));
                } else if (event.key === 'ArrowLeft') {
                    event.preventDefault();
                    event.stopPropagation();
                    closeNestedDropdown(dropdown);
                }
            });
            menu.addEventListener('keydown', event => {
                if (getNavMode() !== 'DESKTOP') return;
                const links = Array.from(menu.querySelectorAll(':scope > li > a'));
                const index = links.indexOf(document.activeElement);
                if (event.key === 'Escape' || event.key === 'ArrowLeft') {
                    event.preventDefault();
                    event.stopPropagation();
                    closeNestedDropdown(dropdown);
                } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                    event.preventDefault();
                    event.stopPropagation();
                    const step = event.key === 'ArrowDown' ? 1 : -1;
                    focusDropdownLink(links[(index + step + links.length) % links.length]);
                }
            });
        });
    }

    // ============================================
    // CLOSE DROPDOWN ON OUTSIDE CLICK (DESKTOP)
    // ============================================

    function handleDocumentClick(e) {
        const mode = getNavMode();
        if (mode === 'DESKTOP') {
            const isDropdownClick = e.target.closest('.nav-dropdown');
            if (!isDropdownClick) closeAllDropdowns();
            return;
        }

        if (!navLinks || !navLinks.classList.contains('mobile-open')) return;

        const clickedInsideMenu = e.target.closest('.nav-links');
        const clickedBurger = e.target.closest('.mobile-menu-btn');
        const clickedTheme = e.target.closest('#darkModeToggle');
        const clickedOverlay = e.target.closest('.mobile-overlay');
        const clickedLogo = e.target.closest('.logo');

        // Overlay already has its own click handler; skip duplicate toggle.
        if (clickedOverlay) return;

        if (!clickedInsideMenu && !clickedBurger && !clickedTheme) {
            toggleMobileMenu();
        } else if (clickedLogo) {
            toggleMobileMenu();
        }
    }

    function handleGlobalKeydown(e) {
        if (e.key === 'Escape') {
            closeAllDropdowns(true);
            if (navLinks && navLinks.classList.contains('mobile-open')) {
                e.preventDefault();
                toggleMobileMenu();
            }
        }
    }

    // ============================================
    // DARK MODE THEME TOGGLE
    // ============================================

    function applyTheme(theme) {
        const nextTheme = theme === 'dark' ? 'dark' : 'light';
        if (window.Platform?.applyTheme) {
            window.Platform.applyTheme(nextTheme, { persist: true });
        } else {
            const isDark = nextTheme === 'dark';
            document.documentElement.setAttribute('data-theme', nextTheme);
            document.documentElement.classList.toggle('dark', isDark);
            document.body.setAttribute('data-theme', nextTheme);
            document.body.classList.toggle('dark', isDark);
            try {
                localStorage.setItem('theme', nextTheme);
                localStorage.setItem('site-theme', nextTheme);
            } catch (error) {
                console.warn('[NAV] Theme preference could not be saved', error);
            }
            window.dispatchEvent(new CustomEvent('themechange', { detail: { theme: nextTheme } }));
        }
        updateThemeToggle(nextTheme);
    }

    function updateThemeToggle(theme) {
        const darkModeToggle = document.getElementById('darkModeToggle');
        if (!darkModeToggle) return;

        const isDark = theme === 'dark';
        darkModeToggle.setAttribute('aria-pressed', String(isDark));
        darkModeToggle.setAttribute('aria-label', isDark ? 'Switch to Day mode' : 'Switch to Night mode');
        darkModeToggle.setAttribute('title', isDark ? 'Switch to Day mode' : 'Switch to Night mode');
        if (!darkModeToggle.querySelector('[data-theme-icon]')) {
            darkModeToggle.innerHTML = '<svg data-theme-icon="sun" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/></svg><svg data-theme-icon="moon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11Z"/></svg>';
        }
    }

    function initThemeToggle() {
        const currentTheme =
            document.documentElement.getAttribute('data-theme') ||
            window.Platform?.getPreferredTheme?.() ||
            (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');

        if (window.Platform?.applyTheme) {
            window.Platform.applyTheme(currentTheme);
        } else {
            const isDark = currentTheme === 'dark';
            document.documentElement.setAttribute('data-theme', currentTheme);
            document.documentElement.classList.toggle('dark', isDark);
            document.body.setAttribute('data-theme', currentTheme);
            document.body.classList.toggle('dark', isDark);
        }
        updateThemeToggle(currentTheme);

        const darkModeToggle = document.getElementById('darkModeToggle');

        if (darkModeToggle) {
            if (darkModeToggle.dataset.themeInit === 'true') return;
            darkModeToggle.dataset.themeInit = 'true';
            darkModeToggle.addEventListener('click', () => {
                const theme = document.documentElement.getAttribute('data-theme') || 'light';
                const nextTheme = theme === 'dark' ? 'light' : 'dark';
                applyTheme(nextTheme);
            });
        }
    }

    function applyFormA11yLabels() {
        const controls = Array.from(
            document.querySelectorAll(
                'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="image"]), select, textarea'
            )
        );

        controls.forEach((el, index) => {
            const id = el.getAttribute('id');
            const hasForLabel =
                id && document.querySelector(`label[for="${CSS.escape(id)}"]`) ? true : false;
            const hasAria = !!(el.getAttribute('aria-label') || el.getAttribute('aria-labelledby'));
            if (hasForLabel || hasAria) return;

            const fallbackText =
                (el.getAttribute('placeholder') || '').trim() ||
                (el.getAttribute('name') || '').replace(/[_-]+/g, ' ').trim() ||
                (id || '').replace(/[_-]+/g, ' ').trim() ||
                `form field ${index + 1}`;

            const label = fallbackText.charAt(0).toUpperCase() + fallbackText.slice(1);
            el.setAttribute('aria-label', label);
        });
    }

    function markCurrentPageNav() {
        if (!navLinks) return;
        const currentPath = window.location.pathname.split('/').pop() || 'index.html';
        const links = navLinks.querySelectorAll('a[href]:not([data-site-language])');
        links.forEach(link => {
            const href = (link.getAttribute('href') || '').split('#')[0].split('?')[0];
            const linkPage = href.split('/').pop() || 'index.html';
            if (linkPage === currentPath) {
                link.setAttribute('aria-current', 'page');
                link.classList.add('nav-active');
            }
        });
        const normalize = pathname => pathname.replace(/\/index\.html$/, '/').replace(/\/$/, '');
        const current = normalize(location.pathname);
        const match = Array.from(links).find(link => {
            const url = new URL(link.href, location.href);
            return url.origin === location.origin && normalize(url.pathname) === current &&
                (!url.hash || url.hash === '#home');
        });
        links.forEach(link => link.toggleAttribute('data-drawer-current', link === match));
    }

    function initializeNavigationSystem() {
        if (retryTimeout) {
            clearTimeout(retryTimeout);
            retryTimeout = null;
        }

        cleanupGlobalListeners();
        refreshNavElements();

        if (!header || !navLinks) {
            scheduleInitRetry();
            return;
        }

        initAttempts = 0;
        header.setAttribute('data-gpbc-drawer', '');
        if (!header.querySelector('#darkModeToggle') && mobileMenuBtn) {
            const toggle = document.createElement('button');
            toggle.id = 'darkModeToggle';
            toggle.className = 'dark-mode-toggle';
            toggle.type = 'button';
            toggle.setAttribute('data-drawer-toggle', '');
            mobileMenuBtn.before(toggle);
        }
        const logo = header.querySelector('.logo');
        const legacyWordmark = logo?.querySelector('.give-brand');
        if (legacyWordmark) legacyWordmark.classList.add('visit-brand-copy');
        if (logo && !logo.querySelector('.visit-brand-copy')) {
            const wordmark = document.createElement('span');
            wordmark.className = 'visit-brand-copy';
            wordmark.lang = 'en';
            wordmark.setAttribute('data-drawer-wordmark', '');
            wordmark.innerHTML = '<strong>GRACE &amp; PRAISE</strong><small>Bangladeshi Church</small>';
            logo.appendChild(wordmark);
        }
        attachHeaderHeightListener();

        updateScrollPadding();
        if (!resizeListenerAdded) {
            window.addEventListener('resize', handleResize);
            window.addEventListener('gpbc:languagechange', handleDropdownLayoutChange);
            document.fonts?.addEventListener('loadingdone', handleDropdownLayoutChange);
            resizeListenerAdded = true;
        }
        if (!orientationListenerAdded) {
            window.addEventListener('orientationchange', handleOrientationChange);
            orientationListenerAdded = true;
        }
        if (!scrollListenerAdded) {
            window.addEventListener('scroll', handleScroll);
            scrollListenerAdded = true;
        }

        if (countdownBanner && 'MutationObserver' in window && !bannerObserver) {
            let bannerMutationTimer;
            bannerObserver = new MutationObserver(() => {
                clearTimeout(bannerMutationTimer);
                bannerMutationTimer = setTimeout(() => {
                    updateScrollPadding();
                    GPBC_updateHeaderTotalHeight();
                }, 150);
            });
            bannerObserver.observe(countdownBanner, {
                attributes: true,
                attributeFilter: ['style', 'class'],
                childList: true
            });
        }

        if (mobileMenuBtn) {
            mobileMenuBtn.addEventListener('click', toggleMobileMenu);
            // Phase 4: Initial ARIA state
            mobileMenuBtn.setAttribute('aria-expanded', 'false');
            mobileMenuBtn.setAttribute('aria-controls', 'nav-links');
        }
        if (mobileOverlay) {
            mobileOverlay.addEventListener('click', toggleMobileMenu);
        }

        if (navLinks) {
            // Phase 5: Initial accessibility tree state
            navLinks.setAttribute('id', 'nav-links');
            if (window.innerWidth <= NAV_BREAKPOINT) {
                navLinks.setAttribute('aria-hidden', 'true');
                navLinks.setAttribute('inert', '');
            }
        }

        if (!outsideClickListenerAdded) {
            document.addEventListener('click', handleDocumentClick);
            outsideClickListenerAdded = true;
        }
        if (!keydownListenerAdded) {
            document.addEventListener('keydown', handleGlobalKeydown);
            keydownListenerAdded = true;
        }

        ensureDevotionDropdownLinks();
        addSongbookShortcut();
        initDelegatedNavigation();
        initKeyboardNavigation();
        initThemeToggle();
        applyFormA11yLabels();
        markCurrentPageNav();

        // Recalculate once styles settle to prevent sticky/fixed overlap on tablet/mobile.
        requestAnimationFrame(updateScrollPadding);
        setTimeout(updateScrollPadding, 120);

        navInitialized = true;
        if (typeof window !== 'undefined') {
            window.PLATFORM_NAV_READY = true;
        }

        // Telemetry: Record nav ready time
        NAV_TELEMETRY.navReadyTime = Date.now();
        NAV_TELEMETRY.log('NAV_READY', {
            timestamp: NAV_TELEMETRY.navReadyTime,
            viewport: `${window.innerWidth}x${window.innerHeight}`,
            isMobile: window.innerWidth <= NAV_BREAKPOINT
        });

        document.dispatchEvent(new CustomEvent('gpbc:navReady'));
    }

    if (typeof window !== 'undefined') {
        window.GPBC_initNav = initializeNavigationSystem;
        window.GPBC_NAV_TELEMETRY = NAV_TELEMETRY; // Expose telemetry for debugging
        if (window.Platform && typeof window.Platform.registerNavigationInitializer === 'function') {
            window.Platform.registerNavigationInitializer(initializeNavigationSystem);
        }
    }

    if (!(typeof window !== 'undefined' &&
        window.PLATFORM_RUNTIME_READY === true &&
        window.Platform &&
        typeof window.Platform.initNavigation === 'function')) {
        initializeNavigationSystem();
    }

})();
