import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { isProductionFile } from '../scripts/build-production.mjs';

const root = new URL('../', import.meta.url);
const read = file => readFile(new URL(file, root), 'utf8');
const origin = 'https://gracepraise.church';
const routes = ['online-worship.html','bn/online-worship.html','welcome.html','sermons.html'];
const tag = (html, key, attr='name') => html.match(new RegExp('<meta '+attr+'="'+key+'" content="([^"]*)"'))?.[1];

test('Global ministry pages have unique static metadata, valid JSON-LD, canonicals and production routes', async () => {
  const manifest = JSON.parse(await read('config/seo-pages.json'));
  const sitemap = await read('sitemap.xml');
  const titles = new Set(), descriptions = new Set();
  for (const route of routes) {
    const html = await read(route);
    const url = origin+'/'+route;
    assert.equal((html.match(/<h1\b/g)||[]).length,1);
    const title = html.match(/<title>([^<]+)<\/title>/)?.[1];
    const description = tag(html,'description');
    assert.ok(title && description);
    assert.equal(tag(html,'og:title','property'),title);
    assert.equal(tag(html,'og:description','property'),description);
    assert.equal(tag(html,'og:url','property'),url);
    assert.ok(!titles.has(title) && !descriptions.has(description));
    titles.add(title); descriptions.add(description);
    assert.ok(html.includes('<link rel="canonical" href="'+url+'">'));
    for (const match of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) JSON.parse(match[1]);
    assert.ok(manifest.pages.some(p=>p.file===route&&p.url==='/'+route&&p.index===true));
    assert.ok(sitemap.includes('<loc>'+url+'</loc>'));
    assert.ok(isProductionFile(route));
    for (const match of html.matchAll(/(?:href|src)="(\/[^"#?]+)"/g)) {
      let target=match[1].slice(1);
      if(target.endsWith('/')) target+='index.html';
      await readFile(new URL(target,root));
    }
  }
  assert.ok(isProductionFile('assets/css/global-ministry.css'));
  assert.ok(isProductionFile('js/global-worship-time.js'));
});

test('English and Bangla worship pages are reciprocal language alternatives and homepage links to every new page',async()=>{
  const en=await read(routes[0]), bn=await read(routes[1]), home=await read('index.html');
  assert.match(en,/<html lang="en">/);
  assert.match(bn,/<html lang="bn">/);
  for (const html of [en,bn]) {
    assert.ok(html.includes('hreflang="en" href="'+origin+'/online-worship.html"'));
    assert.ok(html.includes('hreflang="bn" href="'+origin+'/bn/online-worship.html"'));
  }
  for(const route of routes) assert.ok(home.includes('href="/'+route+'"'));
});

test('Sunday local-time display handles Pacific standard and daylight time',async()=>{
  const js=await read('js/global-worship-time.js');
  const original=process.env.TZ;
  process.env.TZ='UTC';
  try {
    for(const [now, expected] of [
      ['2026-12-20T20:00:00Z','1:00 AM'],
      ['2026-07-12T18:00:00Z','12:00 AM'],
      ['2026-12-21T02:00:00Z','1:00 AM']
    ]) {
      class FakeDate extends Date {
        constructor(...args){super(...(args.length?args:[now]));}
      }
      const output={hidden:true,textContent:''};
      const document={documentElement:{lang:'en'},getElementById:()=>output};
      runInNewContext(js,{Date:FakeDate,Intl,document});
      assert.equal(output.hidden,false);
      assert.match(output.textContent,/Next regular Sunday service/);
      assert.ok(output.textContent.includes(expected),output.textContent);
    }
  } finally { if(original===undefined) delete process.env.TZ; else process.env.TZ=original; }
});

test('The visitor FAQ and pastor entity explain the church identity without claiming denominational affiliation',async()=>{
  const welcome = await read('welcome.html'), beliefs = await read('beliefs.html'), pastor = await read('pastor/index.html');
  for(const term of ['Catholic','Baptist','Orthodox','Church of Bangladesh','Assemblies of God','Holy Spirit','Acts 2','never visited a church','another country']) assert.ok(welcome.includes(term),term);
  assert.match(welcome,/ministerial credentials from the Assemblies of God/);
  assert.match(welcome,/facilities owned by the Assemblies of God/);
  assert.match(beliefs,/id="belief-holy-spirit"/);
  const schema=JSON.parse(pastor.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  const person=schema['@graph'].find(x=>x['@type']==='Person');
  assert.equal(person['@id'],origin+'/pastor/#person');
  assert.equal(person.hasCredential.name,'Assemblies of God ministerial credentials');
  assert.equal(person.worksFor['@id'],origin+'/#church');
});

test('Testimony translations share an author and publisher with reciprocal article links', async () => {
  const collection = await read('testimonies.html');
  const author = 'Rev. Gilbert S. Baidya, PhD';
  const english = '/testimonies/deepu-a-memory-that-still-brings-me-to-tears';
  const bangla = '/bn' + english;
  const sitemap = await read('sitemap.xml');
  const manifest = JSON.parse(await read('config/seo-pages.json'));
  const netlify = await read('netlify.toml');
  assert.ok(collection.includes(author));
  assert.ok(!sitemap.includes('/testimonies/checking-in'));
  for (const path of [english, bangla]) {
    assert.ok(manifest.pages.some(p => p.file === path.slice(1) + '.html' && p.url === path && p.index));
    assert.ok(isProductionFile(path.slice(1) + '.html'));
    for (const suffix of ['', '.html', '/']) {
      const legacy = path.replace('deepu-a-memory-that-still-brings-me-to-tears', 'checking-in') + suffix;
      assert.ok(netlify.includes('from = "' + legacy + '"\n  to = "' + path + '"\n  status = 301\n  force = true'), legacy);
    }
  }
  for (const [language, path, alternate] of [['en', english, bangla], ['bn', bangla, english]]) {
    const html = await read(path.slice(1) + (path.endsWith('.html') ? '' : '.html'));
    const article = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
    assert.ok(collection.includes('href="' + path + '"'));
    assert.ok(sitemap.includes('<loc>' + origin + path + '</loc>'));
    assert.ok(html.includes('rel="canonical" href="' + origin + path + '"'));
    assert.ok(html.includes('hreflang="en" href="' + origin + english + '"'));
    assert.ok(html.includes('hreflang="bn" href="' + origin + bangla + '"'));
    const targetLanguage = language === 'en' ? 'bn' : 'en';
    assert.ok(html.includes(`href="${alternate}" hreflang="${targetLanguage}"`));
    assert.equal(tag(html, 'og:url', 'property'), origin + path);
    assert.equal(article['@type'], 'Article');
    assert.equal(article.inLanguage, language);
    assert.equal(article.author.name, author);
    assert.equal(article.author['@id'], origin + '/pastor/#person');
    assert.equal(article.publisher['@id'], origin + '/#church');
    const translation = language === 'en' ? article.translationOfWork : article.workTranslation;
    assert.equal(translation['@id'], origin + alternate + '#article');
  }
});

test('Static story reading times match the published paragraphs at 200 words per minute', async () => {
  const collection = await read('testimonies.html');
  const links = collection.matchAll(/class="story-btn" href="([^"]+)"/g);
  let count = 0;
  for (const [, path] of links) {
    const article = await read(path.slice(1) + (path.endsWith('.html') ? '' : '.html'));
    const paragraphs = [...article.matchAll(/<p>(.*?)<\/p>/gs)];
    const text = paragraphs.map(match => match[1].replace(/<[^>]+>/g, '')).join(' ');
    const minutes = Math.ceil(text.trim().split(/\s+/).length / 200);
    const label = path.startsWith('/bn/') ? minutes.toLocaleString('bn') + ' মিনিট' : minutes + ' min read';
    const estimate = 'data-reading-time="' + path + '">' + label + '</span>';
    assert.ok(article.includes(estimate), path + ' should show ' + label);
    if (collection.includes('data-reading-time="' + path + '"')) {
      assert.ok(collection.includes(estimate), 'Update the collection estimate for ' + path);
    }
    count++;
  }
  assert.ok(count >= 2);
});

test('Collection and author links lead to both published articles and their social images', async () => {
  const collection = await read('testimonies.html');
  const schema = JSON.parse(collection.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  assert.equal(schema['@type'], 'CollectionPage');
  const pastor = await read('pastor/index.html');
  const about = await read('about.html');
  for (const path of ['/testimonies/deepu-a-memory-that-still-brings-me-to-tears', '/bn/testimonies/deepu-a-memory-that-still-brings-me-to-tears']) {
    const article = await read(path.slice(1) + (path.endsWith('.html') ? '' : '.html'));
    const data = JSON.parse(article.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
    assert.ok(schema.hasPart.some(part => part['@id'] === data['@id']));
    assert.ok(pastor.includes('href="' + path + '"'));
    assert.ok(about.includes('href="' + path + '"'));
    assert.equal(tag(article, 'og:image', 'property'), data.image);
    assert.equal(tag(article, 'twitter:image'), data.image);
    assert.ok(tag(article, 'og:image:alt', 'property'));
    assert.equal(tag(article, 'twitter:image:alt'), tag(article, 'og:image:alt', 'property'));
    assert.ok(article.includes('datetime="' + data.datePublished + '"'));
    assert.ok(data.dateModified >= data.datePublished);
  }
});

test('The shared footer logo resolves before scripts run on nested pages', async () => {
  const footer = await read('partials/site-footer.html');
  const src = footer.match(/<img class="sacred-footer__logo" src="([^"]+)"/)[1];
  assert.equal(new URL(src, origin + '/pastor/').pathname, '/images/new-gpbc-logo-final.svg');
});
