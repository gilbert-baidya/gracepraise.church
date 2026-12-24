import fs from 'node:fs/promises';
import path from 'node:path';
import { runInNewContext } from 'node:vm';

const pacific = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'America/Los_Angeles', dateStyle: 'short', timeStyle: 'short', hourCycle: 'h23'
});

export function pacificTime(date, time) {
    // Round-trip the wall clock through IANA rules. DST gaps and folds require editorial review.
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) {
        throw new Error('Expected a Pacific date and 24-hour time');
    }
    const local = date + 'T' + time;
    const matches = ['-07:00', '-08:00'].map(offset => local + ':00' + offset)
        .filter(value => Number.isFinite(Date.parse(value)) &&
            pacific.format(new Date(value)) === date + ' ' + time);
    if (matches.length !== 1) throw new Error('Invalid or ambiguous Pacific event time: ' + local);
    return matches[0];
}

const escape = text => String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;').replaceAll('"', '&quot;');

export function publicActivities(activities, calendar) {
    const flyers = activities.filter(item => item.type === 'flyer' && item.publicAtChurch === true);
    const result = [...flyers];
    for (const entry of calendar) {
        if (entry.category !== 'gpbc' || entry.serviceKey || entry.publicAtChurch !== true) continue;
        const match = /^(1[0-2]|0?[1-9]):([0-5]\d) (AM|PM)$/.exec(entry.eventTime);
        if (!match) throw new Error('Invalid calendar time: ' + entry.name);
        const hour = Number(match[1]) % 12 + (match[3] === 'PM' ? 12 : 0);
        const start = String(hour).padStart(2, '0') + ':' + match[2];
        const flyer = flyers.find(item => item.date === entry.date && item.slug === entry.slug);
        if (flyer) {
            if (flyer.start !== start) throw new Error('Conflicting event times: ' + entry.slug);
            continue;
        }
        result.push({ ...entry, start, calendarTitle: entry.name, en: entry.description });
    }
    return result;
}

export function eventPages(activities, church, files, now = new Date(), calendar = []) {
    const pages = new Map();
    const identities = new Set();
    for (const flyer of publicActivities(activities, calendar)) {
        const { date, slug, start, calendarTitle, en, bn } = flyer;
        if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug || '') || !calendarTitle?.trim() || !en?.trim()) {
            throw new Error('Missing or invalid public event details: ' + slug);
        }
        const startDate = pacificTime(date, start);
        const file = 'events/' + date + '-' + slug + '.html';
        if (pages.has(file) || files.has(file)) throw new Error('Duplicate event page: ' + file);
        const identity = startDate + ' ' + calendarTitle.trim().toLowerCase();
        if (identities.has(identity)) throw new Error('Duplicate event: ' + identity);
        identities.add(identity);
        const url = new URL(file, church.url).href;
        const artwork = (flyer.imageBase || 'images/events/holiday-2026/' + slug) + '-desktop.webp';
        const image = files.has(artwork) ? new URL(artwork, church.url).href : church.image;
        const event = {
            '@context': 'https://schema.org', '@type': 'Event', '@id': url + '#event',
            url, name: calendarTitle, description: en, image, startDate,
            eventStatus: 'https://schema.org/EventScheduled',
            eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
            location: church, organizer: { '@id': church['@id'] }
        };
        if (flyer.end) {
            event.endDate = pacificTime(flyer.endDate || date, flyer.end);
            if (Date.parse(event.endDate) <= Date.parse(startDate)) throw new Error('Invalid end: ' + slug);
        }
        if (typeof flyer.free === 'boolean') event.isAccessibleForFree = flyer.free;
        const active = event.endDate ? Date.parse(event.endDate) > now.getTime()
            : date >= pacific.format(now).slice(0, 10);
        pages.set(file, { event, bn, active });
    }
    return pages;
}

export function eventHtml({ event, bn, active }) {
    const { location: church, image, name, description, url, startDate, endDate } = event;
    const address = church.address;
    const title = escape(name + ' | ' + church.name);
    const displayTime = value => new Date(value).toLocaleString('en-US', {
        timeZone: 'America/Los_Angeles', dateStyle: 'full', timeStyle: 'long'
    });
    const time = value => `<time datetime="${value}">${displayTime(value)}</time>`;
    const schema = JSON.stringify(event).replaceAll('<', '\\u003c');
    return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<meta name="description" content="${escape(description)}">
<link rel="canonical" href="${url}">
<meta property="og:site_name" content="${escape(church.name)}">
<meta property="og:type" content="website">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${escape(description)}">
<meta property="og:image" content="${escape(image)}">
<meta property="og:url" content="${url}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${title}">
<meta name="twitter:description" content="${escape(description)}">
<meta name="twitter:image" content="${escape(image)}">
${active ? '<script type="application/ld+json">' + schema + '</script>' : '<meta name="robots" content="noindex">'}
<link rel="stylesheet" href="/assets/css/global-ministry.css">
</head><body class="global-ministry">
<header class="mission-header"><div class="mission-wrap mission-header-inner">
<a class="mission-brand" href="/"><img src="${escape(church.logo)}" width="58" height="58" alt="">${escape(church.name)}</a>
</div></header>
<main class="mission-wrap"><div class="mission-hero"><h1>${escape(name)}</h1>
<p>${time(startDate)}${endDate ? ' – ' + time(endDate) : ''}</p>
<img src="${escape(image)}" alt="" fetchpriority="high" ${image === church.image ? 'width="1000" height="750"' : 'width="1600" height="600"'}>
<p>${escape(description)}</p>
${bn ? '<p lang="bn">' + escape(bn) + '</p>' : ''}
${event.isAccessibleForFree ? '<p>Free admission</p>' : ''}
<address>${escape(church.name)}<br>${escape(address.streetAddress)}, ${escape(address.addressLocality)}, ${escape(address.addressRegion)} ${escape(address.postalCode)}</address>
<p><a href="/plan-visit.html">Plan your visit</a> · <a href="/calendar.html">Church calendar</a></p>
</div></main></body></html>\n`;
}

export async function publishEvents(output, homepage, activities, expectedFiles) {
    const nodes = [...homepage.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
        .flatMap(match => JSON.parse(match[1])['@graph'] || []);
    const church = nodes.find(node => node['@id'] === 'https://gracepraise.church/#church');
    if (!church?.address || !church.image) throw new Error('Missing homepage church entity');
    // Read the shipped calendar only. Local edits and imported private records are excluded.
    const source = await fs.readFile(path.join(output, 'events.js'), 'utf8');
    const calendar = runInNewContext(source + '\nevents', {
        localStorage: { getItem: () => null, removeItem() {}, setItem() {} }
    });
    const pages = eventPages(activities, church, new Set(expectedFiles), new Date(), calendar);
    const links = [];
    const urls = [];
    await fs.mkdir(path.join(output, 'events'), { recursive: true });
    for (const [file, page] of pages) {
        await fs.writeFile(path.join(output, file), eventHtml(page));
        expectedFiles.push(file);
        if (!page.active) continue;
        const { name, url, startDate } = page.event;
        links.push(`<li><a href="/${file}">${escape(name)} · ${startDate.slice(0, 10)}</a></li>`);
        urls.push(`  <url><loc>${url}</loc></url>`);
    }
    const sitemap = path.join(output, 'sitemap.xml');
    const xml = await fs.readFile(sitemap, 'utf8');
    if (!xml.includes('</urlset>')) throw new Error('Invalid sitemap');
    await fs.writeFile(sitemap, xml.replace('</urlset>', urls.join('\n') + '\n</urlset>'));
    const list = links.length ? `<details class="container"><summary>Event details · অনুষ্ঠানের বিবরণ</summary><ul>${links.join('')}</ul></details>` : '';
    return homepage.replace('<!-- PUBLIC_EVENT_LINKS -->', () => list);
}
