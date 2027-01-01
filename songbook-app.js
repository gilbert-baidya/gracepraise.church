// Main application logic
const SONGBOOK_COORDINATOR_EMAIL = 'gilbert.baidya@gmail.com';

function escapeSongHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, ch => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[ch]);
}

let currentFontSize = 16;
let currentTranspose = 0;
let currentCapo = 0;
let showChords = true;
let showPhonetic = false;
let currentFilter = 'all'; // 'all', 'chords', or 'bilingual'
let currentLanguageFilter = 'all';
let servicePlaylist = []; // Songs selected for today's service
let showBilingualMode = false;
let isAuthorizedUser = false;

const SSR_PREFS_KEY = 'gpbc_smart_song_reader_prefs_v1';
const SSR_DEFAULT_PREFS = Object.freeze({
    fontSize: 16,
    showChords: true,
    showPhonetic: false,
    readerTheme: 'site',
    columns: 1,
    autoFit: false,
    keepAwake: false,
    autoScrollSpeed: 2,
    rememberPrefs: true
});
let readerPrefs = { ...SSR_DEFAULT_PREFS };
let readerFocusMode = false;
let readerMoreMenuOpen = false;
let readerWakeLockSentinel = null;
let readerAutoScrollActive = false;
let readerAutoScrollPaused = false;
let readerAutoScrollRaf = null;
let readerAutoScrollLastTs = 0;
let readerAutoScrollCarry = 0;
let readerToastTimer = null;
let readerCopyResetTimer = null;
let readerResizeTimer = null;

function loadReaderPrefs() {
    const next = { ...SSR_DEFAULT_PREFS };
    try {
        if (typeof localStorage === 'undefined') return next;
        const raw = localStorage.getItem(SSR_PREFS_KEY);
        if (!raw) return next;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return next;
        next.rememberPrefs = parsed.rememberPrefs !== false;
        if (!next.rememberPrefs) return next;
        const fontSize = Number(parsed.fontSize);
        if (Number.isFinite(fontSize) && fontSize >= 14 && fontSize <= 28) next.fontSize = Math.round(fontSize);
        if (typeof parsed.showChords === 'boolean') next.showChords = parsed.showChords;
        if (typeof parsed.showPhonetic === 'boolean') next.showPhonetic = parsed.showPhonetic;
        if (['site', 'light', 'dark'].includes(parsed.readerTheme)) next.readerTheme = parsed.readerTheme;
        if (parsed.columns === 1 || parsed.columns === 2) next.columns = parsed.columns;
        if (typeof parsed.autoFit === 'boolean') next.autoFit = parsed.autoFit;
        if (typeof parsed.keepAwake === 'boolean') next.keepAwake = parsed.keepAwake;
        const speed = Number(parsed.autoScrollSpeed);
        if ([1, 2, 3].includes(speed)) next.autoScrollSpeed = speed;
    } catch {
        // Ignore unavailable or malformed localStorage gracefully.
    }
    return next;
}

function saveReaderPrefs() {
    try {
        if (typeof localStorage === 'undefined') return;
        if (!readerPrefs.rememberPrefs) {
            localStorage.setItem(SSR_PREFS_KEY, JSON.stringify({ rememberPrefs: false }));
            return;
        }
        localStorage.setItem(SSR_PREFS_KEY, JSON.stringify({
            fontSize: readerPrefs.fontSize,
            showChords: readerPrefs.showChords,
            showPhonetic: readerPrefs.showPhonetic,
            readerTheme: readerPrefs.readerTheme,
            columns: readerPrefs.columns,
            autoFit: readerPrefs.autoFit,
            keepAwake: readerPrefs.keepAwake,
            autoScrollSpeed: readerPrefs.autoScrollSpeed,
            rememberPrefs: true
        }));
    } catch {
        // Ignore storage quota or privacy-mode restrictions.
    }
}
const catalogMetadataSongs = Array.isArray(window.SONGS_CATALOG)
    ? window.SONGS_CATALOG.map(([id, title, category]) => ({ id, title, category }))
    : [];
const englishArchiveSongs = Array.isArray(window.GPBC_ENGLISH_SONGS)
    ? window.GPBC_ENGLISH_SONGS.slice()
    : [];
let songsDatabase = [...catalogMetadataSongs, ...englishArchiveSongs];
let songsDataLoaded = false;
let songsDataPromise = null;

function songTextLanguage(text) {
    return /[\u0980-\u09ff]/.test(String(text || '')) ? 'bn' : 'en';
}

function combineSongCatalog(fullBengaliSongs) {
    const englishSongs = Array.isArray(window.GPBC_ENGLISH_SONGS)
        ? window.GPBC_ENGLISH_SONGS
        : englishArchiveSongs;
    return [...(Array.isArray(fullBengaliSongs) ? fullBengaliSongs : []), ...englishSongs];
}

function ensureSongsDataLoaded() {
    if (songsDataLoaded) return Promise.resolve(songsDatabase);
    if (songsDataPromise) return songsDataPromise;

    songsDataPromise = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = 'songs-data.js';
        script.dataset.songbookData = 'true';
        script.onload = () => {
            const fullSongs = Array.isArray(window.SONGS_DATA) ? window.SONGS_DATA : [];
            if (!fullSongs.length) {
                reject(new Error('Song lyrics data was empty'));
                return;
            }
            songsDatabase = combineSongCatalog(fullSongs);
            songsDataLoaded = true;
            resolve(songsDatabase);
        };
        script.onerror = () => reject(new Error('Song lyrics data failed to load'));
        document.head.appendChild(script);
    }).catch((error) => {
        songsDataPromise = null;
        console.error('[Songbook] Full song data load failed:', error);
        throw error;
    });

    return songsDataPromise;
}

function renderSongDataLoadingState(message = 'Loading song details…') {
    const songList = document.getElementById('songList');
    if (songList) {
        songList.innerHTML = `<p style="color: white; text-align: center; grid-column: 1/-1;">${escapeSongHtml(message)}</p>`;
    }
}

// Bengali to English phonetic mapping
const bengaliToPhonetic = {
    'অ': 'o', 'আ': 'a', 'ই': 'i', 'ঈ': 'i', 'উ': 'u', 'ঊ': 'u', 'ঋ': 'ri',
    'এ': 'e', 'ঐ': 'oi', 'ও': 'o', 'ঔ': 'ou',
    'ক': 'k', 'খ': 'kh', 'গ': 'g', 'ঘ': 'gh', 'ঙ': 'ng',
    'চ': 'ch', 'ছ': 'chh', 'জ': 'j', 'ঝ': 'jh', 'ঞ': 'ny',
    'ট': 't', 'ঠ': 'th', 'ড': 'd', 'ঢ': 'dh', 'ণ': 'n',
    'ত': 't', 'থ': 'th', 'দ': 'd', 'ধ': 'dh', 'ন': 'n',
    'প': 'p', 'ফ': 'ph', 'ব': 'b', 'ভ': 'bh', 'ম': 'm',
    'য': 'j', 'র': 'r', 'ল': 'l', 'শ': 'sh', 'ষ': 'sh', 'স': 's', 'হ': 'h',
    'ড়': 'r', 'ঢ়': 'rh', 'য়': 'y', 'ৎ': 't',
    'ং': 'ng', 'ঃ': 'h', 'ঁ': 'n',
    'া': 'a', 'ি': 'i', 'ী': 'i', 'ু': 'u', 'ূ': 'u', 'ৃ': 'ri',
    'ে': 'e', 'ৈ': 'oi', 'ো': 'o', 'ৌ': 'ou',
    '্': '', 'ঽ': '',
    '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4',
    '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9',
    '।': '.', '॥': '..'
};

// Special conjunct combinations
const conjunctMap = {
    'ক্ক': 'kko', 'ক্ষ': 'kkho', 'ক্ত': 'kto', 'ক্র': 'kro',
    'খ্র': 'khro', 'গ্ন': 'gno', 'গ্ধ': 'gdho', 'গ্র': 'gro',
    'ঘ্ন': 'ghno', 'ঘ্র': 'ghro', 'ঙ্ক': 'ngko', 'ঙ্গ': 'nggo',
    'চ্চ': 'chcho', 'চ্ছ': 'chchho', 'জ্জ': 'jjo', 'জ্ঞ': 'ggyo',
    'ঞ্চ': 'nycho', 'ঞ্জ': 'nyjo', 'ট্ট': 'tto', 'ড্ড': 'ddo',
    'ণ্ড': 'ndo', 'ণ্ঠ': 'ntho', 'ত্ত': 'tto', 'ত্থ': 'ttho',
    'ত্ন': 'tno', 'ত্ম': 'tmo', 'ত্র': 'tro', 'দ্দ': 'ddo',
    'দ্ধ': 'ddho', 'দ্ব': 'dbo', 'দ্ম': 'dmo', 'ধ্র': 'dhro',
    'ন্ত': 'nto', 'ন্থ': 'ntho', 'ন্দ': 'ndo', 'ন্ধ': 'ndho',
    'ন্ন': 'nno', 'ন্ম': 'nmo', 'প্ত': 'pto', 'প্ন': 'pno',
    'প্র': 'pro', 'ব্দ': 'bdo', 'ব্ধ': 'bdho', 'ব্ব': 'bbo',
    'ব্র': 'bro', 'ভ্র': 'bhro', 'ম্ন': 'mno', 'ম্প': 'mpo',
    'ম্ফ': 'mpho', 'ম্ব': 'mbo', 'ম্ভ': 'mbho', 'ম্ম': 'mmo',
    'ল্ক': 'lko', 'ল্ল': 'llo', 'শ্চ': 'shcho', 'শ্ছ': 'shchho',
    'শ্র': 'shro', 'ষ্ট': 'shto', 'ষ্ঠ': 'shtho', 'ষ্ণ': 'shno',
    'ষ্প': 'shpo', 'ষ্ম': 'shmo', 'স্ক': 'sko', 'স্ত': 'sto',
    'স্থ': 'stho', 'স্ন': 'sno', 'স্প': 'spo', 'স্ফ': 'spho',
    'স্ম': 'smo', 'হ্ন': 'hno', 'হ্ম': 'hmo', 'হ্র': 'hro',
    // য-ফলা combinations (য্ + consonant)
    'ব্য': 'byo', 'প্য': 'pyo', 'ম্য': 'myo', 'শ্য': 'shyo',
    'স্য': 'syo', 'ত্য': 'tyo', 'দ্য': 'dyo', 'ন্য': 'nyo',
    'ল্য': 'lyo', 'ক্য': 'kyo', 'খ্য': 'khyo', 'গ্য': 'gyo'
};

const ACTIVE_PHONETIC_WORD_OVERRIDES = Object.freeze({
    'ওহে': Object.freeze({ phonetic: 'ohe', source: 'user-confirmed style', fixedCase: true }),
    'যীশু': Object.freeze({ phonetic: 'Jishu', source: 'user-confirmed worship name', fixedCase: true }),
    'যীশুর': Object.freeze({ phonetic: 'Jishur', source: 'existing reviewed name', fixedCase: true }),
    'যীশুকে': Object.freeze({ phonetic: 'Jishuke', source: 'same reviewed name + explicit case vowel', fixedCase: true }),
    'যীশুতে': Object.freeze({ phonetic: 'Jishute', source: 'same reviewed name + explicit case vowel', fixedCase: true }),
    'কর': Object.freeze({ phonetic: 'koro', source: 'retain established imperative pronunciation' }),
    'বল': Object.freeze({ phonetic: 'bolo', source: 'retain established imperative pronunciation' }),
    'এস': Object.freeze({ phonetic: 'eso', source: 'retain established imperative pronunciation' }),
    'দেখ': Object.freeze({ phonetic: 'dekho', source: 'retain established imperative pronunciation' }),
    'রাখ': Object.freeze({ phonetic: 'rakho', source: 'retain established imperative pronunciation' }),
    'যত': Object.freeze({ phonetic: 'joto', source: 'retain established final-vowel exception' }),
    'কত': Object.freeze({ phonetic: 'koto', source: 'retain established final-vowel exception' }),
    'যেন': Object.freeze({ phonetic: 'jeno', source: 'retain established final-vowel exception' }),
    'কেন': Object.freeze({ phonetic: 'keno', source: 'retain established final-vowel exception' }),
    'কোন': Object.freeze({ phonetic: 'kono', source: 'retain established worship-lyric form; contextual alternative kon needs review' }),
    'বড়': Object.freeze({ phonetic: 'boro', source: 'retain established final-vowel exception; canonical nukta spelling' }),
    'ছোট': Object.freeze({ phonetic: 'chhoto', source: 'retain established final-vowel exception' }),
    'ভাল': Object.freeze({ phonetic: 'bhalo', source: 'retain established final-vowel exception' }),
    'দেহ': Object.freeze({ phonetic: 'deho', source: 'retain established final-vowel exception' }),
    'চল': Object.freeze({ phonetic: 'cholo', source: 'retain established imperative pronunciation' }),
    'মত': Object.freeze({ phonetic: 'moto', source: 'retain established final-vowel exception' }),
    'ছিল': Object.freeze({ phonetic: 'chhilo', source: 'retain established past-tense final vowel' }),
    'যাব': Object.freeze({ phonetic: 'jabo', source: 'retain established future-tense final vowel' }),
    'পাব': Object.freeze({ phonetic: 'pabo', source: 'retain established future-tense final vowel' }),
    'হব': Object.freeze({ phonetic: 'hobo', source: 'retain established future-tense final vowel' }),
    'দেব': Object.freeze({ phonetic: 'debo', source: 'retain established future-tense final vowel' }),
    'গেল': Object.freeze({ phonetic: 'gelo', source: 'retain established past-tense final vowel' }),
    'এল': Object.freeze({ phonetic: 'elo', source: 'retain established past-tense final vowel' }),
    'হল': Object.freeze({ phonetic: 'holo', source: 'retain established past-tense final vowel' }),
    'দিল': Object.freeze({ phonetic: 'dilo', source: 'retain established past-tense final vowel' }),
    'পেল': Object.freeze({ phonetic: 'pelo', source: 'retain established past-tense final vowel' }),
    'নিল': Object.freeze({ phonetic: 'nilo', source: 'retain established past-tense final vowel' }),
    'হইল': Object.freeze({ phonetic: 'hoilo', source: 'retain established archaic past-tense final vowel' }),
    'করিল': Object.freeze({ phonetic: 'korilo', source: 'retain established archaic past-tense final vowel' }),
    'উঠিল': Object.freeze({ phonetic: 'uthilo', source: 'retain established archaic past-tense final vowel' }),
    'পাইল': Object.freeze({ phonetic: 'pailo', source: 'retain established archaic past-tense final vowel' }),
    'নামিল': Object.freeze({ phonetic: 'namilo', source: 'retain established archaic past-tense final vowel' }),
    'উদিল': Object.freeze({ phonetic: 'udilo', source: 'retain established archaic past-tense final vowel' }),
    'সব': Object.freeze({ phonetic: 'sob', source: 'high-confidence noun ending; s/sh style remains review-only' }),
    'গৌরব': Object.freeze({ phonetic: 'gourob', source: 'high-confidence noun ending' }),
    'মানব': Object.freeze({ phonetic: 'manob', source: 'high-confidence noun ending' }),
    'অভাব': Object.freeze({ phonetic: 'obhab', source: 'high-confidence noun ending' }),
    'ভাব': Object.freeze({ phonetic: 'bhab', source: 'high-confidence noun ending' }),
    'হাত': Object.freeze({ phonetic: 'hat', source: 'high-confidence noun ending' }),
    'রাত': Object.freeze({ phonetic: 'rat', source: 'high-confidence noun ending' }),
    'গীত': Object.freeze({ phonetic: 'git', source: 'high-confidence noun ending' }),
    'দূত': Object.freeze({ phonetic: 'dut', source: 'high-confidence noun ending' }),
    'আঘাত': Object.freeze({ phonetic: 'aghat', source: 'high-confidence noun ending' }),
    'প্রভাত': Object.freeze({ phonetic: 'probhat', source: 'high-confidence noun ending' }),
    'জগত': Object.freeze({ phonetic: 'jogot', source: 'high-confidence noun ending' }),
    'সঙ্গীত': Object.freeze({ phonetic: 'songit', source: 'high-confidence noun ending' }),
    'উৎস': Object.freeze({ phonetic: 'utsho', source: 'high-confidence lexical final-vowel exception' }),
    'একই': Object.freeze({ phonetic: 'eki', source: 'high-confidence clitic vowel exception' }),
    'তব': Object.freeze({ phonetic: 'tobo', source: 'retain established poetic final vowel' }),
    'মম': Object.freeze({ phonetic: 'momo', source: 'retain established poetic final vowel' }),
    'আনন্দ': Object.freeze({ phonetic: 'anondo', source: 'retain established final-cluster vowel' }),
    'ধন্য': Object.freeze({ phonetic: 'dhonno', source: 'high-confidence lexical ya-phala exception' }),
    'অন্য': Object.freeze({ phonetic: 'onno', source: 'high-confidence lexical ya-phala exception' }),
    'সত্য': Object.freeze({ phonetic: 'shotto', source: 'high-confidence lexical ya-phala exception' }),
    'আমরা': Object.freeze({ phonetic: 'amra', source: 'high-confidence medial vowel deletion' }),
    'তোমরা': Object.freeze({ phonetic: 'tomra', source: 'high-confidence medial vowel deletion' }),
    'দুঃখ': Object.freeze({ phonetic: 'dukkho', source: 'high-confidence lexical visarga exception' }),
    'দুঃখে': Object.freeze({ phonetic: 'dukkhe', source: 'same lexical exception + explicit case vowel' }),
    'দুঃখের': Object.freeze({ phonetic: 'dukkher', source: 'same lexical exception + possessive ending' }),
    'ঈশ্বর': Object.freeze({ phonetic: 'Ishshor', source: 'high-confidence worship-name pronunciation', fixedCase: true }),
    'ঈশ্বরের': Object.freeze({ phonetic: 'Ishshorer', source: 'same worship name + possessive ending', fixedCase: true }),
    'ঈশ্বরকে': Object.freeze({ phonetic: 'Ishshorke', source: 'same worship name + case ending', fixedCase: true })
});

const PHONETIC_VOWEL_SIGNS = 'ািীুূৃেৈোৌ';
const PHONETIC_CONSONANTS = 'কখগঘঙচছজঝঞটঠডঢণতথদধনপফবভমযরলশষসহড়ঢ়য়ৎ';
const ACTIVE_PHONETIC_VERB_STEMS = Object.freeze({
    'কর': 'kor', 'বল': 'bol', 'চল': 'chol', 'ধর': 'dhor', 'দেখ': 'dekh', 'রাখ': 'rakh',
    'শুন': 'shun', 'থাক': 'thak', 'উঠ': 'uth', 'বস': 'bos', 'পার': 'par', 'জান': 'jan', 'মান': 'man'
});
const ACTIVE_PHONETIC_VERB_ENDINGS = Object.freeze({
    'তে': 'te', 'তেন': 'ten', 'ব': 'bo', 'বি': 'bi', 'বেন': 'ben', 'বেই': 'bei',
    'ল': 'lo', 'লি': 'li', 'লে': 'le', 'লেন': 'len', 'লাম': 'lam', 'লেই': 'lei',
    'ছি': 'chhi', 'ছো': 'chho', 'ছে': 'chhe', 'ছেন': 'chhen'
});

function normalizeActivePhoneticWord(word) {
    return word.normalize('NFC').replace(/ড়/gu, 'ড়').replace(/ঢ়/gu, 'ঢ়').replace(/য়/gu, 'য়');
}

function convertPhoneticWord(source) {
    const word = normalizeActivePhoneticWord(source);
    const override = ACTIVE_PHONETIC_WORD_OVERRIDES[word];
    if (override) return override.phonetic;
    for (const [stem, phonetic] of Object.entries(ACTIVE_PHONETIC_VERB_STEMS)) {
        if (word.startsWith(stem)) {
            const ending = ACTIVE_PHONETIC_VERB_ENDINGS[word.slice(stem.length)];
            if (ending) return phonetic + ending;
        }
    }
    const consonantSound = char => ({ 'ড়': 'r', 'ঢ়': 'rh', 'য়': 'y' })[char] || bengaliToPhonetic[char];
    let output = '';
    let index = 0;
    while (index < word.length) {
        const char = word[index];
        if (!PHONETIC_CONSONANTS.includes(char)) {
            output += bengaliToPhonetic[char] ?? char;
            index += 1;
            continue;
        }
        let cluster = char;
        let sound = consonantSound(char);
        index += 1;
        while (word[index] === '্' && PHONETIC_CONSONANTS.includes(word[index + 1] || '\0')) {
            cluster += '্' + word[index + 1];
            sound += consonantSound(word[index + 1]);
            index += 2;
        }
        if (conjunctMap[cluster]) sound = conjunctMap[cluster].replace(/o$/u, '');
        const explicitVowel = PHONETIC_VOWEL_SIGNS.includes(word[index] || '\0');
        const deadConsonant = word[index] === '্';
        if (explicitVowel) {
            sound += bengaliToPhonetic[word[index]];
            index += 1;
        } else if (deadConsonant) {
            index += 1;
        } else if (char !== 'ৎ' && (
            (index < word.length && !(char === 'র' && 'ইও'.includes(word[index])))
            || (index === word.length && Boolean(conjunctMap[cluster]))
            || (index === word.length && 'বতহ'.includes(char))
        )) {
            sound += 'o';
        }
        // Preserve ambiguous verb/adjective endings until lexical review; never strip explicit vowels.
        output += sound;
    }
    return output;
}

function convertToPhonetic(bengaliText) {
    let atLineStart = true;
    return String(bengaliText).replace(/[\u0980-\u09FF]+|[^\u0980-\u09FF]+/gu, part => {
        if (!/[\u0980-\u09FF]/u.test(part)) {
            const lastNewline = part.lastIndexOf('\n');
            if (lastNewline >= 0) atLineStart = true;
            if (/\p{L}/u.test(part.slice(lastNewline + 1))) atLineStart = false;
            return part;
        }
        // Bengali punctuation/digits are separators, not pronunciation-bearing words.
        return part.replace(/[অ-হড়ঢ়য়ৎ][\u0980-\u09FF]*?(?=[০-৯।॥]|\s|$)|[০-৯।॥]/gu, token => {
            if (/^[০-৯]$/u.test(token)) return bengaliToPhonetic[token];
            if (token === '।' || token === '॥') return token;
            const normalized = normalizeActivePhoneticWord(token);
            let phonetic = convertPhoneticWord(token);
            if (atLineStart && !ACTIVE_PHONETIC_WORD_OVERRIDES[normalized]?.fixedCase) {
                phonetic = phonetic.charAt(0).toUpperCase() + phonetic.slice(1);
            }
            atLineStart = false;
            return phonetic;
        });
    });
}

/*
 * Song Reader data helpers.
 *
 * The library stores raw lyric text only. Phonetic text is generated at read
 * time, with narrowly scoped manual overrides for inspected corrections. The
 * parser below is the single source of truth for chord-only line detection.
 */
const CHORD_SYMBOL_SOURCE = '[A-G](?:#|b)?(?:(?:maj|min|m|dim|aug|sus|s|add|no|M|Δ|°|ø)?(?:\\d+)?(?:/[A-G](?:#|b)?)?)';
const CHORD_TOKEN_RE = new RegExp(`^(${CHORD_SYMBOL_SOURCE})(?:\\((${CHORD_SYMBOL_SOURCE})\\))?$`, 'i');
const SONG_PHONETIC_OVERRIDES = Object.freeze({
    117: Object.freeze({
        title: 'Ar kono nam nai, je name jibon pai,',
        lines: Object.freeze({
            'আর কোন নাম নাই, যে নামে জীবন পাই,': 'Ar kono nam nai, je name jibon pai,',
            'আত্মার দানে হয় ভরপুর।': 'Atmar dane hoy bhorpur.'
        })
    })
});

function cleanChordToken(token) {
    return token.trim()
        .replace(/^\[/, '')
        .replace(/\]$/, '')
        .replace(/[|,;:]+$/, '');
}

function parseChordToken(token) {
    const cleaned = cleanChordToken(token);
    const match = CHORD_TOKEN_RE.exec(cleaned);
    if (!match) return null;

    return {
        raw: cleaned,
        symbols: match[2] ? [match[1], match[2]] : [match[1]],
        grouped: Boolean(match[2])
    };
}

function parseCompactChordToken(token) {
    const cleaned = cleanChordToken(token);
    let remainder = cleaned;
    const symbols = [];

    while (remainder) {
        const match = new RegExp(`^(${CHORD_SYMBOL_SOURCE})`, 'i').exec(remainder);
        if (!match) return null;
        symbols.push(match[1]);
        remainder = remainder.slice(match[1].length);
    }

    return symbols.length > 1 ? { raw: cleaned, symbols, grouped: false } : null;
}

function parseChordLine(line) {
    const trimmed = line.trim();
    if (!trimmed || /[\u0980-\u09FF]/u.test(trimmed)) return null;

    const tokens = trimmed.split(/\s+/).filter(Boolean);
    const parts = tokens.map(token => parseChordToken(token) || parseCompactChordToken(token));
    return parts.length && parts.every(Boolean) ? { parts } : null;
}

/*
 * Universal chord-over-lyric alignment.
 *
 * Anchors are stored as logical word positions, never as UTF-16 offsets.
 * This keeps Bengali conjuncts/কার/hasanta stable and lets phonetic mode
 * reuse the same logical word mapping after the text is converted.
 */
const SONG_GRAPHEME_SEGMENTER = typeof Intl !== 'undefined' && Intl.Segmenter
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;
const SONG_ALIGNMENT_CACHE = new WeakMap();

function getGraphemeSegments(value) {
    const text = String(value || '');
    if (SONG_GRAPHEME_SEGMENTER) return Array.from(SONG_GRAPHEME_SEGMENTER.segment(text), part => part.segment);
    return Array.from(text);
}

function getLyricWordTokens(line) {
    const text = String(line || '');
    const graphemes = getGraphemeSegments(text);
    const graphemeStarts = [];
    let codeUnitOffset = 0;
    graphemes.forEach((grapheme, index) => {
        graphemeStarts.push({ index, codeUnitOffset });
        codeUnitOffset += grapheme.length;
    });

    return Array.from(text.matchAll(/\S+/gu)).map((match, wordIndex) => {
        const codeUnitStart = match.index ?? 0;
        let graphemeStart = graphemes.length;
        for (const entry of graphemeStarts) {
            if (entry.codeUnitOffset >= codeUnitStart) {
                graphemeStart = entry.index;
                break;
            }
        }
        return {
            text: match[0],
            wordIndex,
            graphemeStart,
            codeUnitStart,
            codeUnitEnd: codeUnitStart + match[0].length
        };
    });
}

function normalizeAlignmentToken(value) {
    return String(value || '')
        .toLocaleLowerCase()
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/gu, '')
        .replace(/[^\p{L}\p{N}]+/gu, '');
}

function serializeChordPart(part) {
    if (!part) return '';
    return part.grouped
        ? `${part.symbols[0]}(${part.symbols[1]})`
        : part.symbols.join('');
}

function findAlignmentWordIndex(tokens, anchorText, startAt = 0) {
    const target = normalizeAlignmentToken(anchorText);
    if (!target) return { wordIndex: null, confidence: 'AMBIGUOUS' };

    const exact = (from, allowWrap) => {
        const indexes = allowWrap
            ? [...Array(tokens.length).keys()]
            : [...Array(tokens.length - from).keys()].map(index => index + from);
        return indexes.find(index => normalizeAlignmentToken(tokens[index].text) === target);
    };
    const fuzzy = (from, allowWrap) => {
        const indexes = allowWrap
            ? [...Array(tokens.length).keys()]
            : [...Array(tokens.length - from).keys()].map(index => index + from);
        return indexes.find(index => {
            const candidate = normalizeAlignmentToken(tokens[index].text);
            return candidate && (candidate.startsWith(target) || target.startsWith(candidate));
        });
    };

    const exactIndex = exact(startAt, false);
    if (exactIndex !== undefined) return { wordIndex: exactIndex, confidence: 'HIGH_CONFIDENCE' };
    const fuzzyIndex = fuzzy(startAt, false);
    if (fuzzyIndex !== undefined) return { wordIndex: fuzzyIndex, confidence: 'MEDIUM_CONFIDENCE' };
    const wrappedExact = exact(0, true);
    if (wrappedExact !== undefined) return { wordIndex: wrappedExact, confidence: 'MEDIUM_CONFIDENCE' };
    const wrappedFuzzy = fuzzy(0, true);
    if (wrappedFuzzy !== undefined) return { wordIndex: wrappedFuzzy, confidence: 'AMBIGUOUS' };
    return { wordIndex: null, confidence: 'AMBIGUOUS' };
}

function getNearestWordForGrapheme(tokens, targetGrapheme) {
    if (!tokens.length) return null;
    let selected = tokens[0];
    tokens.forEach(token => {
        if (token.graphemeStart <= targetGrapheme) selected = token;
    });
    return selected;
}

function getBengaliChordTokens(line, parsedLine) {
    const matches = Array.from(String(line || '').matchAll(/\S+/gu));
    return matches.map((match, index) => ({
        chord: serializeChordPart(parsedLine?.parts?.[index]),
        sourceColumn: match.index ?? 0
    })).filter(item => item.chord);
}

function buildBengaliChordAlignments(song) {
    const lines = String(song?.lyrics || '').split('\n');
    const alignments = [];

    lines.forEach((line, chordLineIndex) => {
        const parsedLine = parseChordLine(line);
        if (!parsedLine) return;

        const nextLine = lines[chordLineIndex + 1] || '';
        const hasLyricPair = classifySongLine(nextLine) === 'LYRIC';
        const lyricLineIndex = hasLyricPair ? chordLineIndex + 1 : null;
        const lyricLine = hasLyricPair ? nextLine : '';
        const tokens = getLyricWordTokens(lyricLine);
        const chordTokens = getBengaliChordTokens(line, parsedLine);
        const sourceWidth = Math.max(1, line.trimEnd().length - 1);
        const hasSourceSpacing = chordTokens.length < 2 || chordTokens.some((item, index) => (
            index > 0 && item.sourceColumn - chordTokens[index - 1].sourceColumn > 1
        ));

        if (!hasLyricPair || !tokens.length) {
            alignments.push({
                chordLineIndex,
                lyricLineIndex,
                anchors: [],
                confidence: 'CHORD_ONLY',
                source: 'bengali-source-spacing',
                sourceSpacing: hasSourceSpacing,
                renderAnchored: false
            });
            return;
        }

        const anchors = chordTokens.map(item => {
            const targetGrapheme = Math.round((item.sourceColumn / sourceWidth) * Math.max(0, getGraphemeSegments(lyricLine).length - 1));
            const token = getNearestWordForGrapheme(tokens, targetGrapheme);
            return {
                chord: item.chord,
                wordIndex: token?.wordIndex ?? null,
                graphemeIndex: token?.graphemeStart ?? null,
                anchor: token?.text || '',
                sourceColumn: item.sourceColumn
            };
        });

        const distinctWordIndexes = new Set(anchors.map(anchor => anchor.wordIndex).filter(Number.isInteger));
        const confidence = !hasSourceSpacing && anchors.length > 1
            ? 'AMBIGUOUS'
            : distinctWordIndexes.size < anchors.length && anchors.length > 1
                ? 'MEDIUM_CONFIDENCE'
                : 'HIGH_CONFIDENCE';

        alignments.push({
            chordLineIndex,
            lyricLineIndex,
            anchors,
            confidence,
            source: 'bengali-source-spacing',
            sourceSpacing: hasSourceSpacing,
            renderAnchored: confidence !== 'AMBIGUOUS'
        });
    });

    return alignments;
}

function classifySongLine(line) {
    const trimmed = line.trim();
    if (!trimmed) return 'BLANK';

    if (/^(?:\[?\s*(?:verse|chorus|bridge|intro|outro|pre-chorus|refrain|tag)(?:\s+\d+)?\s*\]?|ধূয়াঃ|ধুয়া|ধ্রুবক)\s*[:：]?$/iu.test(trimmed)) {
        return 'SECTION';
    }

    if (parseChordLine(trimmed)) return 'CHORD';
    if (/[\u0980-\u09FFA-Za-z0-9]/u.test(trimmed)) return 'LYRIC';
    return 'OTHER';
}

function hasInlineChordMarkers(line) {
    return new RegExp(`\\[${CHORD_SYMBOL_SOURCE}(?:\\(${CHORD_SYMBOL_SOURCE}\\))?\\]`, 'i').test(line);
}

function getSongPhoneticLine(song, line) {
    if (isEnglishSong(song)) return line;

    const override = SONG_PHONETIC_OVERRIDES[song?.id];
    const trimmed = line.trim();
    if (override?.lines?.[trimmed]) {
        return line.slice(0, line.indexOf(trimmed)) + override.lines[trimmed];
    }

    if (classifySongLine(line) === 'CHORD') return line;
    return convertToPhonetic(line);
}

function getSongPhonetic(song) {
    if (isEnglishSong(song)) return song?.lyrics || '';
    return song.lyrics.split('\n').map(line => getSongPhoneticLine(song, line)).join('\n');
}

function getSongPhoneticTitle(song) {
    if (isEnglishSong(song)) return song?.title || '';
    return SONG_PHONETIC_OVERRIDES[song?.id]?.title || convertToPhonetic(song.title);
}

function normalizeSongSearchTerm(value) {
    return String(value || '')
        .toLocaleLowerCase()
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/gu, '')
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim();
}

function getSongTitleVariants(song) {
    return [song?.title, ...(song?.alternateTitles || [])]
        .filter(Boolean)
        .map(normalizeSongSearchTerm);
}

const SONG_SEARCH_CACHE = new WeakMap();

function getSongSearchFields(song, includePhonetic = false) {
    let fields = SONG_SEARCH_CACHE.get(song);
    if (!fields) {
        fields = {
            titles: getSongTitleVariants(song),
            lyrics: normalizeSongSearchTerm(song.lyrics),
            category: normalizeSongSearchTerm(song.category)
        };
        SONG_SEARCH_CACHE.set(song, fields);
    }
    if (includePhonetic && fields.phoneticTitles === undefined) {
        fields.phoneticTitles = [getSongPhoneticTitle(song),
            ...(song.alternateTitles || []).map(title => getSongPhoneticLine(song, title))]
            .map(normalizeSongSearchTerm);
        fields.phoneticLyrics = normalizeSongSearchTerm(getSongPhonetic(song));
    }
    return fields;
}

function matchSongSearch(song, query) {
    const normalized = normalizeSongSearchTerm(query);
    if (!normalized) return 'all';
    const fields = getSongSearchFields(song);
    if (fields.titles.some(title => title.includes(normalized))) return 'title';
    if (fields.lyrics.includes(normalized)) return 'lyrics';
    if (fields.category.includes(normalized)) return 'category';
    if (!/[a-z]/iu.test(normalized) || isEnglishSong(song)) return null;
    const phonetic = getSongSearchFields(song, true);
    if (phonetic.phoneticTitles.some(title => title.includes(normalized))) return 'phonetic-title';
    if (phonetic.phoneticLyrics.includes(normalized)) return 'phonetic-lyrics';
    return null;
}

function isEnglishSong(song) {
    if (!song) return false;
    if (String(song.language || '').toLowerCase() === 'english') return true;
    const text = `${song.title || ''}\n${song.lyrics || ''}`;
    return /[A-Za-z]/u.test(text) && !/[\u0980-\u09FF]/u.test(text);
}

function getSongSourceCapo(song) {
    if (!song) return null;
    const value = song.sourceCapo ?? song.capo;
    return Number.isFinite(Number(value)) ? Math.max(0, Math.min(12, Number(value))) : null;
}

function songHasPhonetic(song) {
    return !isEnglishSong(song) && /[\u0980-\u09FF]/u.test(`${song?.title || ''}\n${song?.lyrics || ''}`);
}

// Service Playlist Management
async function toggleServicePlaylist(songId) {
    const index = servicePlaylist.findIndex(s => s.id === songId);

    if (index > -1) {
        servicePlaylist.splice(index, 1);
    } else {
        if (!songsDataLoaded) {
            renderSongDataLoadingState();
            try {
                await ensureSongsDataLoaded();
            } catch (error) {
                return;
            }
        }
        const song = songsDatabase.find(s => s.id === songId);
        if (!song) return;
        if (servicePlaylist.some(existing => existing.id === songId)) return;
        servicePlaylist.push(song);
    }
    
    updateServicePlaylistUI();
    renderSongList(getFilteredSongs()); // Refresh to update buttons
}

function removeFromPlaylist(songId) {
    const index = servicePlaylist.findIndex(s => s.id === songId);
    if (index > -1) {
        servicePlaylist.splice(index, 1);
        updateServicePlaylistUI();
        renderSongList(getFilteredSongs());
    }
}

function clearPlaylist() {
    if (confirm('Clear all songs from service playlist?')) {
        servicePlaylist = [];
        updateServicePlaylistUI();
        renderSongList(getFilteredSongs());
    }
}

function startPresentation() {
    if (servicePlaylist.length === 0) {
        alert('Please add songs to the service playlist first!');
        return;
    }
    
    window.currentPresentationIndex = 0;
    showPresentationMode(servicePlaylist[0]);
}

// Save playlist with prompt
function savePlaylistPrompt() {
    if (typeof checkAuthorization === 'function' && !checkAuthorization()) {
        return;
    }
    
    if (servicePlaylist.length === 0) {
        alert('Please add songs to the playlist first!');
        return;
    }
    
    const playlistName = prompt('Enter a name for this playlist (e.g., "Sunday Dec 22, 2024"):');
    if (playlistName && playlistName.trim()) {
        const songIds = servicePlaylist.map(song => song.id);
        if (typeof savePlaylistToFirebase === 'function') {
            savePlaylistToFirebase(playlistName.trim(), songIds);
        } else {
            alert('Firebase is not initialized. Please check your configuration.');
        }
    }
}

function updateServicePlaylistUI() {
    const panel = document.getElementById('servicePlaylistPanel');
    const count = document.getElementById('playlistCount');
    const list = document.getElementById('playlistSongs');
    
    count.textContent = servicePlaylist.length;
    
    if (servicePlaylist.length === 0) {
        panel.classList.remove('visible');
        list.innerHTML = '<p style="color: #999; text-align: center; padding: 20px;">No songs added yet</p>';
        return;
    }
    
    panel.classList.add('visible');
    list.innerHTML = '';
    
    servicePlaylist.forEach((song, index) => {
        const item = document.createElement('div');
        item.className = 'playlist-item';
        item.innerHTML = `
            <span class="playlist-number">${index + 1}</span>
            <span class="playlist-title" lang="${songTextLanguage(song.title)}">${escapeSongHtml(song.title)}</span>
            <button class="playlist-remove">×</button>
        `;
        item.querySelector('.playlist-remove').addEventListener('click', () => removeFromPlaylist(song.id));
        list.appendChild(item);
    });
}

function showPresentationMode(song) {
    const modal = document.getElementById('presentationModal');
    const title = document.getElementById('presentationTitle');
    const content = document.getElementById('presentationContent');
    const counter = document.getElementById('presentationCounter');

    if (!song) return;
    const lyrics = typeof song.lyrics === 'string' ? song.lyrics : '';

    title.textContent = song.title || '';
    modal.lang = 'en';
    title.lang = songTextLanguage(song.title);
    content.lang = songTextLanguage(lyrics);
    
    // Bilingual mode in presentation
    if (showBilingualMode) {
        const lines = lyrics.split('\n');
        const bilingualLines = [];
        
        lines.forEach(line => {
            const trimmed = line.trim();
            
            // Skip empty lines
            if (!trimmed) {
                bilingualLines.push('');
                return;
            }
            
            // Use the same conservative chord classifier as the Song Reader.
            const isChordLine = classifySongLine(trimmed) === 'CHORD';
            
            // If it's a chord line and chords are hidden, skip it
            if (isChordLine && !showChords) {
                return;
            }
            
            // If it's a chord line and chords are shown, display it
            if (isChordLine && showChords) {
                bilingualLines.push('<span lang="en">' + escapeSongHtml(line) + '</span>');
                return;
            }
            
            // It's a lyric line - show Bengali and phonetic
            bilingualLines.push('<span lang="' + songTextLanguage(line) + '">' + escapeSongHtml(line) + '</span>');
            const phoneticLine = getSongPhoneticLine(song, line);
            bilingualLines.push('<span lang="en" style="color: #aaa; font-size: 0.85em;">' + escapeSongHtml(phoneticLine) + '</span>'); // Phonetic
        });
        
        content.innerHTML = bilingualLines.join('<br>');
    } else {
        content.innerHTML = lyrics.split('\n').map(line =>
            '<span lang="' + songTextLanguage(line) + '">' + escapeSongHtml(line) + '</span>'
        ).join('<br>');
    }
    
    counter.textContent = `${window.currentPresentationIndex + 1} / ${servicePlaylist.length}`;
    
    modal.style.display = 'flex';
    
    // Lock body scroll when presentation modal opens
    document.body.style.overflow = 'hidden';
    trapModalFocus(modal);
}

function nextSong() {
    if (window.currentPresentationIndex < servicePlaylist.length - 1) {
        window.currentPresentationIndex++;
        showPresentationMode(servicePlaylist[window.currentPresentationIndex]);
    }
}

function previousSong() {
    if (window.currentPresentationIndex > 0) {
        window.currentPresentationIndex--;
        showPresentationMode(servicePlaylist[window.currentPresentationIndex]);
    }
}

function exitPresentation() {
    const modal = document.getElementById('presentationModal');
    modal.style.display = 'none';
    
    // Restore body scroll
    document.body.style.overflow = '';
    releaseModalFocus(modal);
    
    // Reset presentation state
    window.currentPresentationIndex = 0;
}

// Initialize app
document.addEventListener('DOMContentLoaded', () => {
    if (!document.getElementById('songList')) return;
    // CRITICAL: Ensure all modals are closed on page load
    const songModal = document.getElementById('songModal');
    const presentationModal = document.getElementById('presentationModal');
    const copyrightModal = document.getElementById('copyrightModal');
    
    if (songModal) songModal.style.display = 'none';
    if (presentationModal) presentationModal.style.display = 'none';
    if (copyrightModal) copyrightModal.style.display = 'none';
    
    // CRITICAL: Reset all global UI states
    document.body.style.overflow = '';
    document.body.classList.remove('menu-open');
    window.currentSong = null;
    window.currentPresentationIndex = 0;
    
    // Setup copy protection first
    setupCopyProtection();
    
    // Initialize Firebase first
    if (typeof initializeFirebase === 'function') {
        initializeFirebase();
    }
    
    renderAlphabetIndex();
    renderSongList(getFilteredSongs());
    setupEventListeners();
    setupFilterTabs();
    updateServicePlaylistUI();

    const requestedSongId = Number(new URLSearchParams(window.location.search).get('song'));
    if (Number.isInteger(requestedSongId) && requestedSongId > 0) {
        renderSongDataLoadingState('Loading requested song…');
        ensureSongsDataLoaded().then(() => {
            const requestedSong = songsDatabase.find(song => song.id === requestedSongId);
            if (requestedSong) openSong(requestedSong);
        }).catch(() => {
            // The normal catalog remains usable if a deep-linked song cannot load.
            renderSongList(getFilteredSongs());
        });
    }
});

// Check if song has chords
function hasChords(song) {
    return Boolean(song?.lyrics?.split('\n').some(line => (
        classifySongLine(line) === 'CHORD' || hasInlineChordMarkers(line)
    )));
}

// Get filtered songs based on current category and language filters.
function getFilteredSongs() {
    let filteredSongs = songsDatabase;

    if (currentFilter === 'chords') {
        filteredSongs = songsDatabase.filter(song => hasChords(song));
    } else if (currentFilter === 'christmas') {
        filteredSongs = songsDatabase.filter(song => {
            const lyrics = (song.lyrics || '').toLowerCase();
            return lyrics.includes('বড়দিন') || lyrics.includes('গোশালা') || lyrics.includes('গোয়াল ঘর') || 
                   lyrics.includes('বৈথলেহম') || lyrics.includes('বেথেল') || 
                   (lyrics.includes('রাখাল') && lyrics.includes('মেষ')) ||
                   (lyrics.includes('স্বর্গদূত') && lyrics.includes('রাখাল')) ||
                   lyrics.includes('যাবপাত্র') || lyrics.includes('christmas');
        });
    } else if (currentFilter === 'easter') {
        filteredSongs = songsDatabase.filter(song => {
            const lyrics = (song.lyrics || '').toLowerCase();
            return lyrics.includes('পুনরুত্থান') || lyrics.includes('easter') ||
                   (lyrics.includes('ক্রুশ') && lyrics.includes('জয়')) ||
                   (lyrics.includes('মৃত্যু') && lyrics.includes('জয়'));
        });
    } else if (currentFilter === 'goodfriday') {
        filteredSongs = songsDatabase.filter(song => {
            const lyrics = (song.lyrics || '').toLowerCase();
            return lyrics.includes('ক্রুশ') || lyrics.includes('good friday') || 
                   lyrics.includes('গুড ফ্রাইডে') || lyrics.includes('মহাশুক্রবার') ||
                   lyrics.includes('ক্রুশারোপণ') || lyrics.includes('গলগথা');
        });
    } else if (currentFilter === 'communion') {
        filteredSongs = songsDatabase.filter(song => {
            const lyrics = (song.lyrics || '').toLowerCase();
            return lyrics.includes('প্রভুভোজ') || lyrics.includes('holy communion') ||
                   lyrics.includes('সাক্রামেন্ট') || 
                   (lyrics.includes('রুটি') && lyrics.includes('দ্রাক্ষারস'));
        });
    } else if (currentFilter === 'newyear') {
        filteredSongs = songsDatabase.filter(song => {
            const lyrics = (song.lyrics || '').toLowerCase();
            return lyrics.includes('নববর্ষ') || lyrics.includes('নতুন বছর') ||
                   lyrics.includes('new year') || lyrics.includes('নব বৎসর');
        });
    }

    if (currentLanguageFilter === 'bangla') {
        filteredSongs = filteredSongs.filter(song => /[\u0980-\u09FF]/.test(`${song.title} ${song.lyrics}`));
    } else if (currentLanguageFilter === 'english') {
        filteredSongs = filteredSongs.filter(song => /[A-Za-z]/.test(`${song.title} ${song.lyrics}`) && !/[\u0980-\u09FF]/.test(`${song.title} ${song.lyrics}`));
    }

    return filteredSongs;
}

function setSongbookLanguageFilter(language) {
    currentLanguageFilter = ['all', 'bangla', 'english'].includes(language) ? language : 'all';
}

// Setup filter tabs
function setupFilterTabs() {
    const allSongsTab = document.getElementById('allSongsTab');
    const chordsOnlyTab = document.getElementById('chordsOnlyTab');
    const bilingualTab = document.getElementById('bilingualTab');
    const christmasTab = document.getElementById('christmasTab');
    const easterTab = document.getElementById('easterTab');
    const goodFridayTab = document.getElementById('goodFridayTab');
    const communionTab = document.getElementById('communionTab');
    const newYearTab = document.getElementById('newYearTab');
    
    const allTabs = [allSongsTab, chordsOnlyTab, bilingualTab, christmasTab, easterTab, goodFridayTab, communionTab, newYearTab];
    
    async function setActiveTab(activeTab, requiresLyrics = false) {
        allTabs.forEach(tab => {
            if (tab) {
                tab.classList.remove('active');
                tab.setAttribute('aria-selected', 'false');
            }
        });
        if (activeTab) {
            activeTab.classList.add('active');
            activeTab.setAttribute('aria-selected', 'true');
        }
        document.getElementById('searchInput').value = '';

        if (requiresLyrics && !songsDataLoaded) {
            renderSongDataLoadingState();
            try {
                await ensureSongsDataLoaded();
            } catch (error) {
                return;
            }
        }

        renderAlphabetIndex();
        renderSongList(getFilteredSongs());
    }
    
    allSongsTab.addEventListener('click', () => {
        currentFilter = 'all';
        showBilingualMode = false;
        setActiveTab(allSongsTab);
    });
    
    chordsOnlyTab.addEventListener('click', () => {
        currentFilter = 'chords';
        showBilingualMode = false;
        setActiveTab(chordsOnlyTab, true);
    });
    
    bilingualTab.addEventListener('click', () => {
        currentFilter = 'all';
        showBilingualMode = true;
        setActiveTab(bilingualTab);
    });
    
    christmasTab && christmasTab.addEventListener('click', () => {
        currentFilter = 'christmas';
        showBilingualMode = false;
        setActiveTab(christmasTab, true);
    });
    
    easterTab && easterTab.addEventListener('click', () => {
        currentFilter = 'easter';
        showBilingualMode = false;
        setActiveTab(easterTab, true);
    });
    
    goodFridayTab && goodFridayTab.addEventListener('click', () => {
        currentFilter = 'goodfriday';
        showBilingualMode = false;
        setActiveTab(goodFridayTab, true);
    });
    
    communionTab && communionTab.addEventListener('click', () => {
        currentFilter = 'communion';
        showBilingualMode = false;
        setActiveTab(communionTab, true);
    });
    
    newYearTab && newYearTab.addEventListener('click', () => {
        currentFilter = 'newyear';
        showBilingualMode = false;
        setActiveTab(newYearTab, true);
    });
}

// Render alphabet index
function renderAlphabetIndex() {
    const alphabetIndex = document.getElementById('alphabetIndex');
    alphabetIndex.innerHTML = '';
    
    // Get songs based on current filter
    const baseSongs = getFilteredSongs();
    
    // Get unique first characters from filtered songs
    const firstChars = [...new Set(baseSongs.map(song => song.title.charAt(0)))].sort();
    
    // Add "All" button
    const allBtn = document.createElement('button');
    allBtn.className = 'alphabet-btn active';
    allBtn.textContent = 'সব';
    allBtn.lang = 'bn';
    allBtn.onclick = () => {
        document.querySelectorAll('.alphabet-btn').forEach(btn => btn.classList.remove('active'));
        allBtn.classList.add('active');
        renderSongList(baseSongs);
        document.getElementById('searchInput').value = '';
    };
    alphabetIndex.appendChild(allBtn);
    
    // Add character buttons
    firstChars.forEach(char => {
        const btn = document.createElement('button');
        btn.className = 'alphabet-btn';
        btn.textContent = char;
        btn.lang = songTextLanguage(char);
        btn.onclick = () => {
            document.querySelectorAll('.alphabet-btn').forEach(btn => btn.classList.remove('active'));
            btn.classList.add('active');
            const filtered = baseSongs.filter(song => song.title.startsWith(char));
            renderSongList(filtered);
            document.getElementById('searchInput').value = '';
        };
        alphabetIndex.appendChild(btn);
    });
}

// Render song cards
function renderSongList(songs) {
    const songList = document.getElementById('songList');
    songList.innerHTML = '';
    
    // Announce result count to screen readers
    const announcer = document.getElementById('songResultsAnnouncer');
    if (announcer) {
        announcer.textContent = songs.length === 0 ? 'No songs found' : `${songs.length} songs found`;
    }
    
    if (songs.length === 0) {
        songList.innerHTML = '<p style="color: white; text-align: center; grid-column: 1/-1;">No songs found</p>';
        return;
    }
    
    songs.forEach(song => {
        const card = document.createElement('div');
        card.className = 'song-card songbook-v18__song-card';
        card.dataset.songId = String(song.id);
        card.setAttribute('role', 'button');
        card.setAttribute('tabindex', '0');
        card.setAttribute('aria-label', `Open song: ${song.title}`);
        const isInPlaylist = servicePlaylist.some(s => s.id === song.id);
        const title = document.createElement('h3');
        title.textContent = song.title;
        title.lang = songTextLanguage(song.title);
        const category = document.createElement('p');
        category.textContent = song.category || 'Worship';
        category.lang = songTextLanguage(song.category);
        const addButton = document.createElement('button');
        addButton.type = 'button';
        addButton.className = `add-to-service-btn ${isInPlaylist ? 'in-playlist' : ''}`;
        addButton.textContent = isInPlaylist ? '✓ Added' : '+ Add to Service';
        addButton.addEventListener('click', (event) => {
            event.stopPropagation();
            toggleServicePlaylist(song.id);
        });
        card.append(title, category, addButton);
        card.onclick = () => openSong(song);
        card.onkeydown = (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                openSong(song);
            }
        };
        songList.appendChild(card);
    });
}

// Focus Trap Helper for Accessible Modals
let songbookLastFocusedElement = null;

function trapModalFocus(modalElement) {
    if (!modalElement) return;
    songbookLastFocusedElement = document.activeElement;

    const focusableSelectors = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';
    const focusables = Array.from(modalElement.querySelectorAll(focusableSelectors)).filter(
        el => !el.disabled && el.offsetParent !== null
    );

    const dialogTarget = modalElement.id === 'songModal'
        ? modalElement.querySelector('.songbook-v18__reader-dialog')
        : null;
    if (dialogTarget) {
        setTimeout(() => dialogTarget.focus({ preventScroll: true }), 40);
    } else if (focusables.length > 0) {
        setTimeout(() => focusables[0].focus(), 60);
    }

    const keyHandler = (e) => {
        if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            if (modalElement.id === 'songModal') handleSongModalEscape();
            else if (modalElement.id === 'presentationModal') exitPresentation();
            else if (modalElement.id === 'copyrightModal') closeCopyrightModal();
            return;
        }

        if (e.key === 'Tab') {
            const currentFocusables = Array.from(modalElement.querySelectorAll(focusableSelectors)).filter(
                el => !el.disabled && el.offsetParent !== null
            );
            if (!currentFocusables.length) return;

            const firstEl = currentFocusables[0];
            const lastEl = currentFocusables[currentFocusables.length - 1];

            if (e.shiftKey && document.activeElement === firstEl) {
                e.preventDefault();
                lastEl.focus();
            } else if (!e.shiftKey && document.activeElement === lastEl) {
                e.preventDefault();
                firstEl.focus();
            }
        }
    };

    modalElement._focusKeyHandler = keyHandler;
    modalElement.addEventListener('keydown', keyHandler);
}

function releaseModalFocus(modalElement) {
    if (modalElement && modalElement._focusKeyHandler) {
        modalElement.removeEventListener('keydown', modalElement._focusKeyHandler);
        delete modalElement._focusKeyHandler;
    }
    if (songbookLastFocusedElement && typeof songbookLastFocusedElement.focus === 'function') {
        songbookLastFocusedElement.focus();
    }
}

function handleSongModalEscape() {
    if (readerMoreMenuOpen) {
        setReaderMoreMenuOpen(false);
        document.getElementById('readerMoreBtn')?.focus();
        return;
    }
    if (readerFocusMode) {
        setReaderFocusMode(false);
        document.getElementById('readerFocusBtn')?.focus();
        return;
    }
    closeSongModal();
}

function showReaderToast(message, tone = 'success', durationMs = 2200) {
    const toast = document.getElementById('readerToast');
    if (!toast) return;
    if (readerToastTimer) clearTimeout(readerToastTimer);
    toast.textContent = message;
    toast.dataset.tone = tone;
    toast.hidden = false;
    readerToastTimer = setTimeout(() => {
        toast.hidden = true;
        readerToastTimer = null;
    }, durationMs);
}

function hideReaderToast() {
    if (readerToastTimer) {
        clearTimeout(readerToastTimer);
        readerToastTimer = null;
    }
    const toast = document.getElementById('readerToast');
    if (toast) toast.hidden = true;
}

function setReaderMoreMenuOpen(open) {
    readerMoreMenuOpen = Boolean(open);
    const menu = document.getElementById('readerMoreMenu');
    const button = document.getElementById('readerMoreBtn');
    if (menu) menu.hidden = !readerMoreMenuOpen;
    if (button) button.setAttribute('aria-expanded', String(readerMoreMenuOpen));
}

function setReaderFocusMode(active, { preserveScroll = true } = {}) {
    const modal = document.getElementById('songModal');
    const content = document.getElementById('songContent');
    const focusBtn = document.getElementById('readerFocusBtn');
    const savedScrollTop = preserveScroll && content ? content.scrollTop : 0;

    readerFocusMode = Boolean(active);
    if (readerFocusMode) setReaderMoreMenuOpen(false);

    if (modal) {
        modal.classList.toggle('is-focus-mode', readerFocusMode);
        modal.dataset.focusMode = String(readerFocusMode);
    }
    if (focusBtn) {
        focusBtn.setAttribute('aria-pressed', String(readerFocusMode));
        focusBtn.setAttribute('aria-label', readerFocusMode ? 'Exit focus mode' : 'Enter focus mode');
        focusBtn.title = readerFocusMode ? 'Exit focus mode' : 'Focus mode';
    }
    if (preserveScroll && content) {
        requestAnimationFrame(() => { content.scrollTop = savedScrollTop; });
    }
}

function setReaderTheme(theme) {
    const normalized = ['site', 'light', 'dark'].includes(theme) ? theme : 'site';
    readerPrefs.readerTheme = normalized;
    const modal = document.getElementById('songModal');
    if (modal) modal.dataset.readerTheme = normalized;
    document.querySelectorAll('[data-reader-theme-opt]').forEach(btn => {
        const isActive = btn.dataset.readerThemeOpt === normalized;
        btn.classList.toggle('is-active', isActive);
        btn.setAttribute('aria-pressed', String(isActive));
    });
    saveReaderPrefs();
}

function setReaderColumns(columns) {
    const normalized = Number(columns) === 2 ? 2 : 1;
    readerPrefs.columns = normalized;
    const modal = document.getElementById('songModal');
    if (modal) modal.dataset.readerColumns = String(normalized);
    document.querySelectorAll('[data-reader-cols-opt]').forEach(btn => {
        const isActive = Number(btn.dataset.readerColsOpt) === normalized;
        btn.classList.toggle('is-active', isActive);
        btn.setAttribute('aria-pressed', String(isActive));
    });
    saveReaderPrefs();
    if (readerPrefs.autoFit && window.currentSong) applyReaderAutoFit();
}

function hasWakeLockSupport() {
    return typeof navigator !== 'undefined'
        && Boolean(navigator.wakeLock)
        && typeof navigator.wakeLock.request === 'function';
}

function syncWakeLockUI() {
    const toggle = document.getElementById('readerWakeLockToggle');
    const note = document.getElementById('readerWakeLockNote');
    if (!toggle) return;
    const supported = hasWakeLockSupport();
    toggle.disabled = !supported;
    if (!supported) {
        toggle.setAttribute('aria-checked', 'false');
        toggle.classList.remove('is-on');
        toggle.textContent = 'OFF';
        if (note) note.textContent = 'Not supported in this browser';
        return;
    }
    const enabled = Boolean(readerPrefs.keepAwake);
    toggle.setAttribute('aria-checked', String(enabled));
    toggle.classList.toggle('is-on', enabled);
    toggle.textContent = enabled ? 'ON' : 'OFF';
    if (note) {
        note.textContent = enabled && readerWakeLockSentinel
            ? 'Screen awake while reader is open'
            : 'Prevents dimming while reading';
    }
}

async function requestReaderWakeLock() {
    if (!hasWakeLockSupport() || !readerPrefs.keepAwake) {
        syncWakeLockUI();
        return false;
    }
    if (readerWakeLockSentinel && !readerWakeLockSentinel.released) {
        syncWakeLockUI();
        return true;
    }
    try {
        const sentinel = await navigator.wakeLock.request('screen');
        readerWakeLockSentinel = sentinel;
        sentinel.addEventListener?.('release', () => {
            if (readerWakeLockSentinel === sentinel) readerWakeLockSentinel = null;
            syncWakeLockUI();
        });
        syncWakeLockUI();
        return true;
    } catch {
        readerWakeLockSentinel = null;
        readerPrefs.keepAwake = false;
        saveReaderPrefs();
        syncWakeLockUI();
        return false;
    }
}

async function releaseReaderWakeLock() {
    const sentinel = readerWakeLockSentinel;
    readerWakeLockSentinel = null;
    if (sentinel && typeof sentinel.release === 'function') {
        try {
            await sentinel.release();
        } catch {
            // Ignore release errors when browser already released wake lock.
        }
    }
    syncWakeLockUI();
}

function syncAutoScrollUI() {
    const toggle = document.getElementById('readerAutoScrollToggle');
    const speedSelect = document.getElementById('readerAutoScrollSpeed');
    const bar = document.getElementById('readerAutoScrollBar');
    const pauseBtn = document.getElementById('readerAutoScrollPauseBtn');

    if (toggle) {
        toggle.setAttribute('aria-checked', String(readerAutoScrollActive));
        toggle.classList.toggle('is-on', readerAutoScrollActive);
        toggle.textContent = readerAutoScrollActive ? 'ON' : 'OFF';
    }
    if (speedSelect) speedSelect.value = String(readerPrefs.autoScrollSpeed);
    if (bar) bar.hidden = !readerAutoScrollActive;
    if (pauseBtn) {
        pauseBtn.textContent = readerAutoScrollPaused ? '▶ Resume' : '⏸ Pause';
        pauseBtn.setAttribute('aria-label', readerAutoScrollPaused ? 'Resume auto-scroll' : 'Pause auto-scroll');
    }
}

function stepReaderAutoScroll(timestamp) {
    if (!readerAutoScrollActive) {
        readerAutoScrollRaf = null;
        return;
    }
    const content = document.getElementById('songContent');
    if (!content) {
        stopReaderAutoScroll();
        return;
    }
    if (!readerAutoScrollPaused) {
        const dt = readerAutoScrollLastTs ? Math.min(0.1, (timestamp - readerAutoScrollLastTs) / 1000) : 0;
        const speedPxPerSec = { 1: 18, 2: 32, 3: 54 }[readerPrefs.autoScrollSpeed] || 32;
        readerAutoScrollCarry += dt * speedPxPerSec;
        const wholePx = Math.floor(readerAutoScrollCarry);
        if (wholePx >= 1) {
            readerAutoScrollCarry -= wholePx;
            const maxScroll = Math.max(0, content.scrollHeight - content.clientHeight);
            if (content.scrollTop >= maxScroll - 1) {
                stopReaderAutoScroll();
                return;
            }
            content.scrollTop = Math.min(maxScroll, content.scrollTop + wholePx);
        }
    }
    readerAutoScrollLastTs = timestamp;
    readerAutoScrollRaf = requestAnimationFrame(stepReaderAutoScroll);
}

function startReaderAutoScroll() {
    const content = document.getElementById('songContent');
    if (!content) return;
    readerAutoScrollActive = true;
    readerAutoScrollPaused = false;
    readerAutoScrollLastTs = 0;
    readerAutoScrollCarry = 0;
    syncAutoScrollUI();
    if (readerAutoScrollRaf) cancelAnimationFrame(readerAutoScrollRaf);
    readerAutoScrollRaf = requestAnimationFrame(stepReaderAutoScroll);
}

function stopReaderAutoScroll() {
    readerAutoScrollActive = false;
    readerAutoScrollPaused = false;
    readerAutoScrollLastTs = 0;
    readerAutoScrollCarry = 0;
    if (readerAutoScrollRaf) {
        cancelAnimationFrame(readerAutoScrollRaf);
        readerAutoScrollRaf = null;
    }
    syncAutoScrollUI();
}

function applyReaderAutoFit() {
    const content = document.getElementById('songContent');
    const song = window.currentSong;
    if (!content || !song || !readerPrefs.autoFit) return;

    const minAccessibleSize = 15;
    const maxFitSize = 20;
    const availableWidth = Math.max(240, content.clientWidth - 28);
    const effectiveCols = readerPrefs.columns === 2 && typeof window !== 'undefined' && window.innerWidth >= 768 ? 2 : 1;
    const columnWidth = effectiveCols === 2 ? Math.max(220, (availableWidth - 40) / 2) : availableWidth;
    const lines = (showPhonetic ? getSongPhonetic(song) : song.lyrics)
        .split('\n')
        .filter(line => {
            const type = classifySongLine(line);
            return type === 'LYRIC';
        });
    const longestChars = lines.reduce((max, line) => Math.max(max, Array.from(line.trim()).length), 0);
    let fitted = 17;
    if (longestChars > 0) {
        const estimatedCharWidthRatio = showPhonetic || isEnglishSong(song) ? 0.56 : 0.64;
        const idealSize = Math.floor(columnWidth / (longestChars * estimatedCharWidthRatio));
        fitted = Math.max(minAccessibleSize, Math.min(maxFitSize, idealSize));
    }
    currentFontSize = fitted;
    content.style.setProperty('--reader-font-size', `${currentFontSize}px`);
    updateFontButtonsState();
}

function syncMoreSettingsUI() {
    setReaderTheme(readerPrefs.readerTheme);
    setReaderColumns(readerPrefs.columns);

    const autoFitBtn = document.getElementById('readerAutoFitToggle');
    if (autoFitBtn) {
        autoFitBtn.setAttribute('aria-checked', String(readerPrefs.autoFit));
        autoFitBtn.classList.toggle('is-on', readerPrefs.autoFit);
        autoFitBtn.textContent = readerPrefs.autoFit ? 'ON' : 'OFF';
    }

    const rememberBtn = document.getElementById('readerRememberPrefsToggle');
    if (rememberBtn) {
        rememberBtn.setAttribute('aria-checked', String(readerPrefs.rememberPrefs));
        rememberBtn.classList.toggle('is-on', readerPrefs.rememberPrefs);
        rememberBtn.textContent = readerPrefs.rememberPrefs ? 'ON' : 'OFF';
    }

    syncWakeLockUI();
    syncAutoScrollUI();
}

function resetReaderPreferences() {
    try {
        if (typeof localStorage !== 'undefined') localStorage.removeItem(SSR_PREFS_KEY);
    } catch {
        // Ignore storage restrictions.
    }
    readerPrefs = { ...SSR_DEFAULT_PREFS };
    currentFontSize = SSR_DEFAULT_PREFS.fontSize;
    showChords = SSR_DEFAULT_PREFS.showChords;
    showPhonetic = SSR_DEFAULT_PREFS.showPhonetic;
    currentTranspose = 0;
    currentCapo = getSongSourceCapo(window.currentSong) ?? 0;
    stopReaderAutoScroll();
    releaseReaderWakeLock();
    syncMoreSettingsUI();
    updateReaderControls();
    if (window.currentSong) renderSongContent(window.currentSong.lyrics);
    showReaderToast('Reader preferences reset');
}

function updateCopyButtonAuthState() {
    const copyBtn = document.getElementById('readerCopyBtn');
    if (!copyBtn) return;
    const allowed = Boolean(isAuthorizedUser);
    copyBtn.hidden = !allowed;
    copyBtn.disabled = !allowed;
    if (allowed) {
        copyBtn.removeAttribute('aria-hidden');
    } else {
        copyBtn.setAttribute('aria-hidden', 'true');
        delete copyBtn.dataset.copyState;
    }
}

function formatInlineChordsForCopy(line) {
    const inlineChordPattern = new RegExp(`\\[(${CHORD_SYMBOL_SOURCE}(?:\\(${CHORD_SYMBOL_SOURCE}\\))?)\\]`, 'gi');
    return line.replace(inlineChordPattern, (_, chord) => (
        showChords ? `[${getCapoAdjustedChord(chord)}]` : ''
    ));
}

function buildFormattedSongCopyText(song = window.currentSong) {
    if (!song || typeof song.lyrics !== 'string') return '';
    const isPhoneticView = showPhonetic && songHasPhonetic(song);
    const titleText = isPhoneticView ? getSongPhoneticTitle(song) : song.title;
    const originalLines = song.lyrics.split('\n');
    const displayLines = isPhoneticView ? getSongPhonetic(song).split('\n') : originalLines;

    const headerLines = [String(titleText || '').trim()];
    const soundingKey = getCurrentSoundingKey(song);
    if (showChords && hasChords(song) && soundingKey) {
        const capoNote = currentCapo > 0
            ? ` (Capo ${currentCapo}, Play in ${getPlayingKey(song, currentCapo)})`
            : '';
        headerLines.push(`Key: ${soundingKey}${capoNote}`);
    }

    const bodyLines = [];
    let lastWasBlank = true;
    originalLines.forEach((originalLine, index) => {
        const type = classifySongLine(originalLine);
        if (type === 'CHORD') {
            if (!showChords) return;
            bodyLines.push(getCapoAdjustedChordLine(originalLine));
            lastWasBlank = false;
            return;
        }
        if (type === 'BLANK') {
            if (!lastWasBlank) {
                bodyLines.push('');
                lastWasBlank = true;
            }
            return;
        }
        const rawLine = displayLines[index] ?? originalLine;
        const formatted = formatInlineChordsForCopy(rawLine).replace(/\s+$/u, '');
        if (!formatted && !rawLine.trim()) return;
        bodyLines.push(formatted);
        lastWasBlank = false;
    });

    while (bodyLines.length && bodyLines[bodyLines.length - 1] === '') bodyLines.pop();
    return `${headerLines.join('\n')}\n\n${bodyLines.join('\n')}`;
}

async function copyCurrentSong() {
    // Enforce authorization strictly at the action boundary, never via UI hiding alone.
    if (!isAuthorizedUser) {
        showCopyrightModal();
        return false;
    }
    const song = window.currentSong;
    if (!song) return false;

    const text = buildFormattedSongCopyText(song);
    if (!text) return false;

    let copied = false;
    try {
        if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            await navigator.clipboard.writeText(text);
            copied = true;
        }
    } catch {
        copied = false;
    }

    if (!copied && typeof document !== 'undefined' && isAuthorizedUser) {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        textarea.style.pointerEvents = 'none';
        document.body.appendChild(textarea);
        try {
            textarea.select();
            copied = Boolean(document.execCommand && document.execCommand('copy'));
        } catch {
            copied = false;
        } finally {
            textarea.remove();
        }
    }

    const copyBtn = document.getElementById('readerCopyBtn');
    if (copied) {
        if (readerCopyResetTimer) clearTimeout(readerCopyResetTimer);
        if (copyBtn) copyBtn.dataset.copyState = 'copied';
        showReaderToast('Copied!', 'success', 2200);
        readerCopyResetTimer = setTimeout(() => {
            if (copyBtn) delete copyBtn.dataset.copyState;
            readerCopyResetTimer = null;
        }, 2200);
        return true;
    }

    showReaderToast('Unable to copy. Please try again.', 'error', 2600);
    return false;
}

// Open song modal
async function openSong(song) {
    if (!song || typeof song.lyrics !== 'string') {
        renderSongDataLoadingState();
        try {
            await ensureSongsDataLoaded();
        } catch (error) {
            return;
        }
        song = songsDatabase.find(candidate => candidate.id === song?.id);
        if (!song) return;
    }

    const modal = document.getElementById('songModal');
    const title = document.getElementById('songTitle');
    if (!modal || !title || !song) return;

    readerPrefs = loadReaderPrefs();
    title.textContent = song.title;
    modal.lang = 'en';
    title.lang = songTextLanguage(song.title);
    currentTranspose = 0;
    currentCapo = getSongSourceCapo(song) ?? 0;
    currentFontSize = readerPrefs.rememberPrefs ? readerPrefs.fontSize : SSR_DEFAULT_PREFS.fontSize;
    showChords = readerPrefs.rememberPrefs ? readerPrefs.showChords : SSR_DEFAULT_PREFS.showChords;
    showPhonetic = (readerPrefs.rememberPrefs ? readerPrefs.showPhonetic : false) && songHasPhonetic(song);

    stopReaderAutoScroll();
    setReaderMoreMenuOpen(false);
    setReaderFocusMode(false, { preserveScroll: false });
    hideReaderToast();

    const phoneticTitle = document.getElementById('songPhoneticTitle');
    if (phoneticTitle) {
        const hasPhonetic = songHasPhonetic(song);
        phoneticTitle.textContent = hasPhonetic ? getSongPhoneticTitle(song) : '';
        phoneticTitle.lang = 'en';
        phoneticTitle.hidden = !(showPhonetic && hasPhonetic);
    }

    const advancedControls = document.getElementById('advancedControls');
    const toggleAdvancedBtn = document.getElementById('toggleAdvanced');
    if (advancedControls && toggleAdvancedBtn) {
        advancedControls.hidden = true;
        advancedControls.setAttribute('aria-hidden', 'true');
        toggleAdvancedBtn.hidden = true;
    }

    window.currentSong = song;
    syncMoreSettingsUI();
    updateCopyButtonAuthState();
    updateReaderControls();
    modal.style.display = 'flex';
    modal.setAttribute('aria-hidden', 'false');
    renderSongContent(song.lyrics);

    const content = document.getElementById('songContent');
    if (content) content.scrollTop = 0;
    if (readerPrefs.autoFit) {
        requestAnimationFrame(() => applyReaderAutoFit());
    }
    if (readerPrefs.keepAwake) {
        requestReaderWakeLock();
    }

    document.body.style.overflow = 'hidden';
    trapModalFocus(modal);
}

// Centralized cleanup function to restore UI state
function closeSongModal() {
    const modal = document.getElementById('songModal');
    if (!modal) return;
    stopReaderAutoScroll();
    releaseReaderWakeLock();
    setReaderMoreMenuOpen(false);
    setReaderFocusMode(false, { preserveScroll: false });
    hideReaderToast();
    if (readerCopyResetTimer) {
        clearTimeout(readerCopyResetTimer);
        readerCopyResetTimer = null;
    }
    const copyBtn = document.getElementById('readerCopyBtn');
    if (copyBtn) delete copyBtn.dataset.copyState;
    modal.style.display = 'none';
    modal.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
    releaseModalFocus(modal);
    window.currentSong = null;
}

function updateFontButtonsState() {
    const dec = document.getElementById('decreaseFontSize');
    const inc = document.getElementById('increaseFontSize');
    if (dec) dec.disabled = currentFontSize <= 14;
    if (inc) inc.disabled = currentFontSize >= 28;
}

function updateReaderLanguageControls() {
    const banglaButton = document.getElementById('showBangla');
    const phoneticButton = document.getElementById('togglePhonetic');
    const languageGroup = document.querySelector('.songbook-v18__reader-language-group');
    const phoneticTitle = document.getElementById('songPhoneticTitle');
    const hasPhonetic = songHasPhonetic(window.currentSong);
    const isEnglish = isEnglishSong(window.currentSong);

    if (languageGroup) languageGroup.hidden = isEnglish || !hasPhonetic;
    if (isEnglish || !hasPhonetic) showPhonetic = false;

    if (phoneticTitle) {
        phoneticTitle.hidden = !(showPhonetic && hasPhonetic);
    }

    if (banglaButton) {
        banglaButton.classList.toggle('is-active', !showPhonetic);
        banglaButton.setAttribute('aria-pressed', String(!showPhonetic));
    }

    if (phoneticButton) {
        phoneticButton.disabled = !hasPhonetic;
        phoneticButton.classList.toggle('is-active', showPhonetic && hasPhonetic);
        phoneticButton.setAttribute('aria-pressed', String(showPhonetic && hasPhonetic));
        phoneticButton.setAttribute('aria-disabled', String(!hasPhonetic));
    }
}

function updateReaderControls() {
    updateReaderLanguageControls();
    updateCopyButtonAuthState();

    const song = window.currentSong;
    const songHasChords = hasChords(song);
    const chordsButton = document.getElementById('toggleChords');
    if (chordsButton) {
        const value = chordsButton.querySelector('.songbook-v18__reader-control-value');
        if (value) value.textContent = songHasChords ? (showChords ? 'ON' : 'OFF') : 'NONE';
        chordsButton.dataset.chordsAvailable = String(songHasChords);
        chordsButton.setAttribute('aria-pressed', String(showChords));
        chordsButton.setAttribute('aria-label', songHasChords
            ? (showChords ? 'Hide chords' : 'Show chords')
            : 'No chords available for this song');
        chordsButton.title = songHasChords
            ? (showChords ? 'Hide chords' : 'Show chords')
            : 'No chords available for this song';
        chordsButton.classList.toggle('is-active', showChords && songHasChords);
    }

    const baseKey = getSongBaseKey(song);
    const soundingKey = getCurrentSoundingKey(song);
    const hasTranspose = Boolean(song && songHasChords && baseKey && soundingKey);
    const transposeGroup = document.getElementById('readerTransposeGroup');
    if (transposeGroup) transposeGroup.hidden = !hasTranspose;

    const toolbar = document.getElementById('readerToolbar');
    if (toolbar) toolbar.classList.toggle('ssr-toolbar--compact-single', !hasTranspose);

    const keyLabel = document.getElementById('transposeKey');
    if (keyLabel) {
        const capoSuffix = currentCapo > 0 ? ` · C${currentCapo}` : '';
        keyLabel.textContent = soundingKey ? `Key: ${soundingKey}${capoSuffix}` : 'Key: —';
        const isTransposed = currentTranspose !== 0;
        keyLabel.dataset.transposed = String(isTransposed);
        keyLabel.title = isTransposed
            ? `Original key: ${baseKey} (${currentTranspose > 0 ? '+' : ''}${currentTranspose})`
            : (baseKey ? `Original key: ${baseKey}` : '');
    }

    const resetBtn = document.getElementById('transposeReset');
    if (resetBtn) {
        resetBtn.disabled = !hasTranspose || currentTranspose === 0;
    }

    const content = document.getElementById('songContent');
    if (content) content.style.setProperty('--reader-font-size', `${currentFontSize}px`);
    updateFontButtonsState();
    updateCapoControls();
}

function setReaderLanguage(language) {
    if (language === 'phonetic' && !songHasPhonetic(window.currentSong)) return;
    showPhonetic = language === 'phonetic';
    readerPrefs.showPhonetic = showPhonetic;
    saveReaderPrefs();
    updateReaderControls();
    if (window.currentSong) {
        renderSongContent(window.currentSong.lyrics);
        if (readerPrefs.autoFit) applyReaderAutoFit();
    }
}

function getSongBaseKey(song) {
    if (!song) return null;
    const firstChordLine = song.lyrics.split('\n').map(parseChordLine).find(Boolean);
    const firstSymbol = firstChordLine?.parts?.[0]?.symbols?.[0];
    return firstSymbol?.match(/^([A-G](?:#|b)?)/i)?.[1] || null;
}

function getCurrentSoundingKey(song = window.currentSong) {
    const baseKey = getSongBaseKey(song);
    return baseKey ? transposeChordSymbol(baseKey, currentTranspose) : null;
}

function getPlayingKey(song = window.currentSong, capo = currentCapo) {
    const soundingKey = getCurrentSoundingKey(song);
    return soundingKey ? transposeChordSymbol(soundingKey, -capo) : null;
}

function getCapoAdjustedChord(chord, capo = currentCapo) {
    return transposeChord(chord, currentTranspose - capo);
}

function getCapoAdjustedChordLine(line, capo = currentCapo) {
    return transposeChordLine(line, currentTranspose - capo);
}

function getCapoOptions() {
    return Array.from({ length: 13 }, (_, capo) => capo);
}

function getSuggestedCapos(song = window.currentSong, steps = currentTranspose) {
    const baseKey = getSongBaseKey(song);
    const soundingKey = baseKey ? transposeChordSymbol(baseKey, steps) : null;
    if (!soundingKey) return [];

    const commonShapeRoots = ['C', 'G', 'D', 'A', 'E'];
    const candidates = getCapoOptions().slice(0, 8)
        .map(capo => ({ capo, shape: transposeChordSymbol(soundingKey, -capo) }))
        .filter(option => commonShapeRoots.includes(option.shape));
    const noCapo = candidates.find(option => option.capo === 0);
    const remaining = candidates
        .filter(option => option.capo !== 0)
        .sort((a, b) => commonShapeRoots.indexOf(a.shape) - commonShapeRoots.indexOf(b.shape) || a.capo - b.capo);

    return [noCapo, ...remaining].filter(Boolean).slice(0, 3);
}

function renderCapoSuggestions(song) {
    const suggestions = document.getElementById('capoSuggestions');
    if (!suggestions) return;

    suggestions.replaceChildren();
    const options = getSuggestedCapos(song);
    suggestions.hidden = options.length === 0;
    if (!options.length) return;

    const label = document.createElement('span');
    label.className = 'songbook-v18__reader-suggestions-label';
    label.textContent = 'Common shapes';
    suggestions.appendChild(label);

    options.forEach(option => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'songbook-v18__reader-suggestion';
        button.dataset.capo = String(option.capo);
        button.classList.toggle('is-active', option.capo === currentCapo);
        button.setAttribute('aria-pressed', String(option.capo === currentCapo));
        button.setAttribute('aria-label', `Use capo ${option.capo}, play in ${option.shape} shapes`);
        button.textContent = `${option.capo} → ${option.shape}`;
        button.addEventListener('click', () => {
            currentCapo = option.capo;
            updateReaderControls();
            if (window.currentSong) renderSongContent(window.currentSong.lyrics);
        });
        suggestions.appendChild(button);
    });
}

function updateCapoControls() {
    const group = document.getElementById('smartCapoControls');
    const summary = document.getElementById('capoSummary');
    const summaryText = document.getElementById('capoSummaryText');
    const sourceCapoSummary = document.getElementById('sourceCapoSummary');
    const select = document.getElementById('capoSelect');
    const song = window.currentSong;
    const soundingKey = getCurrentSoundingKey(song);
    const available = Boolean(song && soundingKey && hasChords(song));

    if (select) select.value = String(currentCapo);
    if (group) group.hidden = !available;
    if (summary) summary.hidden = !available;
    if (!available) return;

    if (summaryText) {
        summaryText.textContent = `Smart capo ${currentCapo} · Play in ${getPlayingKey(song, currentCapo)} · Sounds in ${soundingKey}`;
    }

    const sourceCapo = getSongSourceCapo(song);
    if (sourceCapoSummary) {
        sourceCapoSummary.hidden = sourceCapo === null;
        sourceCapoSummary.textContent = sourceCapo === null ? '' : `Printed arrangement: capo ${sourceCapo}`;
    }

    const capoDown = document.getElementById('capoDown');
    const capoUp = document.getElementById('capoUp');
    if (capoDown) capoDown.disabled = currentCapo === 0;
    if (capoUp) capoUp.disabled = currentCapo === 12;
    renderCapoSuggestions(song);
}

function setCapo(value) {
    currentCapo = Math.max(0, Math.min(12, Number(value) || 0));
    updateReaderControls();
    if (window.currentSong) renderSongContent(window.currentSong.lyrics);
}

function appendInlineReaderText(container, line) {
    const inlineChordPattern = new RegExp(`\\[(${CHORD_SYMBOL_SOURCE}(?:\\(${CHORD_SYMBOL_SOURCE}\\))?)\\]`, 'gi');
    let cursor = 0;
    let match;

    while ((match = inlineChordPattern.exec(line))) {
        if (match.index > cursor) container.appendChild(document.createTextNode(line.slice(cursor, match.index)));
        if (showChords) {
            const chord = document.createElement('span');
            chord.className = 'songbook-v18__reader-inline-chord';
            chord.lang = 'en';
            chord.textContent = getCapoAdjustedChord(match[1]);
            container.appendChild(chord);
        }
        cursor = inlineChordPattern.lastIndex;
    }

    if (cursor < line.length) container.appendChild(document.createTextNode(line.slice(cursor)));
    if (!match) container.textContent = line;
}

function normalizeExternalChordAlignments(song, rows) {
    const lines = String(song?.lyrics || '').split('\n');
    return (Array.isArray(rows) ? rows : []).map(row => {
        const lyricLineIndex = Number.isInteger(row?.lyricLineIndex) ? row.lyricLineIndex : null;
        const tokens = lyricLineIndex === null ? [] : getLyricWordTokens(lines[lyricLineIndex] || '');
        let nextWordIndex = 0;
        let confidence = 'HIGH_CONFIDENCE';
        const anchors = (Array.isArray(row?.anchors) ? row.anchors : []).map(rawAnchor => {
            const result = Number.isInteger(rawAnchor?.wordIndex)
                ? { wordIndex: rawAnchor.wordIndex, confidence: 'HIGH_CONFIDENCE' }
                : findAlignmentWordIndex(tokens, rawAnchor?.anchor || rawAnchor?.word || '', nextWordIndex);
            if (result.confidence !== 'HIGH_CONFIDENCE') confidence = result.confidence;
            if (Number.isInteger(result.wordIndex)) nextWordIndex = result.wordIndex + 1;
            return {
                chord: rawAnchor?.chord || rawAnchor?.text || '',
                wordIndex: result.wordIndex,
                graphemeIndex: Number.isInteger(result.wordIndex) ? tokens[result.wordIndex]?.graphemeStart ?? null : null,
                anchor: rawAnchor?.anchor || rawAnchor?.word || ''
            };
        }).filter(anchor => anchor.chord && Number.isInteger(anchor.wordIndex));

        if (!anchors.length && lyricLineIndex !== null) confidence = 'AMBIGUOUS';
        return {
            ...row,
            anchors,
            confidence,
            source: row?.source || 'external-source-alignment',
            renderAnchored: Boolean(lyricLineIndex !== null && anchors.length && confidence !== 'AMBIGUOUS')
        };
    });
}

function applyChordAlignmentOverrides(song, alignments) {
    const overrideTable = typeof songChordAlignmentOverrides !== 'undefined' ? songChordAlignmentOverrides : {};
    const overrides = overrideTable?.[song?.id];
    if (!overrides || typeof overrides !== 'object') return alignments;

    const rows = alignments.slice();
    Object.entries(overrides).forEach(([lineId, overrideAnchors]) => {
        const lyricLineIndex = Number(lineId);
        if (!Number.isInteger(lyricLineIndex) || !Array.isArray(overrideAnchors)) return;
        const existing = rows.find(row => row.lyricLineIndex === lyricLineIndex);
        const row = existing || {
            chordLineIndex: Math.max(0, lyricLineIndex - 1),
            lyricLineIndex,
            source: 'manual-override'
        };
        const tokens = getLyricWordTokens(String(song?.lyrics || '').split('\n')[lyricLineIndex] || '');
        row.anchors = overrideAnchors.map(anchor => ({
            chord: anchor?.chord || '',
            wordIndex: Number.isInteger(anchor?.wordIndex) ? anchor.wordIndex : null,
            graphemeIndex: Number.isInteger(anchor?.wordIndex) ? tokens[anchor.wordIndex]?.graphemeStart ?? null : null,
            anchor: tokens[anchor?.wordIndex]?.text || ''
        })).filter(anchor => anchor.chord && Number.isInteger(anchor.wordIndex));
        row.confidence = 'HIGH_CONFIDENCE';
        row.source = 'manual-override';
        row.renderAnchored = row.anchors.length > 0;
        if (!existing) rows.push(row);
    });
    return rows;
}

function getSongChordAlignments(song) {
    if (!song) return [];
    if (SONG_ALIGNMENT_CACHE.has(song)) return SONG_ALIGNMENT_CACHE.get(song);

    const rows = isEnglishSong(song)
        ? normalizeExternalChordAlignments(song, song.chordAlignments)
        : buildBengaliChordAlignments(song);
    const alignments = applyChordAlignmentOverrides(song, rows);
    SONG_ALIGNMENT_CACHE.set(song, alignments);
    return alignments;
}

function createAnchoredReaderLine(line, alignment, isPhonetic = false) {
    const element = document.createElement('div');
    element.lang = isPhonetic ? 'en' : songTextLanguage(line);
    element.className = isPhonetic
        ? 'songbook-v18__reader-lyric-line songbook-v18__reader-anchored-line songbook-v18__reader-lyric-line--phonetic'
        : 'songbook-v18__reader-lyric-line songbook-v18__reader-anchored-line';

    if (!showChords || !alignment?.anchors?.length) {
        element.textContent = line;
        return element;
    }

    const anchorsByWordIndex = new Map();
    alignment.anchors
        .slice()
        .sort((left, right) => left.wordIndex - right.wordIndex)
        .forEach(anchor => {
            const anchors = anchorsByWordIndex.get(anchor.wordIndex) || [];
            anchors.push(anchor);
            anchorsByWordIndex.set(anchor.wordIndex, anchors);
        });

    const tokens = getLyricWordTokens(line);
    const lyricTokens = Array.from(line.matchAll(/\S+/gu));
    let cursor = 0;
    lyricTokens.forEach((token, wordIndex) => {
        const tokenStart = token.index ?? cursor;
        const tokenEnd = tokenStart + token[0].length;
        const tokenAnchors = anchorsByWordIndex.get(wordIndex) || [];
        if (tokenStart > cursor) element.appendChild(document.createTextNode(line.slice(cursor, tokenStart)));

        if (!tokenAnchors.length) {
            element.appendChild(document.createTextNode(token[0]));
        } else {
            const group = document.createElement('span');
            group.className = 'songbook-v18__reader-anchor-group';

            const chordStack = document.createElement('span');
            chordStack.className = 'songbook-v18__reader-anchor-chords';
            tokenAnchors.forEach(anchor => {
                const chord = document.createElement('span');
                chord.className = 'songbook-v18__reader-inline-chord songbook-v18__reader-anchored-chord';
                chord.textContent = getCapoAdjustedChord(anchor.chord);
                chord.lang = 'en';
                chordStack.appendChild(chord);
            });
            group.appendChild(chordStack);

            const lyric = document.createElement('span');
            lyric.className = 'songbook-v18__reader-anchor-lyric';
            lyric.textContent = token[0];
            group.appendChild(lyric);
            element.appendChild(group);
        }
        cursor = tokenEnd;
    });

    if (!tokens.length && line) element.textContent = line;
    if (cursor < line.length) element.appendChild(document.createTextNode(line.slice(cursor)));
    return element;
}

function createReaderLine(line, type, isPhonetic) {
    const element = document.createElement('div');
    element.lang = type === 'CHORD' || isPhonetic ? 'en' : songTextLanguage(line);
    element.className = type === 'SECTION'
        ? 'songbook-v18__reader-section'
        : isPhonetic
            ? 'songbook-v18__reader-lyric-line songbook-v18__reader-lyric-line--phonetic'
            : 'songbook-v18__reader-lyric-line';

    if (type === 'CHORD') {
        element.className = 'songbook-v18__reader-chord-line';
        element.textContent = getCapoAdjustedChordLine(line);
    } else {
        appendInlineReaderText(element, line);
    }
    return element;
}

// Render every reader view through one line classifier and renderer.
function renderSongContent(lyrics) {
    const content = document.getElementById('songContent');
    const song = window.currentSong;
    if (!content || !song) return;

    const originalLines = lyrics.split('\n');
    const displayLines = showPhonetic ? getSongPhonetic(song).split('\n') : originalLines;
    content.replaceChildren();
    content.lang = showPhonetic ? 'en' : songTextLanguage(lyrics);
    content.dataset.language = isEnglishSong(song) ? 'english' : showPhonetic ? 'phonetic' : 'bangla';
    content.dataset.chords = showChords ? 'on' : 'off';
    content.dataset.alignment = 'universal';
    content.style.setProperty('--reader-font-size', `${currentFontSize}px`);

    const alignments = getSongChordAlignments(song);
    const alignmentByChordLine = new Map(alignments.map(alignment => [alignment.chordLineIndex, alignment]));
    const alignmentByLyricLine = new Map(alignments.map(alignment => [alignment.lyricLineIndex, alignment]));

    let currentStanza = null;
    const ensureStanza = () => {
        if (!currentStanza) {
            currentStanza = document.createElement('div');
            currentStanza.className = 'songbook-v18__reader-stanza';
            content.appendChild(currentStanza);
        }
        return currentStanza;
    };

    originalLines.forEach((originalLine, index) => {
        const chordAlignment = alignmentByChordLine.get(index);
        const lyricAlignment = alignmentByLyricLine.get(index);
        if (chordAlignment?.renderAnchored) return;

        const type = classifySongLine(originalLine);
        if (type === 'BLANK') {
            currentStanza = null;
            return;
        }
        if (type === 'CHORD' && !showChords) return;

        const line = displayLines[index] ?? originalLine;
        const target = ensureStanza();
        if (lyricAlignment?.renderAnchored) {
            target.appendChild(createAnchoredReaderLine(line, lyricAlignment, showPhonetic));
        } else {
            target.appendChild(createReaderLine(line, type, showPhonetic && type !== 'CHORD'));
        }
    });
}

// Normalize chord spacing (fixes "BF#" → "B F#", "C#F#" → "C# F#")
function normalizeChordLine(line) {
    const parsed = parseChordLine(line);
    if (!parsed) return line;
    const leading = line.match(/^\s*/)?.[0] || '';
    return leading + parsed.parts.map(part => part.grouped
        ? `${part.symbols[0]}(${part.symbols[1]})`
        : part.symbols.join(' ')).join(' ');
}

function transposeChordSymbol(chord, steps) {
    const match = /^([A-G](?:#|b)?)(.*)$/i.exec(chord);
    if (!match) return chord;

    const aliases = { C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11 };
    const transposeRoot = root => {
        const note = root.charAt(0).toUpperCase() + root.slice(1);
        const pitch = aliases[note];
        if (pitch === undefined) return root;
        const names = note.includes('b') ? ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'] : ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
        const nextPitch = ((pitch + steps) % 12 + 12) % 12;
        return names[nextPitch];
    };

    const note = match[1].charAt(0).toUpperCase() + match[1].slice(1);
    const modifier = match[2];
    const slashIndex = modifier.search(/\/[A-G](?:#|b)?$/i);
    if (slashIndex === -1) return transposeRoot(note) + modifier;

    const quality = modifier.slice(0, slashIndex);
    const bass = modifier.slice(slashIndex + 1);
    return `${transposeRoot(note)}${quality}/${transposeRoot(bass)}`;
}

function transposeChord(chord, steps) {
    const optionalMatch = /^\s*\((.+)\)\s*$/u.exec(String(chord));
    const sourceChord = optionalMatch ? optionalMatch[1] : chord;
    const parsed = parseChordToken(sourceChord) || parseCompactChordToken(sourceChord);
    if (!parsed) return chord;

    const transposedSymbols = parsed.symbols.map(symbol => transposeChordSymbol(symbol, steps));
    const transposed = parsed.grouped
        ? `${transposedSymbols[0]}(${transposedSymbols[1]})`
        : transposedSymbols.join('');
    return optionalMatch ? `(${transposed})` : transposed;
}

function transposeChordLine(line, steps) {
    const parsed = parseChordLine(line);
    if (!parsed) return line;
    const leading = line.match(/^\s*/)?.[0] || '';
    return leading + parsed.parts.map(part => {
        const transposed = part.symbols.map(symbol => transposeChordSymbol(symbol, steps));
        return part.grouped ? `${transposed[0]}(${transposed[1]})` : transposed.join(' ');
    }).join(' ');
}

// Search functionality
function setupEventListeners() {
    const searchInput = document.getElementById('searchInput');
    const modal = document.getElementById('songModal');
    const closeBtn = modal?.querySelector('.close');
    
    searchInput.addEventListener('input', async (e) => {
        const query = e.target.value.toLowerCase().trim();
        if (query.trim() && !songsDataLoaded) {
            renderSongDataLoadingState();
            try {
                await ensureSongsDataLoaded();
            } catch (error) {
                return;
            }
            if (searchInput.value.toLowerCase().trim() !== query) return;
        }

        const baseSongs = getFilteredSongs();
        const normalizedQuery = normalizeSongSearchTerm(query);
        const exactTitleMatches = normalizedQuery
            ? baseSongs.filter(song => getSongTitleVariants(song).includes(normalizedQuery))
            : [];
        if (exactTitleMatches.length) {
            renderSongList(exactTitleMatches);
            return;
        }
        const filtered = baseSongs.filter(song => matchSongSearch(song, query));
        renderSongList(filtered);
    });
    
    if (closeBtn) closeBtn.onclick = () => closeSongModal();
    
    // Close modal when clicking outside content
    modal.onclick = (e) => {
        if (e.target === modal) {
            closeSongModal();
            return;
        }
        if (readerMoreMenuOpen) {
            const menu = document.getElementById('readerMoreMenu');
            const moreBtn = document.getElementById('readerMoreBtn');
            if (menu && !menu.contains(e.target) && (!moreBtn || !moreBtn.contains(e.target))) {
                setReaderMoreMenuOpen(false);
            }
        }
    };
    
    // Close modal or active popover/focus mode with ESC key
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && modal.style.display === 'flex') {
            e.preventDefault();
            handleSongModalEscape();
        }
    });
    
    // Control buttons
    document.getElementById('toggleChords').onclick = function() {
        showChords = !showChords;
        readerPrefs.showChords = showChords;
        saveReaderPrefs();
        updateReaderControls();
        if (window.currentSong) renderSongContent(window.currentSong.lyrics);
    };

    document.getElementById('showBangla').onclick = () => setReaderLanguage('bangla');
    document.getElementById('togglePhonetic').onclick = () => setReaderLanguage('phonetic');

    const toggleAdvancedBtn = document.getElementById('toggleAdvanced');
    const advancedControls = document.getElementById('advancedControls');
    if (toggleAdvancedBtn && advancedControls) {
        toggleAdvancedBtn.onclick = () => {
            const isVisible = !advancedControls.hidden;
            advancedControls.hidden = isVisible;
            advancedControls.setAttribute('aria-hidden', String(isVisible));
            toggleAdvancedBtn.setAttribute('aria-expanded', String(!isVisible));
        };
    }

    document.getElementById('increaseFontSize').onclick = () => {
        readerPrefs.autoFit = false;
        currentFontSize = Math.min(28, currentFontSize + 2);
        readerPrefs.fontSize = currentFontSize;
        saveReaderPrefs();
        syncMoreSettingsUI();
        updateReaderControls();
        if (window.currentSong) renderSongContent(window.currentSong.lyrics);
    };

    document.getElementById('decreaseFontSize').onclick = () => {
        readerPrefs.autoFit = false;
        currentFontSize = Math.max(14, currentFontSize - 2);
        readerPrefs.fontSize = currentFontSize;
        saveReaderPrefs();
        syncMoreSettingsUI();
        updateReaderControls();
        if (window.currentSong) renderSongContent(window.currentSong.lyrics);
    };

    document.getElementById('transposeUp').onclick = () => {
        currentTranspose++;
        updateReaderControls();
        if (window.currentSong) renderSongContent(window.currentSong.lyrics);
    };

    document.getElementById('transposeDown').onclick = () => {
        currentTranspose--;
        updateReaderControls();
        if (window.currentSong) renderSongContent(window.currentSong.lyrics);
    };

    const transposeReset = document.getElementById('transposeReset');
    if (transposeReset) {
        transposeReset.onclick = () => {
            if (currentTranspose === 0) return;
            currentTranspose = 0;
            updateReaderControls();
            if (window.currentSong) renderSongContent(window.currentSong.lyrics);
        };
    }

    document.getElementById('capoDown').onclick = () => setCapo(currentCapo - 1);
    document.getElementById('capoUp').onclick = () => setCapo(currentCapo + 1);
    document.getElementById('capoSelect').onchange = event => setCapo(event.target.value);

    // Smart Song Reader header & More Settings controls
    document.getElementById('readerCopyBtn')?.addEventListener('click', () => {
        copyCurrentSong();
    });

    document.getElementById('readerFocusBtn')?.addEventListener('click', () => {
        setReaderFocusMode(!readerFocusMode);
    });

    document.getElementById('readerMoreBtn')?.addEventListener('click', (event) => {
        event.stopPropagation();
        setReaderMoreMenuOpen(!readerMoreMenuOpen);
    });

    document.querySelectorAll('[data-reader-theme-opt]').forEach(btn => {
        btn.addEventListener('click', () => setReaderTheme(btn.dataset.readerThemeOpt));
    });

    document.querySelectorAll('[data-reader-cols-opt]').forEach(btn => {
        btn.addEventListener('click', () => setReaderColumns(Number(btn.dataset.readerColsOpt)));
    });

    document.getElementById('readerAutoFitToggle')?.addEventListener('click', () => {
        readerPrefs.autoFit = !readerPrefs.autoFit;
        saveReaderPrefs();
        syncMoreSettingsUI();
        if (readerPrefs.autoFit) {
            applyReaderAutoFit();
        } else {
            currentFontSize = readerPrefs.fontSize;
            updateReaderControls();
        }
    });

    document.getElementById('readerWakeLockToggle')?.addEventListener('click', async () => {
        if (!hasWakeLockSupport()) return;
        readerPrefs.keepAwake = !readerPrefs.keepAwake;
        saveReaderPrefs();
        if (readerPrefs.keepAwake) {
            await requestReaderWakeLock();
        } else {
            await releaseReaderWakeLock();
        }
    });

    document.getElementById('readerAutoScrollToggle')?.addEventListener('click', () => {
        if (readerAutoScrollActive) {
            stopReaderAutoScroll();
        } else {
            setReaderMoreMenuOpen(false);
            startReaderAutoScroll();
        }
    });

    document.getElementById('readerAutoScrollSpeed')?.addEventListener('change', (event) => {
        const speed = Number(event.target.value);
        if ([1, 2, 3].includes(speed)) {
            readerPrefs.autoScrollSpeed = speed;
            saveReaderPrefs();
        }
    });

    document.getElementById('readerAutoScrollPauseBtn')?.addEventListener('click', () => {
        if (!readerAutoScrollActive) return;
        readerAutoScrollPaused = !readerAutoScrollPaused;
        readerAutoScrollLastTs = 0;
        syncAutoScrollUI();
    });

    document.getElementById('readerAutoScrollStopBtn')?.addEventListener('click', () => {
        stopReaderAutoScroll();
    });

    document.getElementById('readerRememberPrefsToggle')?.addEventListener('click', () => {
        readerPrefs.rememberPrefs = !readerPrefs.rememberPrefs;
        saveReaderPrefs();
        syncMoreSettingsUI();
    });

    document.getElementById('readerResetPrefsBtn')?.addEventListener('click', () => {
        resetReaderPreferences();
    });

    window.addEventListener('resize', () => {
        if (!window.currentSong || !readerPrefs.autoFit) return;
        if (readerResizeTimer) clearTimeout(readerResizeTimer);
        readerResizeTimer = setTimeout(() => {
            if (window.currentSong && readerPrefs.autoFit) applyReaderAutoFit();
        }, 120);
    }, { passive: true });
}

// Copy protection functions
function setupCopyProtection() {
    // Prevent right-click context menu for unauthorized users
    document.addEventListener('contextmenu', function(e) {
        // Check current state, not initial state
        if (!isAuthorizedUser) {
            e.preventDefault();
            showCopyrightModal();
            return false;
        }
    });
    
    // Prevent keyboard shortcuts for copying (Ctrl+C, Cmd+C)
    document.addEventListener('keydown', function(e) {
        // Check current state, not initial state
        if (!isAuthorizedUser && (e.ctrlKey || e.metaKey) && e.key === 'c') {
            e.preventDefault();
            showCopyrightModal();
            return false;
        }
    });
    
    // Apply initial protection
    updateCopyProtectionUI();
}

function showCopyrightModal() {
    // Don't show modal if user is authorized
    if (isAuthorizedUser) {
        return;
    }
    const modal = document.getElementById('copyrightModal');
    if (modal) {
        modal.style.display = 'flex';
        trapModalFocus(modal);
    }
}

function closeCopyrightModal() {
    const modal = document.getElementById('copyrightModal');
    if (modal) {
        modal.style.display = 'none';
        releaseModalFocus(modal);
    }
}

function updateCopyProtectionUI() {
    // Update CSS protection based on current authorization state
    if (isAuthorizedUser) {
        document.body.classList.remove('copy-protected');
    } else {
        document.body.classList.add('copy-protected');
    }
    updateCopyButtonAuthState();
}

function enableCopyForAuthorizedUser() {
    isAuthorizedUser = true;
    updateCopyProtectionUI();
}

function disableCopyForUnauthorizedUser() {
    isAuthorizedUser = false;
    updateCopyProtectionUI();
}

/**
 * Open default mail client to submit a song contribution or inquiry
 */
function contactSongCoordinator() {
    window.location.href = `mailto:${SONGBOOK_COORDINATOR_EMAIL}?subject=GPBC%20Songbook%20Contribution%20%2F%20Inquiry`;
}

// Safety cleanup: Ensure UI state is restored when leaving the page or switching tabs
window.addEventListener('beforeunload', () => {
    if (!document.getElementById('songList')) return;
    document.body.style.overflow = '';
    document.body.classList.remove('menu-open');
});

document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
        // Page is hidden - ensure no locks remain
        const modal = document.getElementById('songModal');
        if (modal && modal.style.display === 'flex') {
            closeSongModal();
        }
    }
});

// Pure reader helpers shared with the local Studio; no authentication or UI state is exposed.
window.GPBCSongbookPresentation = Object.freeze({
    getSongSearchFields,
    matchSongSearch,
    parseChordLine,
    getLyricWordTokens,
    getSongChordAlignments,
    getSongPhoneticLine,
    getSongPhoneticTitle,
    getSongBaseKey,
    getSongSourceCapo,
    getSuggestedCapos,
    transposeChord,
    transposeChordLine,
    transposeChordSymbol,
    isEnglishSong
});
