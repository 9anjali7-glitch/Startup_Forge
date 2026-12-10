const express = require('express');

const router = express.Router();
const FEED_URL = 'https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=D&owner=include&count=40&output=atom';
const NEWS_FEED_URL = 'https://techcrunch.com/category/startups/feed/';
const CACHE_TTL_MS = 5 * 60 * 1000;
const NEWS_CACHE_TTL_MS = 5 * 60 * 1000;
const RATES_CACHE_TTL_MS = 15 * 60 * 1000;
let cache = { entries: [], fetchedAt: null, expiresAt: 0, stale: true };
let newsCache = { entries: [], fetchedAt: null, expiresAt: 0 };
let ratesCache = { records: [], fetchedAt: null, expiresAt: 0 };

function decodeXml(value = '') {
  return value.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)));
}

function parseStartupNews(xml) {
  return [...xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)].map(([, item]) => {
    const tag = (name) => {
      const match = item.match(new RegExp('<' + name + '\\b[^>]*>([\\s\\S]*?)<\\/' + name + '>', 'i'));
      return decodeXml((match?.[1] || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
    };
    const url = tag('link');
    const title = tag('title');
    const publishedAt = tag('pubDate');
    const summary = tag('description');
    if (!title || !url || !/^https:\/\//i.test(url) || !Number.isFinite(Date.parse(publishedAt))) return null;
    return { title, url, publishedAt: new Date(publishedAt).toISOString(), source: 'TechCrunch', summary: summary.slice(0, 500) };
  }).filter(Boolean);
}

function parseAtom(xml) {
  return [...xml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi)].map(([, entry]) => {
    const tag = (name) => decodeXml((entry.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)<\\/${name}>`, 'i')) || [])[1] || '').replace(/<[^>]+>/g, '').trim();
    const href = (entry.match(/<link\b[^>]*href=["']([^"']+)["'][^>]*\/?\s*>/i) || [])[1] || '';
    const title = tag('title');
    const updated = tag('updated') || tag('published');
    const summary = tag('summary');
    if (!title || !href) return null;
    return { title, url: decodeXml(href), filedAt: updated || null, summary: summary.slice(0, 600), form: 'D' };
  }).filter(Boolean);
}


function parseTreasuryRates(xml) {
  return [...xml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi)].map(([, entry]) => {
    const field = (name) => {
      const match = entry.match(new RegExp('<(?:[\\w.-]+:)?' + name + '\\b[^>]*>([\\s\\S]*?)</(?:[\\w.-]+:)?' + name + '\\s*>', 'i'));
      return decodeXml((match?.[1] || '').replace(/<[^>]+>/g, '').trim());
    };
    const rawDate = field('NEW_DATE');
    const date = rawDate.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date))) return null;
    const rate = (name) => {
      const value = Number.parseFloat(field(name));
      return Number.isFinite(value) ? value : null;
    };
    const threeMonth = rate('BC_3MONTH');
    const twoYear = rate('BC_2YEAR');
    const tenYear = rate('BC_10YEAR');
    if (threeMonth === null && twoYear === null && tenYear === null) return null;
    return { date, threeMonth, twoYear, tenYear, spread10y3m: tenYear !== null && threeMonth !== null ? Number((tenYear - threeMonth).toFixed(2)) : null };
  }).filter(Boolean).sort((a, b) => Date.parse(b.date) - Date.parse(a.date)).slice(0, 2);
}
router.get('/rates', async (req, res) => {
  const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
  if (!forceRefresh && ratesCache.records.length && Date.now() < ratesCache.expiresAt) {
    return res.json({ source: 'U.S. Treasury', sourceUrl: 'https://home.treasury.gov/resource-center/data-chart-center/interest-rates', ...ratesCache, stale: false });
  }
  try {
    const year = new Date().getUTCFullYear();
    const url = `https://home.treasury.gov/resource-center/data-chart-center/interest-rates/pages/xml?data=daily_treasury_yield_curve&field_tdr_date_value=${year}`;
    const response = await fetch(url, {
      headers: { 'User-Agent': 'StartupForge/1.0 (public Treasury market indicators)', Accept: 'application/atom+xml, application/xml, text/xml' },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error(`Treasury rates feed returned HTTP ${response.status}`);
    const records = parseTreasuryRates(await response.text());
    if (!records.length) throw new Error('Treasury rates feed contained no recent records');
    ratesCache = { records, fetchedAt: new Date().toISOString(), expiresAt: Date.now() + RATES_CACHE_TTL_MS };
    return res.json({ source: 'U.S. Treasury', sourceUrl: 'https://home.treasury.gov/resource-center/data-chart-center/interest-rates', ...ratesCache, stale: false });
  } catch (error) {
    console.error('Treasury rates feed unavailable:', error.message);
    return res.status(ratesCache.records.length ? 200 : 503).json({
      source: 'U.S. Treasury', sourceUrl: 'https://home.treasury.gov/resource-center/data-chart-center/interest-rates',
      records: ratesCache.records, fetchedAt: ratesCache.fetchedAt, stale: ratesCache.records.length > 0,
      error: ratesCache.records.length ? 'Could not fetch current Treasury yields. Showing the last cached data.' : 'Treasury yield data is temporarily unavailable.',
    });
  }
});

router.get('/news', async (req, res) => {
  const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
  if (!forceRefresh && newsCache.entries.length && Date.now() < newsCache.expiresAt) {
    return res.json({ source: 'TechCrunch Startups', sourceUrl: 'https://techcrunch.com/category/startups/', fetchedAt: newsCache.fetchedAt, stale: false, entries: newsCache.entries });
  }
  try {
    const response = await fetch(NEWS_FEED_URL, {
      headers: { 'User-Agent': 'StartupForge/1.0 (startup market updates)', Accept: 'application/rss+xml, application/xml, text/xml' },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error(`Startup news feed returned HTTP ${response.status}`);
    const xml = await response.text();
    const recentAfter = Date.now() - 14 * 24 * 60 * 60 * 1000;
    const entries = parseStartupNews(xml)
      .filter(entry => Date.parse(entry.publishedAt) >= recentAfter)
      .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
      .slice(0, 15);
    if (!entries.length) throw new Error('Startup news feed contained no recent entries');
    newsCache = { entries, fetchedAt: new Date().toISOString(), expiresAt: Date.now() + NEWS_CACHE_TTL_MS };
    return res.json({ source: 'TechCrunch Startups', sourceUrl: 'https://techcrunch.com/category/startups/', ...newsCache, stale: false });
  } catch (error) {
    console.error('Startup news feed unavailable:', error.message);
    return res.status(newsCache.entries.length ? 200 : 503).json({
      source: 'TechCrunch Startups', sourceUrl: 'https://techcrunch.com/category/startups/', fetchedAt: newsCache.fetchedAt,
      stale: newsCache.entries.length > 0,
      entries: newsCache.entries,
      error: newsCache.entries.length ? 'Could not fetch current startup news. Showing the last cached updates.' : 'Current startup news is temporarily unavailable. Try Refresh now again shortly.',
    });
  }
});

router.get('/updates', async (req, res) => {
  const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
  if (!forceRefresh && cache.entries.length && Date.now() < cache.expiresAt) {
    return res.json({ source: 'SEC EDGAR', sourceUrl: 'https://www.sec.gov/search-filings', fetchedAt: cache.fetchedAt, stale: false, entries: cache.entries });
  }
  try {
    const response = await fetch(FEED_URL, {
      headers: { 'User-Agent': process.env.SEC_USER_AGENT || 'StartupForge/1.0 (local public filing feed; configure SEC_USER_AGENT for contact)' , Accept: 'application/atom+xml, application/xml, text/xml' },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error(`SEC feed returned HTTP ${response.status}`);
    const xml = await response.text();
    const entries = parseAtom(xml).slice(0, 30);
    if (!entries.length) throw new Error('SEC feed contained no parseable entries');
    cache = { entries, fetchedAt: new Date().toISOString(), expiresAt: Date.now() + CACHE_TTL_MS, stale: false };
    return res.json({ source: 'SEC EDGAR', sourceUrl: 'https://www.sec.gov/search-filings', ...cache, stale: false });
  } catch (error) {
    console.error('SEC Form D feed unavailable:', error.message);
    return res.status(cache.entries.length ? 200 : 503).json({
      source: 'SEC EDGAR', sourceUrl: 'https://www.sec.gov/search-filings', fetchedAt: cache.fetchedAt,
      stale: cache.entries.length > 0, entries: cache.entries,
      error: cache.entries.length ? undefined : 'SEC filing feed is temporarily unavailable. Use the SEC source link to view current filings.',
    });
  }
});

module.exports = router;
