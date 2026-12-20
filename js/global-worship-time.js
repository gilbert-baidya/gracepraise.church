/* Show the regular California Sunday service in the visitor's timezone.
   Special schedules remain authoritative on the church calendar. */
(() => {
  'use strict';
  const output = document.getElementById('local-worship-time');
  if (!output) return;
  try {
    const tz = 'America/Los_Angeles';
    const now = new Date();
    const parts = new Intl.DateTimeFormat('en-US', {timeZone:tz,year:'numeric',month:'numeric',day:'numeric',hour:'numeric',minute:'numeric',hourCycle:'h23'}).formatToParts(now);
    const p = Object.fromEntries(parts.map(({type,value})=>[type,value]));
    const date = new Date(Date.UTC(Number(p.year),Number(p.month)-1,Number(p.day)));
    const days = (7-date.getUTCDay())%7 || (Number(p.hour)>=17?7:0);
    date.setUTCDate(date.getUTCDate()+days);
    // UTC offset at the Sunday afternoon service; Intl accounts for daylight saving.
    const guess = new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth(),date.getUTCDate()+1,1));
    const offsetPart = new Intl.DateTimeFormat('en-US', {timeZone:tz,timeZoneName:'longOffset'}).formatToParts(guess).find(x=>x.type==='timeZoneName');
    const match = /^GMT([+-])(\d{2}):(\d{2})$/.exec(offsetPart.value);
    if (!match) return;
    const offset = (Number(match[2])*60+Number(match[3]))*(match[1]==='-'?-1:1);
    const service = new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth(),date.getUTCDate(),17)-offset*60000);
    const bn=document.documentElement.lang==='bn';
    const formatted=new Intl.DateTimeFormat(bn?'bn-BD':undefined,{weekday:'long',month:'long',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'}).format(service);
    output.textContent=(bn?'আপনার স্থানীয় সময় অনুযায়ী পরবর্তী নিয়মিত রবিবারের উপাসনা: ':'Next regular Sunday service in your local time: ')+formatted;
    output.hidden=false;
  } catch { /* The static Pacific time remains available. */ }
})();
