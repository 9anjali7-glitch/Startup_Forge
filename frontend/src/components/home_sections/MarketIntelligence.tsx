import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUpRight, BarChart3, ExternalLink, Newspaper, X, RefreshCw, TrendingUp, Activity } from 'lucide-react';
import { apiFetch } from '../../apiFetch';

type MarketNewsEntry = { title: string; url: string; publishedAt: string; source: string; summary: string };
type MarketNewsFeed = { entries: MarketNewsEntry[]; fetchedAt: string | null; stale: boolean; error?: string };
type TreasuryRecord = { date: string; threeMonth: number | null; twoYear: number | null; tenYear: number | null; spread10y3m: number | null };
type TreasuryRatesFeed = { records: TreasuryRecord[]; fetchedAt: string | null; sourceUrl: string; stale: boolean; error?: string };

const marketTerms: Array<[RegExp, string]> = [
  [/\bform d\b/i, 'Form D is a notice that a company says it is raising money privately. It is not the SEC approving the company or verifying the deal details.'],
  [/\b(yield curve|treasury yield|interest rate|rates)\b/i, 'A Treasury yield is the interest rate investors can get from U.S. government bonds. Higher yields can make borrowing costlier and can make investors compare risky startup investments with safer bonds.'],
  [/\b(series a|series b|seed round|funding round|venture capital|raised|funding)\b/i, 'A funding round is money a company receives from investors. The amount alone does not tell you the company’s valuation, investor rights, or whether the business is healthy.'],
  [/\b(dilution|equity)\b/i, 'Dilution means each existing owner holds a smaller percentage after new shares are issued. The company may still become more valuable, so percentage ownership is only one part of the picture.'],
  [/\b(valuation|pre-money|post-money)\b/i, 'Valuation is the agreed estimate of what a company is worth for a deal. It is a negotiation figure, not a guaranteed sale price or proof of future performance.'],
  [/\b(runway|burn rate)\b/i, 'Runway is roughly how long a company can keep operating with its current cash. Burn rate is how much cash it spends each month beyond what it brings in.'],
  [/\b(inflation|cpi|consumer prices)\b/i, 'Inflation means prices are rising over time. CPI is one measure that tracks how prices change for a typical basket of goods and services.'],
  [/\b(exit|ipo|acquisition)\b/i, 'An exit is when investors may get a chance to sell their stake, often through a company sale or a public listing. It can take years and is never guaranteed.'],
];

function explainMarketQuestion(question: string, story?: MarketNewsEntry, rates?: TreasuryRecord) {
  if (story) {
    const summary = story.summary || story.title;
    const plain = summary
      .replace(/venture capital/gi, 'startup investment')
      .replace(/valuation/gi, 'estimated company value')
      .replace(/acquisition/gi, 'purchase of one company by another')
      .replace(/IPO/gi, 'stock market listing')
      .replace(/raised/gi, 'received investment')
      .replace(/funding round/gi, 'investment deal');
    const signal = /fund|raised|round|invest|venture/i.test(story.title + ' ' + summary)
      ? 'This may show where investors are putting money. Check the deal size, company stage, and whether the article confirms the terms.'
      : /rate|inflation|treasury|fed/i.test(story.title + ' ' + summary)
        ? 'This can affect borrowing costs and how investors compare risky startups with safer assets.'
        : 'This may be one useful signal about the sector, but one headline does not show whether a company is a good investment.';
    return `In simple words: ${plain}\n\nWhy investors may care: ${signal}\n\nA headline is only a starting point. Open the source and verify the date and details.`;
  }
  const term = marketTerms.find(([pattern]) => pattern.test(question));
  if (term) return term[1];
  if (/latest|this news|headline|story|market update|investor/i.test(question)) {
    if (rates?.tenYear !== null && rates?.tenYear !== undefined) {
      return `The latest Treasury data is dated ${rates.date}. The 10-year yield is ${rates.tenYear.toFixed(2)}% and the 3-month yield is ${rates.threeMonth?.toFixed(2) ?? 'not available'}%. Yields are interest rates on government debt; they help investors compare a safer return with riskier startup investments. This is context, not a buy or sell signal.`;
    }
  }
  return 'I can explain terms such as funding rounds, valuation, dilution, runway, Form D, inflation, and Treasury yields. Ask about one of those terms or use “Explain simply” on a headline.';
}

function formatYield(value: number | null | undefined) {
  return value === null || value === undefined ? '—' : `${value.toFixed(2)}%`;
}

function formatYieldChange(current: number | null | undefined, previous: number | null | undefined) {
  if (current === null || current === undefined || previous === null || previous === undefined) return 'No prior reading';
  const change = Number((current - previous).toFixed(2));
  return `${change > 0 ? '+' : ''}${change.toFixed(2)} pp vs prior session`;
}

type Insight = {
  category: string;
  title: string;
  metric: string;
  date: string;
  source: string;
  url: string;
  summary: string;
  founderTakeaway: string;
  investorTakeaway: string;
};

const insights: Insight[] = [
  {
    category: 'Global venture · Q3 2026', title: 'AI absorbed nearly two thirds of global venture dollars',
    metric: '$159B invested in Q3 · $102B went to AI · 27 $1B+ rounds', date: 'Crunchbase report · Oct 5, 2026',
    source: 'Crunchbase News · Global startup funding', url: 'https://news.crunchbase.com/venture/q3-2026-global-startup-funding-ai-billion-dollar-rounds-exits-data/',
    summary: 'Crunchbase counted $159 billion across nearly 6,000 funded startups in Q3. Investment fell 25% from Q2 but rose 53% year over year. AI companies raised about $102 billion, or 64% of the quarter’s total; 27 companies announced rounds of at least $1 billion.',
    founderTakeaway: 'Fundraising remains possible, but a handful of very large AI financings pull the headline totals upward. Show customer demand, retention, and runway in your own market rather than relying on broad venture totals.',
    investorTakeaway: 'Deal value is unusually concentrated. Separate mega-round exposure from the pace and pricing of ordinary seed, early-stage, and non-AI rounds.'
  },
  {
    category: 'United States · Q3 2026', title: 'Record venture totals mask a sharply uneven market',
    metric: '$515.8B U.S. deal value through Q3 · AI = 82.7%', date: 'PitchBook–NVCA Q3 monitor · Oct 2026',
    source: 'National Venture Capital Association', url: 'https://nvca.org/pitchbook-nvca-venture-monitor/',
    summary: 'The PitchBook–NVCA Venture Monitor reports U.S. venture deal value of $515.8 billion through September, already above the prior full-year record. AI accounted for 82.7% of deal value. The report also describes difficult fundraising for emerging and midsize managers and limited exits that constrain distributions.',
    founderTakeaway: 'Make your category, customer proof, and cash plan easy to assess. The record headline does not mean capital is broadly available across sectors or stages.',
    investorTakeaway: 'Review fund concentration, reserve needs, and portfolio exit timelines alongside the record deployment figure; fundraising conditions remain uneven.'
  },
  {
    category: 'Fintech · Q3 2026', title: 'Fintech deal activity hit a four-year low',
    metric: '$11B raised · 650 deals · 61% of funding went to mega-rounds', date: 'CB Insights · Oct 13, 2026',
    source: 'CB Insights · State of Fintech Q3’26', url: 'https://www.cbinsights.com/research/report/fintech-trends-q3-2026/',
    summary: 'CB Insights reports Q3 fintech funding of $11 billion, down 18% quarter over quarter, across 650 deals—the fewest in more than four years. Rounds above $100 million made up 4% of deals but 61% of funding. Its 2026-to-date median fintech deal was $5 million, up 19% year over year.',
    founderTakeaway: 'A smaller number of large rounds can leave early-stage teams competing for a narrower pool. Bring evidence on distribution, regulatory readiness, and path to efficient growth.',
    investorTakeaway: 'Look beneath aggregate dollars: the median deal rose while deal count fell. Compare stage and geography before treating the sector total as a single trend.'
  },
  {
    category: 'AI public markets · Oct 26, 2026', title: 'Anthropic’s public S-1 puts growth and spending under scrutiny',
    metric: '$16.3B first-half revenue · $693M operating loss · $80.7B net loss', date: 'SEC filing · Oct 26, 2026',
    source: 'U.S. Securities and Exchange Commission · Form S-1', url: 'https://www.sec.gov/Archives/edgar/data/2130357/000162828026067168/anthropicpbc-sx1.htm',
    summary: 'Anthropic filed a proposed IPO registration statement on October 26. The S-1 reports first-half 2026 revenue of $16.286 billion and an operating loss of $693 million. It reports a much larger $80.748 billion net loss, driven primarily by a $72.388 billion non-cash change in the fair value of convertible notes, derivative liabilities, and SAFEs. The filing also reports $1.618 billion of adjusted operating income, a non-GAAP measure.',
    founderTakeaway: 'The filing shows why revenue, operating results, cash needs, and financing-accounting effects should be read separately. Public-market scrutiny rewards clear, reconcilable metrics.',
    investorTakeaway: 'Read the audited statements and risk factors directly. The headline net loss is not the operating loss; adjusted figures are non-GAAP and should be compared with GAAP results.'
  }
];

export function MarketIntelligence({ compact = false }: { compact?: boolean }) {
  const [selected, setSelected] = useState<Insight | null>(null);
  const [live, setLive] = useState<{ entries: { title: string; url: string; filedAt: string | null; summary: string }[]; fetchedAt: string | null; stale: boolean; error?: string } | null>(null);
  const [news, setNews] = useState<MarketNewsFeed>({ entries: [], fetchedAt: null, stale: false });
  const [rates, setRates] = useState<TreasuryRatesFeed>({ records: [], fetchedAt: null, sourceUrl: 'https://home.treasury.gov/resource-center/data-chart-center/interest-rates', stale: false });
  const [guideQuestion, setGuideQuestion] = useState('');
  const [guideAnswer, setGuideAnswer] = useState('');
  const [explainedStory, setExplainedStory] = useState<MarketNewsEntry | undefined>();
  const [refreshing, setRefreshing] = useState(false);
  const lastAutomaticRefresh = useRef(0);
  const refreshMarketData = useCallback(async (force = false) => {
    setRefreshing(true);
    lastAutomaticRefresh.current = Date.now();
    const apiUrl = import.meta.env.VITE_API_URL || 'http://localhost:3000';
    const suffix = force ? '?refresh=1' : '';
    const requestOptions = { signal: AbortSignal.timeout(12000) };
    const loadFilings = async () => {
      try {
        const response = await apiFetch(`${apiUrl}/api/market/updates${suffix}`, requestOptions);
        const data = await response.json();
        if (!response.ok && !data.entries?.length) throw new Error(data.error || 'Live SEC filings are temporarily unavailable.');
        setLive(data);
      } catch (error) {
        const message = error instanceof Error ? error.message : 'SEC feed unavailable.';
        setLive(previous => previous ? { ...previous, stale: true, error: message } : { entries: [], fetchedAt: null, stale: true, error: message });
      }
    };
    const loadNews = async () => {
      try {
        const response = await apiFetch(`${apiUrl}/api/market/news${suffix}`, requestOptions);
        const data = await response.json();
        if (!response.ok && !data.entries?.length) throw new Error(data.error || 'Startup news is temporarily unavailable.');
        setNews(data);
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Startup news feed unavailable.';
        setNews(previous => ({ ...previous, stale: true, error: message }));
      }
    };
    const loadRates = async () => {
      try {
        const response = await apiFetch(`${apiUrl}/api/market/rates${suffix}`, requestOptions);
        const data = await response.json();
        if (!response.ok && !data.records?.length) throw new Error(data.error || 'Treasury yields are temporarily unavailable.');
        setRates(data);
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Treasury data unavailable.';
        setRates(previous => ({ ...previous, stale: true, error: message }));
      }
    };
    try { await Promise.all([loadFilings(), loadNews(), loadRates()]); }
    finally { setRefreshing(false); }
  }, []);
  useEffect(() => {
    const refreshIfDue = () => {
      if (document.visibilityState === 'hidden' || Date.now() - lastAutomaticRefresh.current < 5 * 60 * 1000) return;
      void refreshMarketData();
    };
    refreshIfDue();
    const interval = window.setInterval(refreshIfDue, 30 * 1000);
    document.addEventListener('visibilitychange', refreshIfDue);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', refreshIfDue);
    };
  }, [refreshMarketData]);
  return (
    <section className="rounded-3xl border border-slate-200 bg-white shadow-sm flex flex-col min-h-[580px]">
      <div className="rounded-t-3xl border-b border-slate-100 bg-slate-950 px-5 py-5 text-white md:px-7">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3"><div className="rounded-2xl bg-indigo-100 p-3 ring-1 ring-indigo-200"><Newspaper className="h-5 w-5 text-indigo-950" /></div><div><div className="flex flex-wrap items-center gap-2"><h3 className="text-lg font-bold">Market Intelligence</h3><span className="rounded-full bg-emerald-300 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wider text-emerald-950 shadow-sm">{live?.fetchedAt ? `${live.stale ? 'Last source update' : 'SEC feed updated'} ${new Date(live.fetchedAt).toLocaleString()}` : 'SEC feed connecting'}</span></div><p className="mt-1 text-sm font-medium text-slate-100">Recent startup news, SEC filings and current funding conditions</p></div></div>
          <button type="button" onClick={() => refreshMarketData(true)} disabled={refreshing} className="inline-flex shrink-0 items-center gap-2 rounded-xl border border-white bg-white px-3 py-2 text-xs font-extrabold text-slate-950 shadow-sm transition-colors hover:bg-slate-100 disabled:opacity-60" aria-label="Refresh all market data"><RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />{refreshing ? 'Refreshing feeds' : 'Refresh now'}</button>
        </div>
        <div className="mt-5 rounded-2xl border border-slate-700 bg-slate-800 p-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><p className="text-[10px] font-bold uppercase tracking-wider text-slate-200">U.S. Treasury yields · investor environment</p><span className="text-[9px] text-slate-300">{rates.records[0] ? `As of ${new Date(rates.records[0].date + 'T00:00:00').toLocaleDateString()}` : 'Connecting to daily data'}</span></div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[['3-month', rates.records[0]?.threeMonth, rates.records[1]?.threeMonth], ['2-year', rates.records[0]?.twoYear, rates.records[1]?.twoYear], ['10-year', rates.records[0]?.tenYear, rates.records[1]?.tenYear], ['10y − 3m spread', rates.records[0]?.spread10y3m, rates.records[1]?.spread10y3m]].map(([label, value, previous]) => <div key={String(label)} className="rounded-xl border border-slate-700 bg-slate-900/70 px-3 py-2"><p className="text-[9px] font-bold uppercase tracking-wide text-slate-300">{label}</p><p className="mt-0.5 text-sm font-bold text-white">{formatYield(value as number | null | undefined)}</p><p className="mt-0.5 text-[8px] text-slate-300">{formatYieldChange(value as number | null | undefined, previous as number | null | undefined)}</p></div>)}
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[9px] text-slate-300"><span>Government borrowing rates can influence startup funding costs and investor alternatives.</span><a href={rates.sourceUrl} target="_blank" rel="noreferrer" className="font-semibold underline decoration-slate-500 underline-offset-2">U.S. Treasury source</a></div>
          {rates.error && <p role="status" className="mt-2 text-[9px] text-amber-200">{rates.error}{rates.stale ? ' Showing cached rates.' : ''}</p>}
        </div>
      </div>
      <div className="space-y-5 p-4 md:p-6">
        <div className="rounded-2xl border border-indigo-100 bg-gradient-to-br from-indigo-50 to-sky-50 p-4 md:p-5">
          <div className="flex flex-wrap items-start justify-between gap-3"><div className="flex items-center gap-2"><span className="rounded-xl bg-white p-2 text-indigo-700 shadow-sm"><TrendingUp className="h-4 w-4" /></span><div><p className="text-xs font-bold text-indigo-950">Latest startup market updates</p><p className="mt-0.5 text-[10px] text-indigo-900/70">Recent reporting from TechCrunch Startups</p></div></div><span className="text-[10px] font-medium text-slate-500">{news.fetchedAt ? `${news.stale ? 'Last fetched' : 'Updated'} ${new Date(news.fetchedAt).toLocaleString()}` : 'Connecting to startup news'}</span></div>
          {news.error && <p role="status" className="mt-2 text-[10px] font-medium text-amber-800">{news.error}</p>}
          {news.entries.length ? <div className="mt-3 grid gap-2 sm:grid-cols-2">{news.entries.slice(0, compact ? 4 : 8).map((entry, index) => <div key={`${entry.url}-${index}`} className="flex min-w-0 flex-col gap-1 rounded-xl border border-indigo-100 bg-white/90 px-3 py-2.5"><span className="text-[9px] font-bold uppercase tracking-wide text-indigo-700">{entry.source} · {Number.isFinite(Date.parse(entry.publishedAt)) ? new Date(entry.publishedAt).toLocaleDateString() : 'Recent'}</span><a href={entry.url} target="_blank" rel="noreferrer" className="text-[11px] font-semibold leading-snug text-slate-900 hover:text-indigo-700">{entry.title}</a>{entry.summary && <span className="line-clamp-2 text-[10px] leading-relaxed text-slate-600">{entry.summary}</span>}<button type="button" onClick={() => { setExplainedStory(entry); setGuideQuestion('Explain this headline'); setGuideAnswer(explainMarketQuestion('', entry, rates.records[0])); }} className="mt-1 self-start text-[10px] font-bold text-indigo-700 hover:underline">Explain simply ↓</button></div>)}</div></div> : !news.error ? <p className="mt-3 text-[10px] text-slate-500">Loading current startup news…</p> : null}
        </div>
        <section aria-labelledby="market-guide-title" className="rounded-2xl border border-violet-100 bg-gradient-to-br from-violet-50 to-white p-4 md:p-5">
          <div className="flex items-start gap-3"><span className="rounded-xl bg-white p-2 text-violet-700 shadow-sm"><Activity className="h-4 w-4" /></span><div><h4 id="market-guide-title" className="text-xs font-bold text-violet-950">Market Guide · plain-language helper</h4><p className="mt-0.5 text-[10px] leading-relaxed text-violet-900/70">Ask about investing terms or tap “Explain simply” on a headline. Answers are beginner explanations, not personalized financial advice.</p></div></div>
          <form className="mt-3 flex flex-col gap-2 sm:flex-row" onSubmit={(event) => { event.preventDefault(); setExplainedStory(undefined); setGuideAnswer(explainMarketQuestion(guideQuestion, undefined, rates.records[0])); }}>
            <input value={guideQuestion} onChange={(event) => setGuideQuestion(event.target.value)} placeholder="Try: What is dilution?" aria-label="Ask the Market Guide" className="min-w-0 flex-1 rounded-xl border border-violet-200 bg-white px-3 py-2 text-xs text-slate-900 outline-none placeholder:text-slate-400 focus:border-violet-400 focus:ring-2 focus:ring-violet-100" />
            <button type="submit" className="rounded-xl bg-violet-700 px-4 py-2 text-xs font-bold text-white hover:bg-violet-800">Explain</button>
          </form>
          <div className="mt-2 flex flex-wrap gap-2">{['What is valuation?', 'What is a Treasury yield?', 'What is a Form D?'].map(prompt => <button key={prompt} type="button" onClick={() => { setGuideQuestion(prompt); setExplainedStory(undefined); setGuideAnswer(explainMarketQuestion(prompt, undefined, rates.records[0])); }} className="rounded-full border border-violet-200 bg-white px-3 py-1.5 text-[9px] font-semibold text-violet-800 hover:bg-violet-100">{prompt}</button>)}</div>
          {guideAnswer && <div aria-live="polite" className="mt-3 rounded-xl border border-violet-100 bg-white p-3 text-[11px] leading-relaxed text-slate-700 whitespace-pre-line"><p className="mb-1 font-bold text-violet-900">{explainedStory ? explainedStory.title : 'Simple explanation'}</p>{guideAnswer}</div>}
        </section>
        <div className="rounded-2xl border border-emerald-100 bg-gradient-to-br from-emerald-50 to-teal-50 p-4 md:p-5">
          <div className="flex flex-wrap items-start justify-between gap-3"><div className="flex items-center gap-2"><span className="rounded-xl bg-white p-2 text-emerald-700 shadow-sm"><Activity className="h-4 w-4" /></span><div><p className="text-xs font-bold text-emerald-950">Live SEC Form D notices</p><p className="mt-0.5 text-[10px] text-emerald-900/70">Recent issuer-filed exempt offering notices</p></div></div><a href="https://www.sec.gov/search-filings" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-2 text-[10px] font-bold text-emerald-800 shadow-sm hover:bg-emerald-100">Open EDGAR <ExternalLink className="h-3 w-3" /></a></div>
          <p className="mt-3 text-[10px] leading-relaxed text-slate-600">{live?.fetchedAt ? `${live.stale ? 'Last successful refresh' : 'Feed refreshed'} ${new Date(live.fetchedAt).toLocaleString()}. ` : 'Connecting to EDGAR. '}Form D is an issuer notice, not SEC approval or confirmation of deal terms, and it does not cover every venture round.</p>
          {live?.error && <p role="status" className="mt-2 text-[10px] font-medium text-amber-800">{live.error}{live.stale ? ' Showing the last cached feed.' : ''}</p>}
          {live?.entries?.length ? <div className="mt-3 grid gap-2 sm:grid-cols-2">{live.entries.slice(0, compact ? 3 : 6).map((entry, index) => <a key={`${entry.url}-${index}`} href={entry.url} target="_blank" rel="noreferrer" className="flex min-w-0 items-center justify-between gap-3 rounded-xl border border-emerald-100 bg-white/90 px-3 py-2.5 transition hover:border-emerald-300"><span className="truncate text-[10px] font-semibold text-slate-800">{entry.title}</span><span className="shrink-0 text-[9px] text-slate-500">{entry.filedAt && Number.isFinite(Date.parse(entry.filedAt)) ? new Date(entry.filedAt).toLocaleDateString() : 'EDGAR'} <ExternalLink className="inline h-3 w-3" /></span></a>)}</div> : !live?.error ? <p className="mt-3 text-[10px] text-slate-500">Loading current filings…</p> : null}
        </div>
        <div className="flex items-center gap-2 px-1"><TrendingUp className="h-4 w-4 text-indigo-600"/><div><h4 className="text-sm font-bold text-slate-900">Dated research snapshots</h4><p className="text-[10px] text-slate-500">Both live feeds check for updates every five minutes while this panel is open. Use Refresh now to fetch them immediately.</p></div></div>
        <div className={`grid grid-cols-1 gap-3 ${compact ? '' : 'md:grid-cols-2'}`}>
          {insights.map((item, index) => (
            <button key={item.title} type="button" onClick={() => setSelected(item)} className="group w-full rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm transition duration-200 hover:-translate-y-0.5 hover:border-indigo-200 hover:shadow-md focus:outline-none focus:ring-2 focus:ring-indigo-400 md:p-5">
              <div className="flex items-start justify-between gap-3"><span className="rounded-full bg-indigo-50 px-2.5 py-1 text-[9px] font-bold uppercase tracking-wide text-indigo-800">{item.category}</span><span className="rounded-lg bg-slate-50 p-1.5 text-slate-400 transition group-hover:bg-indigo-50 group-hover:text-indigo-700"><ArrowUpRight className="h-4 w-4"/></span></div>
              <p className="mt-3 text-sm font-bold leading-snug text-slate-900">{item.title}</p>
              <div className="mt-3 rounded-xl bg-slate-50 px-3 py-2.5"><p className="flex items-start gap-2 text-xs font-bold leading-relaxed text-emerald-800"><BarChart3 className="mt-0.5 h-4 w-4 shrink-0"/>{item.metric}</p></div>
              <p className="mt-3 text-[10px] font-semibold text-slate-500">{item.source}</p><p className="mt-0.5 text-[9px] text-slate-400">{item.date}</p>
              <p className="mt-3 text-[10px] font-bold text-indigo-700">Open brief · founder and investor context</p>
            </button>
          ))}
        </div>
        <p className="px-1 text-[10px] leading-relaxed text-slate-400">Research briefs are dated snapshots, not live market quotes. Metrics follow the definitions and coverage of each named source; compare methodology before combining datasets.</p>
      </div>
      {selected && <div className="fixed inset-0 z-[120] bg-slate-950/50 backdrop-blur-sm flex items-center justify-center p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) setSelected(null); }}>
        <article role="dialog" aria-modal="true" aria-labelledby="market-brief-title" className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white shadow-2xl">
          <div className="sticky top-0 flex items-start justify-between gap-4 border-b border-slate-100 bg-white p-5"><div><span className="text-[10px] font-bold uppercase tracking-widest text-indigo-700">{selected.category}</span><h2 id="market-brief-title" className="mt-1 text-lg font-bold text-slate-900">{selected.title}</h2><p className="mt-1 text-xs text-slate-500">{selected.source} · {selected.date}</p></div><button type="button" aria-label="Close market brief" onClick={() => setSelected(null)} className="p-2 rounded-lg hover:bg-slate-100"><X className="w-5 h-5"/></button></div>
          <div className="space-y-5 p-5"><div className="rounded-xl bg-emerald-50 p-4"><div className="text-[10px] font-bold uppercase tracking-wide text-emerald-800">Reported signal</div><p className="mt-1 text-sm font-semibold text-emerald-950">{selected.metric}</p></div><p className="text-sm leading-relaxed text-slate-700">{selected.summary}</p><div className="grid gap-3 md:grid-cols-2"><div className="rounded-xl border border-slate-200 p-4"><h3 className="text-xs font-bold uppercase tracking-wide text-slate-800">For founders</h3><p className="mt-2 text-xs leading-relaxed text-slate-600">{selected.founderTakeaway}</p></div><div className="rounded-xl border border-slate-200 p-4"><h3 className="text-xs font-bold uppercase tracking-wide text-slate-800">For investors</h3><p className="mt-2 text-xs leading-relaxed text-slate-600">{selected.investorTakeaway}</p></div></div><a href={selected.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-bold text-white hover:bg-indigo-700">Read source <ExternalLink className="w-3.5 h-3.5"/></a><p className="text-[10px] text-slate-400">This is a dated research snapshot, not live news or investment advice. Verify source data before making decisions.</p></div>
        </article>
      </div>}
    </section>
  );
}


