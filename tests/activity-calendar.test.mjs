import { eventPages, eventHtml, pacificTime, publicActivities } from '../scripts/event-pages.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

const context = { window: {}, TextEncoder };
runInNewContext(await fs.readFile(new URL('../js/home-activities.js', import.meta.url), 'utf8'), context);
const flyer = context.window.GPBC_HOME_ACTIVITIES[1];
const fast = context.window.GPBC_HOME_ACTIVITIES.find(entry => entry.type === 'fast');

test('fast calendar uses inclusive all-day dates and a stable UID with escaped bilingual content', () => {
    const first = context.homeActivityCalendar(fast, '', '');
    const second = context.homeActivityCalendar({ ...fast, calendarTitle: 'Updated title' }, '', '');
    assert.ok(first.includes('DTSTART;VALUE=DATE:20270101\r\n'));
    assert.ok(first.includes('DTEND;VALUE=DATE:20270128\r\n'));
    assert.equal(first.match(/^UID:.*$/m)[0], second.match(/^UID:.*$/m)[0]);
    assert.ok(first.replace(/\r\n /g, '').includes(fast.text.en));
    assert.ok(first.split('\r\n').every(line => Buffer.byteLength(line) <= 75));
    const empty = context.homeActivityCalendar({ ...fast, text: {} }, '', '');
    assert.ok(!empty.includes('undefined'));
    const html = context.renderHomeFast({ ...fast, title: { en: '<script>', bn: '&' } });
    assert.ok(html.includes('&lt;script&gt;'));
    assert.ok(!html.includes('<script>'));
});

test('all-day calendar rejects missing, reversed and invalid date ranges', () => {
    for (const endDate of [undefined, '', '2026-12-31', '2027-02-30']) {
        assert.throws(() => context.homeActivityCalendar({ ...fast, endDate }, '', ''), /Activity calendar requires/);
    }
});

test('ICS escapes text and folds at UTF-8 octet boundaries; UID is stable', () => {
    const title = 'Celebration, together; \\ family\n' + 'বাংলা'.repeat(20);
    const config = { ...flyer, calendarTitle: title };
    const first = context.homeActivityCalendar(config, 'Church, CA; Room \\ 1\nUpstairs', 'https://gracepraise.church/plan-visit.html?lang=bn', new Date('2026-12-01T12:00:00Z'));
    const second = context.homeActivityCalendar(config, 'Elsewhere', 'https://gracepraise.church/plan-visit.html', new Date('2026-12-02T12:00:00Z'));
    assert.equal(first.match(/^UID:.*$/m)[0], second.match(/^UID:.*$/m)[0]);
    assert.ok(first.endsWith('\r\n'));
    assert.ok(!/(?<!\r)\n/.test(first));
    assert.ok(first.split('\r\n').every(line => Buffer.byteLength(line) <= 75));
    const unfolded = first.replace(/\r\n /g, '');
    assert.ok(unfolded.includes('SUMMARY:Celebration\\, together\\; \\\\ family\\n' + 'বাংলা'.repeat(20)));
    assert.ok(unfolded.includes('LOCATION:Church\\, CA\\; Room \\\\ 1\\nUpstairs'));
    assert.ok(unfolded.includes('plan-visit.html?lang=bn'));
});

test('ICS accepts empty optional text without introducing undefined fields', () => {
    const result = context.homeActivityCalendar({ ...flyer, en: '' }, '', '');
    assert.ok(!result.includes('undefined'));
    assert.ok(result.includes('LOCATION:\r\n'));
});

test('ICS rejects missing or invalid scheduling data', () => {
    for (const config of [null, {}, { ...flyer, start: '25:00' }, { ...flyer, start: undefined }]) {
        assert.throws(() => context.homeActivityCalendar(config, '', ''), /Activity calendar requires/);
    }
});

test('static holiday JSON-LD agrees with shared config and ICS for all four events', async () => {
    const html = await fs.readFile(new URL('../index.html', import.meta.url), 'utf8');
    const church = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1])['@graph'][0];
    assert.equal(church['@id'], 'https://gracepraise.church/#church');
    assert.ok(church.image.endsWith('worship-desktop.webp'));
    assert.ok(church.logo.endsWith('new-gpbc-logo-final.svg'));
    const holidays = context.window.GPBC_HOME_ACTIVITIES.filter(value =>
        value.type === 'flyer' && value.date >= '2026-12-20' && value.date <= '2027-01-01');
    const pages = eventPages(holidays, church, new Set(), new Date('2026-12-01'));
    const records = [...pages.values()].map(page => {
        const markup = eventHtml(page);
        const record = JSON.parse(markup.match(/<script type="application\/ld\+json">(.+)<\/script>/)[1]);
        assert.ok(markup.includes('name="twitter:card" content="summary_large_image"'));
        for (const field of ['title', 'description', 'image']) {
            const og = markup.split('property="og:' + field + '" content="')[1].split('"')[0];
            assert.ok(og && markup.includes('name="twitter:' + field + '" content="' + og + '"'));
        }
        assert.equal(record.location['@id'], church['@id']);
        assert.equal(record.organizer['@id'], church['@id']);
        assert.ok(markup.includes('rel="canonical" href="' + record.url + '"'));
        assert.equal(record.offers, undefined);
        assert.equal(record.performer, undefined);
        return record;
    });
    assert.equal(new Set(records.map(record => record.url)).size, 4);
    assert.equal(records.filter(record => record.isAccessibleForFree).length, 1);
    for (const config of holidays) {
        const record = records.find(value => value.startDate.startsWith(config.date));
        assert.equal(record.startDate, config.date + 'T' + config.start + ':00-08:00');
        assert.equal(record.endDate, undefined);
        assert.equal(config.end, undefined);
        const ics = context.homeActivityCalendar(config, '', '');
        assert.ok(ics.includes('DTSTART;TZID=America/Los_Angeles:' + config.date.replaceAll('-', '') + 'T' + config.start.replace(':', '') + '00'));
        assert.doesNotMatch(ics, /^(DTEND|DURATION)[;:]/m);
    }
});

test('Pacific event times use DST rules and reject gaps, folds and invalid dates', () => {
    assert.equal(pacificTime('2027-07-01', '17:00'), '2027-07-01T17:00:00-07:00');
    assert.equal(pacificTime('2027-01-01', '10:00'), '2027-01-01T10:00:00-08:00');
    assert.throws(() => pacificTime('2027-03-14', '02:30'));
    assert.throws(() => pacificTime('2027-11-07', '01:30'));
    assert.throws(() => pacificTime('2027-02-30', '17:00'));
});

test('only verified public calendar entries are published, with matching flyers taking precedence', () => {
    const entry = { category: 'gpbc', date: flyer.date, slug: flyer.slug, eventTime: '5:00 PM', publicAtChurch: true };
    assert.deepEqual(publicActivities([flyer], [entry]), [flyer]);
    assert.throws(() => publicActivities([flyer], [{ ...entry, eventTime: '4:00 PM' }]));
    assert.equal(publicActivities([], [{ ...entry, serviceKey: 'weekly' }, { ...entry, publicAtChurch: false }]).length, 0);
    assert.equal(publicActivities([], [entry])[0].start, '17:00');
});

test('expired events lose markup and nonpublic entries do not generate pages', () => {
    const church = { url: 'https://gracepraise.church/', address: {} };
    const pages = eventPages([flyer, fast], church, new Set(), new Date('2027-02-01'));
    assert.equal(pages.size, 1);
    const html = eventHtml([...pages.values()][0]);
    assert.match(html, /noindex/);
    assert.doesNotMatch(html, /application\/ld\+json/);
    assert.throws(() => eventPages([flyer, flyer], church, new Set()));
});
