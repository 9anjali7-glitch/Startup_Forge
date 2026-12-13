import React, { useState, useEffect } from 'react';
import { User } from '../App';
import investorsData from '../data/investors.json';
import foundersData from '../data/founders.json';
import { SearchResultsDropdown } from './SearchResultsDropdown';
import { Bell, MessageSquare, BrainCircuit, Sparkles, Home, X, ArrowUpRight, Users } from 'lucide-react';
import { Drawer } from 'vaul';
import { apiFetch, getAuthToken } from '../apiFetch';
import { useUnreadBadges } from '../useUnreadBadges';

// Import newly extracted components
import { ChatPanel } from './home_sections/ChatPanel';
import { FoundersPanel } from './home_sections/FoundersPanel';
import { NewsPanel } from './home_sections/NewsPanel';
import { StatsPanel } from './home_sections/StatsPanel';

type HomePageProps = {
  currentUser: User;
  onNavigate: (page: string, userId?: string) => void;
  onSearch: (query: string) => void;
  onQueryChange?: (query: string) => void;
  ragResults?: {
    founders: { text: string; id: string }[];
    investors: { text: string; id: string }[];
  };
  isSearching?: boolean;
  onCheckConflict?: (investor: string, company: string) => void;
};

const directoryFounders = (foundersData as any[]).slice(0, 10).map((founder, index) => {
  const latestRound = Array.isArray(founder.fundingHistory) ? founder.fundingHistory[founder.fundingHistory.length - 1] : undefined;
  return {
    id: `founder-${index}`,
    name: founder.name,
    company: founder.company,
    round: latestRound?.round,
    year: latestRound?.year,
    umbrella: founder.primaryDomain || founder.secondaryDomain || founder.domain,
    avatar: founder.avatar || undefined,
  };
});

const directoryInvestors = (investorsData as any[]).slice(0, 10).map((investor) => ({
  id: `investor-${investor.id}`,
  name: investor.name,
  company: investor.firm_name,
  round: investor.investmentStage,
  umbrella: investor.primaryDomain || investor.secondaryDomain,
  avatar: investor.avatar || undefined,
}));

export function HomePage({ currentUser, onNavigate, onSearch, onQueryChange, ragResults, isSearching, onCheckConflict }: HomePageProps) {
  const isFounderDashboard = currentUser.role === 'founder';
  const { unreadAlerts, unreadInbox } = useUnreadBadges(String(currentUser?.id || ''));
  const [searchQuery, setSearchQuery] = useState('');
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [topFounders, setTopFounders] = useState<any[]>(directoryFounders);
  const featuredProfiles = isFounderDashboard ? directoryInvestors : topFounders;
  const [topFoundersLoading, setTopFoundersLoading] = useState(false);
  const [topFoundersError, setTopFoundersError] = useState<string | null>(null);
  const [founderRetry, setFounderRetry] = useState(0);
  const [investedCompanies, setInvestedCompanies] = useState<any[]>([]);

  // COI State
  const [coiCompanyName, setCoiCompanyName] = useState(currentUser.role === 'founder' ? currentUser.company || '' : '');
  const [coiInvestorName, setCoiInvestorName] = useState(currentUser.role === 'investor' ? currentUser.name || '' : '');
  const [coiSuggestions, setCoiSuggestions] = useState<any[]>([]);
  const [showCoiSuggestions, setShowCoiSuggestions] = useState(false);

  // Find Investors State
  const [investorMatches, setInvestorMatches] = useState<any[]>([]);
  const [showFindInvestorsModal, setShowFindInvestorsModal] = useState(false);
  const [isFindingInvestors, setIsFindingInvestors] = useState(false);
  const [investorMatchError, setInvestorMatchError] = useState<string | null>(null);

  // Mobile Drawer State
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [isStatsOpen, setIsStatsOpen] = useState(false);

  const handleFindInvestors = () => {
    const fallbackMatches = isFounderDashboard
      ? directoryInvestors.slice(0, 3).map((investor) => ({
          name: investor.name,
          profileId: investor.id,
          profileName: investor.name,
          profileHeadline: investor.company,
          safety_label: 'Directory profile',
          match_score: null,
          confidence_score: null,
          activity_volatility: null,
        }))
      : directoryFounders.slice(0, 3).map((founder) => ({
          name: founder.name,
          profileId: founder.id,
          profileName: founder.name,
          profileHeadline: founder.company,
          safety_label: 'Directory profile',
          match_score: null,
          confidence_score: null,
          activity_volatility: null,
        }));
    setInvestorMatches(fallbackMatches);
    setInvestorMatchError(isFounderDashboard
      ? 'Investor directory profiles only: fit scores are not shown because current mandates are not verified.'
      : 'Founder directory profiles only: funding details should be checked against primary sources.');
    setShowFindInvestorsModal(true);
  };

  // Auto-search for COI companies
  useEffect(() => {
    const fetchSuggestions = async () => {
      if (coiCompanyName.length < 2) {
        setCoiSuggestions([]);
        return;
      }
      try {
        const ragUrl = import.meta.env.VITE_RAG_API_URL || 'http://localhost:8000';
        const res = await apiFetch(`${ragUrl}/search/founders`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: coiCompanyName, top_k: 3 })
        });
        if (!res.ok) throw new Error(`Company search returned ${res.status}`);
        const data = await res.json();
        if (data.results) {
          const suggestions = data.results.map((result: any) => {
            const match = String(result.text || '').match(/(?:^|\\.\\s*)Company:\\s*([^.]*)/i);
            return match?.[1]?.trim() ? { id: result.id, name: match[1].trim() } : null;
          }).filter(Boolean);
          setCoiSuggestions(suggestions);
        }
      } catch (err) {
        console.error("COI Search Error", err);
      }
    };
    const timeoutId = setTimeout(fetchSuggestions, 300);
    return () => clearTimeout(timeoutId);
  }, [coiCompanyName]);

  useEffect(() => {
    // Fetch Dynamic Founder Data based on User Domain
    const fetchFounders = async () => {
      setTopFoundersError(null);
      try {
        const apiUrl = import.meta.env.VITE_API_URL || 'http://localhost:3000';
        const res = await apiFetch(`${apiUrl}/api/founders/rising`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId: currentUser.id, role: currentUser.role }),
          signal: AbortSignal.timeout(8000),
        });
        const data = await res.json();
        if (!res.ok || !data.success || !Array.isArray(data.founders)) throw new Error(data.error || 'Founder profiles could not be loaded.');
        setTopFounders(data.founders.length ? data.founders : directoryFounders);
      } catch (err) {
        console.error('Error loading founder profiles:', err);
        setTopFounders(directoryFounders);
        setTopFoundersError(null);
      }
    };

    // Fetch Investments
    const fetchInvestments = async () => {
      try {
        const apiUrl = import.meta.env.VITE_API_URL || 'http://localhost:3000';
        const route = currentUser.isDemo ? '/api/demo-investments' : '/api/investments';
        const res = await apiFetch(`${apiUrl}${route}/updates`, {
          headers: { 'x-user-id': currentUser.id }
        });
        const data = await res.json();
        if (Array.isArray(data)) setInvestedCompanies(data);
      } catch (e) { console.error(e); }
    };

    const refreshInvestments = () => { void fetchInvestments(); };

    if (currentUser.id) {
      if (!isFounderDashboard) fetchFounders();
      fetchInvestments();
    }
    const refreshInterval = window.setInterval(refreshInvestments, 30_000);
    window.addEventListener('startupforge:investment-updated', refreshInvestments);
    window.addEventListener('focus', refreshInvestments);
    const refreshOnVisible = () => { if (document.visibilityState === 'visible') refreshInvestments(); };
    document.addEventListener('visibilitychange', refreshOnVisible);
    return () => {
      window.clearInterval(refreshInterval);
      window.removeEventListener('startupforge:investment-updated', refreshInvestments);
      window.removeEventListener('focus', refreshInvestments);
      document.removeEventListener('visibilitychange', refreshOnVisible);
    };
  }, [currentUser.id, currentUser.role, currentUser.isDemo, founderRetry]);

  // Business & investing assistant state and per-account saved conversations.
  type AssistantMessage = { role: 'user' | 'assistant'; content: string };
  type AssistantConversation = { id: string; title: string; updatedAt: string; preview?: string };
  const [chatInput, setChatInput] = useState('');
  const [chatMessages, setChatMessages] = useState<AssistantMessage[]>([]);
  const [chatConversations, setChatConversations] = useState<AssistantConversation[]>([]);
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [isChatLoading, setIsChatLoading] = useState(false);
  const [isHistoryLoading, setIsHistoryLoading] = useState(false);
  const [chatHistoryError, setChatHistoryError] = useState('');

  const localChatStorageKey = `startupforge:assistant-history:${currentUser.role || 'member'}:${currentUser.id}`;
  const useLocalChatHistory = currentUser.isDemo === true || !getAuthToken();

  useEffect(() => {
    let active = true;
    setChatMessages([]);
    setChatConversations([]);
    setActiveChatId(null);
    setChatHistoryError('');
    if (!currentUser.id) return;

    const loadHistory = async () => {
      setIsHistoryLoading(true);
      try {
        if (useLocalChatHistory) {
          const saved = JSON.parse(window.localStorage.getItem(localChatStorageKey) || '[]');
          const conversations = Array.isArray(saved) ? saved : [];
          conversations.sort((a, b) => Date.parse(b.updatedAt || '') - Date.parse(a.updatedAt || ''));
          if (!active) return;
          setChatConversations(conversations.map(({ messages, ...item }: any) => item));
          const recent = conversations[0];
          if (recent) {
            setActiveChatId(recent.id);
            setChatMessages(Array.isArray(recent.messages) ? recent.messages : []);
          }
          return;
        }
        const apiUrl = import.meta.env.VITE_API_URL || 'http://localhost:3000';
        const response = await apiFetch(`${apiUrl}/api/assistant-chats`, { signal: AbortSignal.timeout(12000) });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || 'Saved chats are unavailable.');
        const conversations = Array.isArray(data.conversations) ? data.conversations : [];
        if (!active) return;
        setChatConversations(conversations);
        const recent = conversations[0];
        if (recent) {
          const detailResponse = await apiFetch(`${apiUrl}/api/assistant-chats/${encodeURIComponent(recent.id)}`, { signal: AbortSignal.timeout(12000) });
          const detail = await detailResponse.json().catch(() => ({}));
          if (!detailResponse.ok) throw new Error(detail.error || 'The latest saved chat could not be opened.');
          if (active) {
            setActiveChatId(recent.id);
            setChatMessages(Array.isArray(detail.messages) ? detail.messages : []);
          }
        }
      } catch (error) {
        if (active) setChatHistoryError(error instanceof Error ? error.message : 'Saved chats are unavailable.');
      } finally {
        if (active) setIsHistoryLoading(false);
      }
    };
    void loadHistory();
    return () => { active = false; };
  }, [currentUser.id, currentUser.role, currentUser.isDemo]);

  const handleNewChat = () => {
    setActiveChatId(null);
    setChatMessages([]);
    setChatInput('');
    setChatHistoryError('');
  };

  const handleSelectChat = async (conversationId: string) => {
    if (!conversationId) return handleNewChat();
    if (conversationId === activeChatId || isChatLoading) return;
    setActiveChatId(conversationId);
    setChatMessages([]);
    setChatHistoryError('');
    setIsHistoryLoading(true);
    try {
      if (useLocalChatHistory) {
        const saved = JSON.parse(window.localStorage.getItem(localChatStorageKey) || '[]');
        const conversation = saved.find((item: any) => item.id === conversationId);
        if (!conversation) throw new Error('Saved chat not found.');
        setChatMessages(Array.isArray(conversation.messages) ? conversation.messages : []);
        return;
      }
      const apiUrl = import.meta.env.VITE_API_URL || 'http://localhost:3000';
      const response = await apiFetch(`${apiUrl}/api/assistant-chats/${encodeURIComponent(conversationId)}`, { signal: AbortSignal.timeout(12000) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'That saved chat could not be opened.');
      setChatMessages(Array.isArray(data.messages) ? data.messages : []);
    } catch (error) {
      setChatHistoryError(error instanceof Error ? error.message : 'That saved chat could not be opened.');
    } finally {
      setIsHistoryLoading(false);
    }
  };

  const createChatForFirstTurn = async (firstMessage: string): Promise<string | null> => {
    const title = firstMessage.trim().replace(/\s+/g, ' ').slice(0, 120) || 'New chat';
    if (useLocalChatHistory) {
      const id = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `chat-${Date.now()}`;
      const conversation = { id, title, updatedAt: new Date().toISOString(), preview: firstMessage };
      setActiveChatId(id);
      setChatConversations(previous => [conversation, ...previous.filter(item => item.id !== id)]);
      return id;
    }
    const apiUrl = import.meta.env.VITE_API_URL || 'http://localhost:3000';
    const response = await apiFetch(`${apiUrl}/api/assistant-chats`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title }),
      signal: AbortSignal.timeout(12000),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.conversation?.id) throw new Error(data.error || 'A new chat could not be saved.');
    const conversation = data.conversation as AssistantConversation;
    setActiveChatId(conversation.id);
    setChatConversations(previous => [conversation, ...previous.filter(item => item.id !== conversation.id)]);
    return conversation.id;
  };

  const saveAssistantTurn = async (conversationId: string, userMessage: string, assistantMessage: string, allMessages: AssistantMessage[]) => {
    if (useLocalChatHistory) {
      const existing = JSON.parse(window.localStorage.getItem(localChatStorageKey) || '[]');
      const previous = Array.isArray(existing) ? existing : [];
      const priorConversation = previous.find((item: any) => item.id === conversationId);
      const title = priorConversation?.title && priorConversation.title !== 'New chat'
        ? priorConversation.title
        : userMessage.trim().replace(/\s+/g, ' ').slice(0, 120);
      const saved = { id: conversationId, title, updatedAt: new Date().toISOString(), preview: assistantMessage, messages: allMessages };
      const next = [saved, ...previous.filter((item: any) => item.id !== conversationId)].slice(0, 50);
      window.localStorage.setItem(localChatStorageKey, JSON.stringify(next));
      setChatConversations(next.map(({ messages, ...item }: any) => item));
      return;
    }
    const apiUrl = import.meta.env.VITE_API_URL || 'http://localhost:3000';
    const response = await apiFetch(`${apiUrl}/api/assistant-chats/${encodeURIComponent(conversationId)}/turn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userMessage, assistantMessage }),
      signal: AbortSignal.timeout(12000),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'This reply could not be saved.');
    const saved = data.conversation as AssistantConversation;
    setChatConversations(previous => [saved, ...previous.filter(item => item.id !== saved.id)]);
  };

  const handleChatSubmit = async (e?: React.FormEvent | string) => {
    if (typeof e !== 'string') e?.preventDefault();
    const userMsg = typeof e === 'string' ? e : chatInput;
    if (!userMsg.trim() || isChatLoading) return;
    const cleanUserMessage = userMsg.trim();
    const priorMessages = chatMessages;
    const nextMessages = [...priorMessages, { role: 'user' as const, content: cleanUserMessage }];
    setChatMessages(nextMessages);
    setChatInput('');
    setIsChatLoading(true);
    setChatHistoryError('');

    const conversationIdPromise = activeChatId
      ? Promise.resolve(activeChatId)
      : createChatForFirstTurn(cleanUserMessage).catch(error => {
          setChatHistoryError(error instanceof Error ? error.message : 'This chat could not be saved.');
          return null;
        });

    let assistantReply = '';
    try {
      const ragUrl = import.meta.env.VITE_RAG_API_URL || 'http://localhost:8000';
      const res = await apiFetch(`${ragUrl}/business/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: cleanUserMessage,
          history: nextMessages.slice(-8),
          userContext: `Account role: ${currentUser.role}. Give practical guidance for this founder or investor in the StartupForge app.`
        }),
        signal: AbortSignal.timeout(20000),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || data.error || `Assistant request failed (${res.status})`);
      assistantReply = typeof data.response === 'string' && data.response.trim()
        ? data.response.trim()
        : "I couldn't generate a reply. Please try again.";
    } catch (err) {
      console.error('Business AI Error:', err);
      assistantReply = err instanceof Error
        ? `The assistant could not respond just now (${err.message}). Please try again in a moment.`
        : 'The assistant could not respond just now. Please try again in a moment.';
    }

    const completeMessages = [...nextMessages, { role: 'assistant' as const, content: assistantReply }];
    setChatMessages(completeMessages);
    try {
      const conversationId = await conversationIdPromise;
      if (conversationId) await saveAssistantTurn(conversationId, cleanUserMessage, assistantReply, completeMessages);
    } catch (error) {
      setChatHistoryError(error instanceof Error ? error.message : 'This chat could not be saved.');
    } finally {
      setIsChatLoading(false);
    }
  };

  // Toggle Search on mobile
  const [isSearchExpanded, setIsSearchExpanded] = useState(false);

  // Close search when clicking outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (isSearchExpanded && !target.closest('.search-container')) {
        setIsSearchExpanded(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isSearchExpanded]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSearch(searchQuery);
    setIsSearchExpanded(false);
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col font-sans overflow-x-hidden">
      {/* --- Fixed Header --- */}
      <div className="bg-white px-4 md:px-8 py-3 md:py-6 shadow-sm border-b border-slate-100 z-50 flex-shrink-0 relative">
        <div className="flex items-center justify-between gap-4 w-full h-14 md:h-24">

          {/* Desktop Profile (Hidden on Mobile as requested "only search bar") */}
          <button
            onClick={() => setShowProfileModal(true)}
            className="hidden md:flex items-center gap-4 hover:bg-slate-50 p-2 rounded-xl transition-all group flex-shrink-0 min-w-52"
          >
            <div className="relative">
              <img
                src={currentUser.avatar}
                alt={currentUser.name}
                className="w-14 h-14 rounded-full border-2 border-gray-100 group-hover:border-slate-300 transition-colors object-cover"
              />
              <div className="absolute bottom-0 right-0 w-3.5 h-3.5 bg-green-500 border-2 border-white rounded-full"></div>
            </div>
            <div className="flex flex-col items-start">
              <span className="text-lg font-bold text-gray-900 leading-tight group-hover:text-slate-800"><b>{currentUser.name}</b></span>
              <span className="text-xs text-gray-500 font-medium"><b>View Profile</b></span>
            </div>
          </button>

          {/* Mobile Profile Icon (Small, for access) - User said "only search bar at top", but we need a way to open profile. 
              I'll keep it very subtle or integrate into search? 
              Actually, I'll hide it from header and assume User Profile is accessible via "Network" or another means, OR just keep it as a small avatar.
              Let's keep small avatar for UX safety, but prioritize Search.
          */}
          <button
            onClick={() => setShowProfileModal(true)}
            className="md:hidden flex-shrink-0"
          >
            <img src={currentUser.avatar} className="w-8 h-8 rounded-full border border-gray-200" />
          </button>


          {/* Search */}
          <div className="flex-1 flex justify-center max-w-3xl px-0 md:px-8 relative">
            <form onSubmit={handleSearchSubmit} className="relative w-full group search-container">

              {/* Search Input */}
              <div className="relative w-full">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none z-10">
                  <div className="bg-slate-800 p-1.5 md:p-2 rounded-xl">
                    <Sparkles className="h-3 w-3 md:h-5 md:w-5 text-white animate-pulse" />
                  </div>
                </div>
                <input
                  type="text"
                  className="w-full pl-10 pr-4 md:pl-20 md:pr-20 py-2.5 md:py-4 bg-slate-900 border border-slate-700 focus:border-slate-500 focus:ring-4 focus:ring-slate-800 rounded-xl md:rounded-2xl text-xs md:text-base transition-all placeholder-white font-medium outline-none shadow-sm text-white hover:shadow-md hover:border-slate-600 relative z-50"
                  placeholder="Ask anything..."
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    if (onQueryChange) onQueryChange(e.target.value);
                  }}
                />
                <div className="hidden md:flex absolute inset-y-0 right-4 items-center pointer-events-none z-50">
                  <div className="flex items-center gap-2">
                    <span className="text-gray-300 text-xs">|</span>
                    <kbd className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-slate-800 border border-slate-600 border-b-2 rounded-lg text-[10px] font-bold text-slate-300 tracking-wider">
                      ⌘ K
                    </kbd>
                  </div>
                </div>
              </div>
            </form>

            {/* RAG Search Results Dropdown */}
            {searchQuery.length >= 2 && ragResults && (
              <div className="absolute top-full left-0 right-0 md:left-8 md:right-8 z-[100] shadow-2xl rounded-xl mt-2">
                <SearchResultsDropdown
                  results={ragResults}
                  isVisible={true}
                  isLoading={isSearching || false}
                  onSelectResult={(id) => onNavigate('profile', id)}
                />
              </div>
            )}
          </div>

          {/* Desktop Nav Icons */}
          <div className="hidden lg:flex items-center gap-2 flex-shrink-0">
            <ActionItem icon={<Home />} label="Home" onClick={() => onNavigate('home')} active={true} />
            <ActionItem icon={<Users />} label="Network" onClick={() => onNavigate('network')} />
            <ActionItem icon={<Bell />} label="Alerts" badge={unreadAlerts > 0} onClick={() => onNavigate('notifications')} />
            <ActionItem icon={<MessageSquare />} label="Inbox" badge={unreadInbox > 0} onClick={() => onNavigate('messages')} />
            <ActionItem icon={<BrainCircuit />} label="Deep Analysis" onClick={() => onNavigate('conflict-report')} />
          </div>
        </div>
      </div>

      {/* --- Main Dashboard Content --- */}
      <div className="w-full px-0 md:px-6 pt-0 md:pt-6 pb-20 md:pb-8 flex-1 relative">
        <div className={`mb-4 rounded-2xl border px-5 py-5 md:px-7 md:py-6 ${isFounderDashboard ? 'border-indigo-100 bg-gradient-to-r from-indigo-50 to-white' : 'border-teal-100 bg-gradient-to-r from-teal-50 to-white'}`}>
          <p className={`text-xs font-bold uppercase tracking-[0.16em] ${isFounderDashboard ? 'text-indigo-700' : 'text-teal-700'}`}>{isFounderDashboard ? 'Founder Workspace' : 'Investor Workspace'}</p>
          <div className="mt-2 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h1 className="text-2xl md:text-3xl font-black tracking-tight text-slate-900">{isFounderDashboard ? 'Build your next funding round' : 'Discover companies worth backing'}</h1>
              <p className="mt-1 max-w-2xl text-sm text-slate-600">{isFounderDashboard ? 'Find relevant investors, prepare for fundraising, and follow market conditions.' : 'Explore founders, review reported investment activity, and follow market conditions.'}</p>
            </div>
            <button type="button" onClick={() => isFounderDashboard ? handleFindInvestors() : onNavigate('network')} className={`shrink-0 rounded-xl px-4 py-2.5 text-sm font-bold text-white shadow-sm transition-colors ${isFounderDashboard ? 'bg-indigo-700 hover:bg-indigo-800' : 'bg-teal-700 hover:bg-teal-800'}`}>{isFounderDashboard ? 'Find investors' : 'Browse founders'}</button>
          </div>
        </div>
        <div className="relative flex flex-row w-full gap-6 px-4 md:px-0 pt-4 md:pt-0 items-start">

          {/* COLUMN 1: RAG Chatbot (Desktop Only) */}
          <div className="hidden lg:flex lg:flex-[22] min-w-0 sticky top-4 h-[calc(100vh-2rem)]">
            <ChatPanel
              currentUser={currentUser}
              chatInput={chatInput}
              setChatInput={setChatInput}
              chatMessages={chatMessages}
              isChatLoading={isChatLoading}
              handleChatSubmit={handleChatSubmit}
              conversations={chatConversations}
              activeConversationId={activeChatId}
              historyLoading={isHistoryLoading}
              historyError={chatHistoryError}
              onSelectConversation={handleSelectChat}
              onNewConversation={handleNewChat}
            />
          </div>

          {/* Mobile Chat Drawer (Triggered by Floating Button) */}
          <Drawer.Root open={isChatOpen} onOpenChange={setIsChatOpen}>
            <Drawer.Portal>
              <Drawer.Overlay className="fixed inset-0 bg-black/40 z-[99]" onClick={() => setIsChatOpen(false)} />
              <Drawer.Content className="bg-white flex flex-col rounded-t-[20px] h-[85vh] fixed bottom-0 left-0 right-0 z-[100] outline-none">
                <div className="p-4 bg-white rounded-t-[20px] flex-1 flex flex-col h-full overflow-hidden">
                  <div className="w-12 h-1.5 bg-slate-200 rounded-full mx-auto mb-4 flex-shrink-0" />
                  <ChatPanel
                    currentUser={currentUser}
                    chatInput={chatInput}
                    setChatInput={setChatInput}
                    chatMessages={chatMessages}
                    isChatLoading={isChatLoading}
                    handleChatSubmit={handleChatSubmit}
                  />
                </div>
              </Drawer.Content>
            </Drawer.Portal>
          </Drawer.Root>


          {/* COLUMN 2: Feed + Stats (Mobile: Reordered) */}
          <div className="flex-[100] lg:flex-[54] min-w-0 pb-24 md:pb-0 scroll-smooth">
            <div className="flex flex-col gap-2 lg:gap-6">

              {/* 1. Founders Section (Top on Mobile) */}
              <div className="flex-shrink-0 min-h-[420px] lg:min-h-[400px] pt-2 lg:pt-0">
                <FoundersPanel topFounders={featuredProfiles} profileType={isFounderDashboard ? 'investor' : 'founder'} onNavigate={onNavigate} loading={!isFounderDashboard && topFoundersLoading} error={!isFounderDashboard ? topFoundersError : null} onRetry={() => setFounderRetry(value => value + 1)} />
              </div>

              {/* 2. Stats Section (Middle on Mobile, Right Column on Desktop) */}
              <div className="flex-shrink-0 lg:hidden min-h-0 pt-4 px-1 pb-4 bg-slate-50 border-t border-slate-100">
                <StatsPanel
                  currentUser={currentUser}
                  coiCompanyName={coiCompanyName}
                  setCoiCompanyName={setCoiCompanyName}
                  coiInvestorName={coiInvestorName}
                  setCoiInvestorName={setCoiInvestorName}
                  coiSuggestions={coiSuggestions}
                  showCoiSuggestions={showCoiSuggestions}
                  setShowCoiSuggestions={setShowCoiSuggestions}
                  onCheckConflict={onCheckConflict}
                  isFindingInvestors={isFindingInvestors}
                  handleFindInvestors={handleFindInvestors}
                  investedCompanies={investedCompanies}
                />
              </div>

              {/* 3. News Section (Bottom on Mobile) */}
              <div className="flex-shrink-0 min-h-[620px] border-t-[3px] border-slate-100 lg:border-none pt-4 lg:pt-0">
                <NewsPanel />
              </div>
            </div>
          </div>


          {/* COLUMN 3: Stats (Desktop Only) */}
          <div className="hidden lg:flex lg:flex-[20] min-w-0">
            <StatsPanel
              currentUser={currentUser}
              coiCompanyName={coiCompanyName}
              setCoiCompanyName={setCoiCompanyName}
              coiInvestorName={coiInvestorName}
              setCoiInvestorName={setCoiInvestorName}
              coiSuggestions={coiSuggestions}
              showCoiSuggestions={showCoiSuggestions}
              setShowCoiSuggestions={setShowCoiSuggestions}
              onCheckConflict={onCheckConflict}
              isFindingInvestors={isFindingInvestors}
              handleFindInvestors={handleFindInvestors}
              investedCompanies={investedCompanies}
            />
          </div>

        </div>
      </div>

      {/* --- Floating AI Assistant Button (Left Side) --- */}
      <div className="lg:hidden fixed left-4 bottom-24 z-[90]">
        <button
          onClick={() => setIsChatOpen(true)}
          className="w-12 h-12 bg-indigo-600 hover:bg-indigo-700 text-white rounded-full shadow-lg shadow-indigo-600/30 flex items-center justify-center transition-transform hover:scale-105 active:scale-95"
        >
          <Sparkles className="w-6 h-6" />
        </button>
      </div>

      {/* --- Mobile Bottom Nav --- */}
      <div className="lg:hidden fixed bottom-0 left-0 right-0 bg-white border-t border-slate-200 px-6 py-3 z-[80] flex justify-between items-center shadow-[0_-4px_10px_rgba(0,0,0,0.02)] safe-area-pb">
        <ActionItem icon={<Home />} label="Home" onClick={() => onNavigate('home')} active={true} />
        <ActionItem icon={<Users className="w-6 h-6" />} label="Network" onClick={() => onNavigate('network')} />
        <ActionItem icon={<BrainCircuit className="w-6 h-6" />} label="Analyze" onClick={() => onNavigate('conflict-report')} />
        <ActionItem icon={<Bell className="w-6 h-6" />} label="Alerts" badge={unreadAlerts > 0} onClick={() => onNavigate('notifications')} />
        <ActionItem icon={<MessageSquare className="w-6 h-6" />} label="Inbox" badge={unreadInbox > 0} onClick={() => onNavigate('messages')} />
      </div>

      {/* --- Profile Modal --- */}
      {showProfileModal && (
        <ProfileModal
          currentUser={currentUser}
          onClose={() => setShowProfileModal(false)}
          onNavigate={onNavigate}
        />
      )}

      {/* --- Find Investors Modal (Global) --- */}
      {showFindInvestorsModal && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200"
          onClick={() => setShowFindInvestorsModal(false)}
        >
          <div
            className="bg-white rounded-2xl w-[280px] shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200 relative flex flex-col max-h-[70vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-2 border-b border-slate-100 flex items-center justify-between bg-slate-50">
              <h3 className="font-bold text-sm text-slate-800 flex items-center gap-2">
                <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
                {isFounderDashboard ? 'Investor Profiles' : 'Founder Profiles'}
              </h3>
              <button
                onClick={() => setShowFindInvestorsModal(false)}
                className="p-1 hover:bg-slate-200 rounded-full transition-colors text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {(isFindingInvestors || investorMatchError) && (
              <div className="px-3 py-2 text-[10px] leading-relaxed text-slate-600 bg-indigo-50 border-b border-indigo-100" role="status">
                {isFindingInvestors ? (isFounderDashboard ? 'Checking investor fit…' : 'Loading founders…') : investorMatchError}
              </div>
            )}

            <div className="p-3 overflow-y-auto custom-scrollbar bg-slate-50/50">
              <div className="grid grid-cols-1 gap-2">
                {investorMatches.map((match, idx) => (
                  <div key={idx} className="bg-white p-2 rounded-lg border border-slate-200 shadow-sm hover:shadow-md transition-all flex flex-col gap-1.5 group">
                    <div className="flex items-start justify-between">
                      <div className="flex items-center gap-2">
                        <div className="w-8 h-8 rounded-full bg-slate-100 border border-slate-200 flex items-center justify-center text-xs font-bold text-slate-600">
                          {(match.profileName || match.name).charAt(0)}
                        </div>
                        <div className="min-w-0">
                          <h4 className="font-bold text-slate-900 leading-none text-xs truncate">{match.profileName || match.name}</h4>
                          {match.profileHeadline && <span className="block mt-1 text-[9px] text-slate-500 truncate">{match.profileHeadline}</span>}
                          <span className={`inline-block mt-0.5 text-[9px] font-bold px-1.5 py-0.5 rounded-full ${match.safety_label === 'Low Risk' ? 'bg-emerald-100 text-emerald-700' : match.safety_label === 'Moderate Risk' ? 'bg-amber-100 text-amber-700' : match.safety_label === 'Directory profile' ? 'bg-slate-100 text-slate-600' : 'bg-red-100 text-red-700'}`}>
                            {match.safety_label || 'Investor profile'}
                          </span>
                        </div>
                      </div>
                      <div className="flex flex-col items-end">
                        <span className="text-lg font-black text-indigo-600">{Number.isFinite(match.match_score) ? `${(match.match_score * 100).toFixed(0)}%` : '—'}</span>
                        <span className="text-[8px] uppercase font-bold text-slate-400 tracking-wider">{Number.isFinite(match.match_score) ? 'Match' : 'Profile'}</span>
                      </div>
                    </div>

                    <p className="text-[9px] text-slate-500">Public directory profile · fit not scored</p>

                    <button
                      onClick={() => {
                        if (!match.profileId) return;
                        setShowFindInvestorsModal(false);
                        onNavigate('profile', match.profileId);
                      }}
                      disabled={!match.profileId}
                      className="w-full mt-0.5 py-1.5 bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 disabled:cursor-not-allowed text-white rounded text-[10px] font-bold transition-colors shadow-sm"
                    >
                      View Profile
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// Sub-components
function ActionItem({ icon, label, onClick, badge, active }: { icon: any, label: string, onClick: () => void, badge?: boolean, active?: boolean }) {
  return (
    <button
      onClick={onClick}
      className={`flex flex-col items-center justify-center gap-1.5 p-2 rounded-2xl transition-all duration-300 group min-w-16 md:min-w-20 relative ${active ? 'bg-indigo-50/80' : 'hover:bg-slate-50'}`}
    >
      <div className={`relative transform transition-transform duration-300 ${active ? 'scale-105' : 'group-hover:scale-110'}`}>
        <div className={`p-1.5 rounded-xl transition-colors duration-300 ${active ? 'bg-indigo-100 text-indigo-600' : 'text-slate-400 group-hover:text-slate-700 bg-transparent'}`}>
          {React.cloneElement(icon, {
            strokeWidth: active ? 2.5 : 2,
            className: "w-5 h-5 md:w-6 md:h-6"
          })}
        </div>
        {badge && <span className="absolute -top-1 -right-1 w-2.5 h-2.5 md:w-3 md:h-3 bg-rose-500 rounded-full border-2 border-white shadow-sm animate-pulse"></span>}
      </div>
      <span className={`text-[9px] md:text-[11px] font-bold tracking-tight transition-colors duration-300 ${active ? 'text-indigo-700' : 'text-slate-400 group-hover:text-slate-600'}`}>{label}</span>
    </button>
  );
}

function ProfileModal({ currentUser, onClose, onNavigate }: { currentUser: User, onClose: () => void, onNavigate: (p: string) => void }) {
  const [growthData, setGrowthData] = useState<{ rate: number } | null>(null);

  useEffect(() => {
    // Fetch Growth Prediction
    const fetchGrowth = async () => {
      try {
        const res = await apiFetch(`http://localhost:3000/api/founders/growth/${currentUser.id}`);
        const data = await res.json();
        if (data.success) {
          setGrowthData({ rate: data.growth_rate });
        }
      } catch (e) {
        console.error("Failed to fetch growth", e);
      }
    };
    if (currentUser.role === 'founder') {
      fetchGrowth();
    }
  }, [currentUser.id]);

  const baseline = 0.10;
  const isPositive = growthData ? growthData.rate > baseline : false;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="bg-white rounded-2xl w-full max-w-md shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200 relative">
        <button onClick={onClose} className="absolute top-3 right-3 p-2 bg-black/10 hover:bg-black/20 text-white rounded-full transition-colors z-10 backdrop-blur-md">
          <X className="w-4 h-4" />
        </button>
        <div className="h-28 bg-gradient-to-r from-gray-800 to-gray-900"></div>
        <div className="px-6 pb-6 -mt-12 text-center">
          <img src={currentUser.avatar} alt={currentUser.name} className="w-24 h-24 rounded-full border-4 border-white shadow-md mx-auto object-cover bg-white" />
          <h2 className="mt-3 text-xl font-bold text-gray-900">{currentUser.name}</h2>

          {/* Growth Indicator */}
          {growthData && (
            <div className="flex items-center justify-center gap-2 mt-1 mb-2">
              <span className={`text-lg font-bold ${isPositive ? 'text-green-600' : 'text-slate-500'}`}>
                {(growthData.rate * 100).toFixed(0)}%
              </span>
              {isPositive && (
                <ArrowUpRight className="w-6 h-6 text-green-500 stroke-[3px]" />
              )}
            </div>
          )}

          <p className="text-sm text-gray-500 mb-4">{currentUser.headline}</p>
          <button onClick={() => { onClose(); onNavigate('profile'); }} className="w-full py-3 bg-gray-900 hover:bg-gray-800 text-white rounded-xl font-bold transition-all shadow-lg">
            View Full Profile
          </button>
        </div>
      </div>
    </div>
  );
}

