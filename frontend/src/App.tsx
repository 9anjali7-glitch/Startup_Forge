import { useState, useEffect, useRef } from 'react'; // Refresh
import Gun from 'gun/gun';
import 'gun/sea';
import 'gun/axe';

// Components
import { HomePage } from './components/HomePage';
import { ProfilePage } from './components/ProfilePage';
import { NavigationBar } from './components/NavigationBar';
import { MessagesPage } from './components/MessagesPage';
import { NetworkPage } from './components/NetworkPage';
import { NotificationsPage } from './components/NotificationsPage';
import { JobsPage } from './components/JobsPage';
import { CreatePostModal } from './components/CreatePostModal';
import ConflictReportPage from './components/ConflictReportPage';
import { LandingPage } from './components/LandingPage';
import { Toaster } from './components/ui/sonner';
import { ArrowLeft, LogOut } from 'lucide-react';
import { apiFetch, setAuthToken } from './apiFetch';
import { useAccountConnections } from './useAccountConnections';

// Import Data
import foundersData from './data/founders.json';
import investorsData from './data/investors.json';
export type User = {
  id: string;
  name: string;
  headline: string;
  avatar: string;
  coverImage: string;
  connections: number;
  about: string;
  experience: string;
  education: string;
  role?: string;
  isDemo?: boolean;
  // Enhanced Profile Data
  pastInvestments?: string;
  companyFunding?: string;
  investmentStage?: string;
  primaryDomain?: string;
  secondaryDomain?: string;
  website?: string;
  linkedin?: string;
  investmentThesis?: string;
  totalInvestmentsCount?: number;
  sourceConfidence?: string | number;
  publicConnections?: { name: string; relationship: string; source: string }[];
  otherLinks?: { label: string; url: string }[];
  isActive?: boolean;
  company?: string;
  location?: string;
  profileSource?: string;
  avatarSource?: string;
  dataStatus?: string;
  companyFoundedYear?: number;
  companyTenureLabel?: string;
  companyMaturity?: string;
  companyTrendSummary?: string;
  trendSource?: string;
  trendSources?: string[];
  fundingHistory?: { round: string; year: number; amount: number; source: string }[];
  investorFirmFoundedYear?: number;
  investorFirmTenureLabel?: string;
  investorFirmMaturity?: string;
  investmentTrendSummary?: string;
  firmHistorySource?: string;
  // Prediction Data
  valuation?: number;
  fundingYear?: number;
  fundingRound?: string;
  competitors?: string[];
  umbrella?: string[];
};

type DemoConnectionRequest = {
  id: string;
  senderId: string;
  senderRole: string;
  senderName: string;
  senderHeadline: string;
  senderAvatar: string;
  receiverId: string;
  receiverName: string;
  receiverAvatar: string;
  receiverHeadline: string;
  receiverRole: string;
  status: 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'CANCELLED';
  createdAt: string;
  respondedAt?: string;
};

const demoIdentityId = (role: string, name: string) =>
  `demo-${role.toLowerCase()}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`;

const demoDirectoryProfileId = (role: string, name: string) => {
  const normalizedName = name.trim().toLowerCase();
  if (role.toLowerCase() === 'founder') {
    const index = (foundersData as any[]).findIndex(profile => String(profile.name || '').trim().toLowerCase() === normalizedName);
    if (index >= 0) return `founder-${index}`;
  }
  const investor = (investorsData as any[]).find(profile => String(profile.name || '').trim().toLowerCase() === normalizedName);
  return investor ? `investor-${investor.id}` : demoIdentityId(role, name);
};

const cacheDemoConnectionActivity = (userId: string, direction: 'incoming' | 'outgoing', request: DemoConnectionRequest) => {
  const key = `startupforge:demo-connections:${userId}`;
  let current: { incoming: DemoConnectionRequest[]; accepted: DemoConnectionRequest[] } = { incoming: [], accepted: [] };
  try { current = { ...current, ...JSON.parse(localStorage.getItem(key) || '{}') }; } catch { /* Start with empty activity. */ }
  const update = (items: DemoConnectionRequest[], value: DemoConnectionRequest, keep: boolean) => {
    const filtered = items.filter(item => item.id !== value.id);
    return keep ? [...filtered, value] : filtered;
  };
  current.incoming = update(current.incoming, request, direction === 'incoming' && request.status === 'PENDING');
  current.accepted = update(current.accepted, request, direction === 'outgoing' && request.status === 'ACCEPTED');
  localStorage.setItem(key, JSON.stringify(current));
  window.dispatchEvent(new Event('startupforge:unread-changed'));
};

const getFounderProfile = (userId: string): User | undefined => {
  if (!userId.startsWith('founder-')) return undefined;
  const founder = (foundersData as any[])[Number(userId.slice('founder-'.length))];
  if (!founder) return undefined;
  return {
    id: userId,
    name: founder.name,
    headline: founder.headline || founder.company,
    avatar: founder.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(founder.name)}&background=e2e8f0&color=334155&size=256`,
    coverImage: 'https://images.unsplash.com/photo-1557683316-973673baf926?w=1200&h=400',
    connections: 0,
    about: founder.about || `${founder.name} is listed as a founder associated with ${founder.company}. Verify current role and company details at the linked source.`,
    experience: founder.experience || `${founder.company} — role details not provided.`,
    education: founder.education || 'Education was not listed in the available public profile sources.',
    role: 'founder',
    company: founder.company,
    pastInvestments: founder.pastInvestments,
    companyFunding: founder.companyFunding,
    primaryDomain: founder.primaryDomain || founder.domain,
    website: founder.website,
    linkedin: founder.linkedin,
    publicConnections: founder.publicConnections || [],
    otherLinks: founder.otherLinks || [],
    profileSource: founder.profileSource,
    avatarSource: founder.avatarSource,
    dataStatus: founder.dataStatus,
    companyFoundedYear: founder.companyFoundedYear,
    companyTenureLabel: founder.companyTenureLabel,
    companyMaturity: founder.companyMaturity,
    companyTrendSummary: founder.companyTrendSummary,
    trendSource: founder.trendSource,
    trendSources: founder.trendSources || (founder.trendSource ? [founder.trendSource] : []),
    fundingHistory: founder.fundingHistory || [],
  };
};

const getInvestorProfile = (userId: string): User | undefined => {
  if (!userId.startsWith('investor-')) return undefined;
  const investorId = Number(userId.slice('investor-'.length));
  const investor = (investorsData as any[]).find((entry) => entry.id === investorId);
  if (!investor) return undefined;
  return {
    id: userId,
    name: investor.name,
    headline: investor.headline || investor.firm_name,
    avatar: investor.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(investor.name)}&background=e2e8f0&color=334155&size=256`,
    coverImage: 'https://images.unsplash.com/photo-1557683316-973673baf926?w=1200&h=400',
    connections: 0,
    about: investor.about || `${investor.name} is a directory profile for ${investor.firm_name}. Treat this as a discovery lead; verify role, thesis, stage, check size, and current availability with the investor or fund before outreach.`,
    experience: investor.experience || investor.firm_name,
    education: investor.education || 'Education was not listed in the available public profile sources.',
    role: 'investor',
    company: investor.firm_name,
    pastInvestments: investor.pastInvestments,
    investmentStage: investor.investmentStage,
    primaryDomain: investor.primaryDomain,
    website: investor.website,
    linkedin: investor.linkedin,
    investmentThesis: investor.investmentThesis,
    totalInvestmentsCount: investor.totalInvestmentsCount,
    sourceConfidence: investor.sourceConfidence,
    publicConnections: investor.publicConnections || [],
    otherLinks: investor.otherLinks || [],
    location: investor.location,
    profileSource: investor.profileSource,
    avatarSource: investor.avatarSource,
    dataStatus: investor.dataStatus,
    investorFirmFoundedYear: investor.firmFoundedYear,
    investorFirmTenureLabel: investor.firmTenureLabel,
    investorFirmMaturity: investor.firmMaturity,
    investmentTrendSummary: investor.investmentTrendSummary,
    firmHistorySource: investor.firmHistorySource,
  };
};

export type Comment = {
  id: string;
  userId: string;
  userName: string;
  userAvatar: string;
  content: string;
  timestamp: string;
};

export type Post = {
  id: string;
  userId: string;
  userName: string;
  userHeadline: string;
  userAvatar: string;
  content: string;
  image?: string;
  attachment?: { type: 'video' | 'document'; data: string; name: string };
  likes: number;
  comments: Comment[];
  reposts: number;
  timestamp: string;
  liked: boolean;
  saved: boolean;
};

export type Message = {
  id: string;
  senderId: string;
  receiverId: string;
  content: string;
  timestamp: string;
  type: 'text' | 'voice' | 'image' | 'file';
  fileName?: string;
};

export type Conversation = {
  userId: string;
  userName: string;
  userAvatar: string;
  lastMessage: string;
  timestamp: string;
  unread: boolean;
};

// --- Main App ---
function App() {
  // Gun State
  const [gun, setGun] = useState<any>(null);
  const [gunUser, setGunUser] = useState<any>(null);
  const [userPair, setUserPair] = useState<any>(null); // SEA Keypair

  // UI State
  const [targetChatUserId, setTargetChatUserId] = useState<string | null>(null);
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [currentPage, setCurrentPage] = useState<'home' | 'profile' | 'messages' | 'network' | 'notifications' | 'jobs' | 'conflict-report'>('home');
  const [viewingUserId, setViewingUserId] = useState<string>('current-user');
  const [history, setHistory] = useState<string[]>(['home']);
  const [historyIndex, setHistoryIndex] = useState(0);
  const [showCreatePost, setShowCreatePost] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [extraSearchResults, setExtraSearchResults] = useState<User[]>([]);
  const [fetchedUser, setFetchedUser] = useState<User | null>(null);

  // RAG Search State
  const [isSearching, setIsSearching] = useState(false);
  const [ragResults, setRagResults] = useState<{ founders: { text: string; id: string }[], investors: { text: string; id: string }[] }>({ founders: [], investors: [] });
  const searchRequestId = useRef(0);
  const timeoutId = useRef<NodeJS.Timeout | null>(null);

  // COI State
  const [coiTarget, setCoiTarget] = useState<{ investor: string; company: string } | null>(null);

  // Domain State
  const [connectedUsers, setConnectedUsers] = useState<Set<string>>(new Set());
  const [followedUsers, setFollowedUsers] = useState<Set<string>>(new Set());
  const [demoIncomingRequests, setDemoIncomingRequests] = useState<DemoConnectionRequest[]>([]);
  const [demoOutgoingRequests, setDemoOutgoingRequests] = useState<DemoConnectionRequest[]>([]);

  const [currentUser, setCurrentUser] = useState<User>({
    id: '',
    name: '',
    headline: 'Startup Founder',
    avatar: 'https://cdn-icons-png.flaticon.com/512/149/149071.png',
    coverImage: 'https://images.unsplash.com/photo-1557683316-973673baf926?w=1200&h=400&fit=crop',
    connections: 0,
    about: 'Waiting for bio...',
    experience: '-',
    education: '-'
  });
  useAccountConnections(isLoggedIn, currentUser, setFollowedUsers, setConnectedUsers);

  // Hardcoded placeholders for now, will replace with API data
  const [users, setUsers] = useState<User[]>([
    {
      id: '2',
      name: 'Bill Gates',
      headline: 'Co-chair, Bill & Melinda Gates Foundation',
      avatar: 'https://cdn-icons-png.flaticon.com/512/147/147144.png',
      role: 'investor',
      connections: 500,
      coverImage: 'https://images.unsplash.com/photo-1557683316-973673baf926?w=1200',
      about: 'Philanthropist',
      experience: 'Microsoft',
      education: 'Harvard (Dropped out)'
    },
    {
      id: '3',
      name: 'Elon Musk',
      headline: 'CEO of Tesla, SpaceX',
      avatar: 'https://cdn-icons-png.flaticon.com/512/147/147142.png',
      role: 'founder',
      connections: 1000,
      coverImage: 'https://images.unsplash.com/photo-1557683316-973673baf926?w=1200',
      about: 'Mars Colonizer',
      experience: 'Zip2, PayPal, Tesla, SpaceX',
      education: 'UPenn'
    },
    {
      id: '4',
      name: 'Sam Altman',
      headline: 'CEO of OpenAI',
      avatar: 'https://cdn-icons-png.flaticon.com/512/147/147140.png',
      role: 'founder',
      connections: 800,
      coverImage: 'https://images.unsplash.com/photo-1557683316-973673baf926?w=1200',
      about: 'Building AGI',
      experience: 'Y Combinator',
      education: 'Stanford (Dropped out)'
    }
  ]);


  const [posts, setPosts] = useState<Post[]>([
    {
      id: 'post-1',
      userId: 'user-1',
      userName: 'Michael Chen',
      userHeadline: 'Software Engineer at Google | Full Stack Developer',
      userAvatar: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=400&h=400&fit=crop',
      content: '🚀 Excited to share that our team just launched a new feature that improves page load times by 40%! Big thanks to everyone involved. #webdev #performance',
      image: 'https://images.unsplash.com/photo-1555066931-4365d14bab8c?w=800&h=500&fit=crop',
      likes: 234,
      comments: [],
      reposts: 18,
      timestamp: '2h ago',
      liked: false,
      saved: false
    },
    {
      id: 'post-2',
      userId: 'user-2',
      userName: 'Emily Rodriguez',
      userHeadline: 'Marketing Director | Brand Strategy | Digital Marketing Expert',
      userAvatar: 'https://images.unsplash.com/photo-1438761681033-6461ffad8d80?w=400&h=400&fit=crop',
      content: 'Just wrapped up an amazing brand strategy workshop with the team. The key to successful branding? Consistency, authenticity, and knowing your audience inside out. What are your top branding tips?',
      likes: 189,
      comments: [],
      reposts: 12,
      timestamp: '5h ago',
      liked: true,
      saved: false
    },
    {
      id: 'post-3',
      userId: 'user-3',
      userName: 'David Park',
      userHeadline: 'Data Scientist | AI & Machine Learning | Python Expert',
      userAvatar: 'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=400&h=400&fit=crop',
      content: 'Working on a fascinating ML project that predicts customer behavior with 92% accuracy. The power of data never ceases to amaze me! 📊 #datascience #machinelearning',
      image: 'https://images.unsplash.com/photo-1551288049-bebda4e38f71?w=800&h=500&fit=crop',
      likes: 312,
      comments: [],
      reposts: 24,
      timestamp: '1d ago',
      liked: false,
      saved: false
    }
  ]);




  const [conversations, setConversations] = useState<Conversation[]>([
    {
      userId: 'user-1',
      userName: 'Michael Chen',
      userAvatar: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=400&h=400&fit=crop',
      lastMessage: 'Thanks for the connection!',
      timestamp: '2h ago',
      unread: true
    },
    {
      userId: 'user-2',
      userName: 'Emily Rodriguez',
      userAvatar: 'https://images.unsplash.com/photo-1438761681033-6461ffad8d80?w=400&h=400&fit=crop',
      lastMessage: 'Would love to discuss the project',
      timestamp: '1d ago',
      unread: false
    }
  ]);

  const [messages, setMessages] = useState<{ [key: string]: Message[] }>({
    'user-1': [
      {
        id: 'msg-1',
        senderId: 'user-1',
        receiverId: 'current-user',
        content: 'Thanks for the connection!',
        timestamp: '2h ago',
        type: 'text'
      }
    ],
    'user-2': [
      {
        id: 'msg-2',
        senderId: 'user-2',
        receiverId: 'current-user',
        content: 'Would love to discuss the project',
        timestamp: '1d ago',
        type: 'text'
      }
    ]
  });



  const navigateTo = (page: 'home' | 'profile' | 'messages' | 'network' | 'notifications' | 'jobs' | 'conflict-report', userId?: string) => {
    const newHistory = history.slice(0, historyIndex + 1);
    newHistory.push(page === 'profile' && userId ? `profile-${userId}` : page);
    setHistory(newHistory);
    setHistoryIndex(newHistory.length - 1);
    setCurrentPage(page);
    if (userId) {
      setViewingUserId(userId);
    }
  };

  const goBack = () => {
    if (historyIndex <= 0) {
      if (currentPage !== 'home') {
        setCurrentPage('home');
        setViewingUserId('current-user');
      }
      return;
    }

    const newIndex = historyIndex - 1;
    setHistoryIndex(newIndex);
    const target = history[newIndex];
    if (target === 'home') {
      setCurrentPage('home');
    } else if (target === 'messages') {
      setCurrentPage('messages');
    } else if (target === 'network') {
      setCurrentPage('network');
    } else if (target === 'notifications') {
      setCurrentPage('notifications');
    } else if (target === 'jobs') {
      setCurrentPage('jobs');
    } else if (target === 'conflict-report') {
      setCurrentPage('conflict-report');
    } else if (target.startsWith('profile-')) {
      setCurrentPage('profile');
      setViewingUserId(target.replace('profile-', ''));
    }
  };

  const goForward = () => {
    if (historyIndex < history.length - 1) {
      const newIndex = historyIndex + 1;
      setHistoryIndex(newIndex);
      const target = history[newIndex];
      if (target === 'home') {
        setCurrentPage('home');
      } else if (target === 'messages') {
        setCurrentPage('messages');
      } else if (target === 'conflict-report') {
        setCurrentPage('conflict-report');
      } else if (target === 'network') {
        setCurrentPage('network');
      } else if (target === 'notifications') {
        setCurrentPage('notifications');
      } else if (target === 'jobs') {
        setCurrentPage('jobs');
      } else if (target.startsWith('profile-')) {
        setCurrentPage('profile');
        setViewingUserId(target.replace('profile-', ''));
      }
    }
  };

  const handleLikePost = (postId: string) => {
    setPosts(posts.map(post => {
      if (post.id === postId) {
        return {
          ...post,
          liked: !post.liked,
          likes: post.liked ? post.likes - 1 : post.likes + 1
        };
      }
      return post;
    }));
  };

  // --- Connection Request Logic ---
  const handleSendConnectionRequest = async (targetUserId: string, targetRole = 'founder', targetName = '', targetHeadline = '', targetCompany = ''): Promise<boolean> => {
    if (currentUser.isDemo) {
      const targetProfile = getFounderProfile(targetUserId) || getInvestorProfile(targetUserId) || users.find(user => user.id === targetUserId) || extraSearchResults.find(user => user.id === targetUserId);
      const receiverName = targetName || targetProfile?.name || targetUserId;
      const receiverHeadline = targetHeadline || targetProfile?.headline || targetCompany || '';
      const receiverRole = (targetProfile?.role || targetRole || 'founder').toLowerCase();
      const receiverId = demoIdentityId(receiverRole, receiverName);
      if (receiverId === currentUser.id) return false;
      const isCancelling = followedUsers.has(targetUserId);
      const requestId = `${currentUser.id}__${receiverId}`;
      const prior = demoOutgoingRequests.find(request => request.id === requestId);
      const request: DemoConnectionRequest = {
        id: requestId,
        senderId: currentUser.id,
        senderRole: currentUser.role || 'founder',
        senderName: currentUser.name,
        senderHeadline: currentUser.headline || currentUser.company || '',
        senderAvatar: currentUser.avatar,
        receiverId,
        receiverName,
        receiverAvatar: targetProfile?.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(receiverName)}&background=e2e8f0&color=334155&size=256`,
        receiverHeadline,
        receiverRole,
        status: isCancelling ? 'CANCELLED' : 'PENDING',
        createdAt: prior?.createdAt || new Date().toISOString(),
        ...(isCancelling ? { respondedAt: new Date().toISOString() } : {})
      };
      const apiUrl = import.meta.env.VITE_API_URL || 'http://localhost:3000';
      try {
        const response = await apiFetch(isCancelling
          ? `${apiUrl}/api/demo-connections/${encodeURIComponent(requestId)}/respond`
          : `${apiUrl}/api/demo-connections/request`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(isCancelling
            ? { userId: currentUser.id, status: 'CANCELLED', requestId }
            : {
                senderId: currentUser.id, senderRole: currentUser.role || 'founder', senderName: currentUser.name,
                senderHeadline: currentUser.headline || currentUser.company || '', senderAvatar: currentUser.avatar,
                receiverId, receiverRole, receiverName, receiverHeadline,
                receiverAvatar: targetProfile?.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(receiverName)}&background=e2e8f0&color=334155&size=256`,
                message: `Hi, I'd like to connect!`
              })
        });
        if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || `Request failed (${response.status})`);
      } catch (error) {
        console.error('Demo connection request failed:', error);
        return false;
      }
      setDemoOutgoingRequests(previous => [...previous.filter(item => item.id !== requestId), request]);
      cacheDemoConnectionActivity(currentUser.id, 'outgoing', request);
      setFollowedUsers(previous => {
        const next = new Set(previous);
        if (isCancelling) next.delete(targetUserId);
        else next.add(targetUserId);
        return next;
      });
      return true;
    }
    console.log("targetUserId =", targetUserId);
    try {
      const apiUrl = import.meta.env.VITE_API_URL || 'http://localhost:3000';
      const res = await apiFetch(`${apiUrl}/connections/request`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-user-id': currentUser.id
        },
        body: JSON.stringify({
          sender_id: currentUser.id,
          sender_role: currentUser.role,
          sender_name: currentUser.name,
          sender_headline: currentUser.headline,
          sender_company: currentUser.company,
          receiver_id: String(targetUserId),
          receiver_role: targetRole,
          receiver_name: targetName,
          receiver_headline: targetHeadline,
          receiver_company: targetCompany,
          message: `Hi, I'd like to connect!`
        })
      });

      if (res.ok) {
        // Optimistically update UI or show success
        const newFollowed = new Set(followedUsers);
        newFollowed.add(targetUserId);
        setFollowedUsers(newFollowed);
        alert("Connection request sent!");
        return true;
      } else {
        const err = await res.json();
        alert(`Failed: ${err.error}`);
        return false;
      }
    } catch (e) { console.error(e); alert("Network error"); return false; }
  };

  const handleUpdateProfile = (updatedUser: User) => {
    setCurrentUser(updatedUser);
  };

  const handleAddComment = (postId: string, content: string) => {
    setPosts(posts.map(post => {
      if (post.id === postId) {
        const newComment: Comment = {
          id: `comment-${Date.now()}`,
          userId: currentUser.id,
          userName: currentUser.name,
          userAvatar: currentUser.avatar,
          content,
          timestamp: 'Just now'
        };
        return {
          ...post,
          comments: [...post.comments, newComment]
        };
      }
      return post;
    }));
  };

  const handleSavePost = (postId: string) => {
    setPosts(posts.map(post => {
      if (post.id === postId) {
        return { ...post, saved: !post.saved };
      }
      return post;
    }));
  };

  const handleRepost = (postId: string) => {
    setPosts(posts.map(post => {
      if (post.id === postId) {
        return { ...post, reposts: post.reposts + 1 };
      }
      return post;
    }));
  };

  const handleUnfollow = (userId: string) => {
    const newFollowed = new Set(followedUsers);
    newFollowed.delete(userId);
    setFollowedUsers(newFollowed);
  };

  const handleCreatePost = (content: string, image?: string, attachment?: Post['attachment']) => {
    const newPost: Post = {
      id: `post-${Date.now()}`,
      userId: currentUser.id,
      userName: currentUser.name,
      userHeadline: currentUser.headline,
      userAvatar: currentUser.avatar,
      content,
      image,
      attachment,
      likes: 0,
      comments: [],
      reposts: 0,
      timestamp: 'Just now',
      liked: false,
      saved: false
    };
    setPosts([newPost, ...posts]);
  };

  const handleRejectRequest = async (requestId: string) => {
    if (currentUser.isDemo) {
      await handleRespondToDemoRequest(requestId, 'REJECTED');
      return;
    }
    try {
      const apiUrl = import.meta.env.VITE_API_URL || 'http://localhost:3000';
      const res = await apiFetch(`${apiUrl}/connections/reject/${requestId}`, {
        method: 'POST', headers: { 'x-user-id': currentUser.id }
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || `Reject request failed (${res.status})`);
      }
    } catch (err) {
      console.error('Failed to reject connection request', err);
      throw err;
    }
  };

  const handleRespondToDemoRequest = async (requestId: string, status: 'ACCEPTED' | 'REJECTED') => {
    const request = demoIncomingRequests.find(item => item.id === requestId);
    if (!request) throw new Error('This request is no longer available.');
    const apiUrl = import.meta.env.VITE_API_URL || 'http://localhost:3000';
    const response = await apiFetch(`${apiUrl}/api/demo-connections/${encodeURIComponent(requestId)}/respond`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: currentUser.id, status })
    });
    if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || 'Could not update the request.');
    const updated: DemoConnectionRequest = await response.json();
    setDemoIncomingRequests(previous => previous.filter(item => item.id !== requestId));
    if (status === 'ACCEPTED') setDemoIncomingRequests(previous => [...previous, updated]);
    setDemoOutgoingRequests(previous => previous.map(item => item.id === requestId ? updated : item));
    cacheDemoConnectionActivity(currentUser.id, 'incoming', updated);
    if (status === 'ACCEPTED') setConnectedUsers(previous => new Set(previous).add(demoDirectoryProfileId(request.senderRole, request.senderName)));
  };

  const handleSendMessage = (userId: string, content: string, type: 'text' | 'voice' | 'image' | 'file' = 'text', fileName?: string) => {
    const newMessage: Message = {
      id: `msg-${Date.now()}`,
      senderId: 'current-user',
      receiverId: userId,
      content,
      timestamp: 'Just now',
      type,
      fileName
    };

    setMessages({
      ...messages,
      [userId]: [...(messages[userId] || []), newMessage]
    });

    // Update conversation
    setConversations(conversations.map(conv => {
      if (conv.userId === userId) {
        return { ...conv, lastMessage: content, timestamp: 'Just now' };
      }
      return conv;
    }));
  };

  // --- RAG SEARCH INTEGRATION ---
  const performSearch = async (query: string) => {
    const requestId = ++searchRequestId.current;
    setIsSearching(true);
    setRagResults({ founders: [], investors: [] });

    try {
      // Parallel fetch
      // Parallel fetch - ASSUMING RAG IS ON SEPARATE PORT 8000 LOCALLY BUT SHOULD BE MAPPED IN PROD
      // If RAG is a separate service, we need VITE_RAG_API_URL or similar.
      // For now, let's keep localhost:8000 if not defined, but ideally this should be env var.
      const ragUrl = import.meta.env.VITE_RAG_API_URL || 'http://127.0.0.1:8000';
      const apiUrl = import.meta.env.VITE_API_URL || 'http://localhost:3000';
      const [foundersRes, investorsRes, directoryRes] = await Promise.all([
        apiFetch(`${ragUrl}/search/founders`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query, top_k: 5 })
        }).catch(err => { console.error("Founders Fetch Err:", err); return null; }),
        apiFetch(`${ragUrl}/search/investors`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query, top_k: 5 })
        }).catch(err => { console.error("Investors Fetch Err:", err); return null; }),
        apiFetch(`${apiUrl}/api/search/profiles?q=${encodeURIComponent(query)}&limit=8`)
          .catch(err => { console.error("Exact profile search failed:", err); return null; })
      ]);

      let fResults = [];
      let iResults = [];

      if (foundersRes && foundersRes.ok) {
        const data = await foundersRes.json();
        fResults = data.results || [];
      }

      if (investorsRes && investorsRes.ok) {
        const data = await investorsRes.json();
        iResults = data.results || [];
      }

      if (directoryRes?.ok) {
        const data = await directoryRes.json();
        const exactResults = (data.results || []).map((profile: any) => ({
          id: String(profile.id),
          text: `${profile.role === 'investor' ? 'Investor name' : 'Company'}: ${profile.role === 'investor' ? profile.name : profile.company}. ${profile.role === 'investor' ? 'Firm' : 'Founder'}: ${profile.role === 'investor' ? profile.company : profile.name}.`
        }));
        const merge = (existing: any[], role: 'founder' | 'investor') => {
          const additions = exactResults.filter((item: any) => {
            const profile = data.results.find((entry: any) => String(entry.id) === item.id);
            return profile?.role === role;
          });
          const seenIds = new Set(existing.map((item: any) => String(item.id)));
          return [...existing, ...additions.filter((item: any) => !seenIds.has(String(item.id)))];
        };
        fResults = merge(fResults, 'founder');
        iResults = merge(iResults, 'investor');
      }

      // Keep the bundled directory searchable even when the live profile API
      // or RAG service is unavailable. Match both people and their company/fund.
      const normalizeSearchText = (value: unknown) => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
      const normalizedQuery = normalizeSearchText(query);
      const localMatches = (profiles: any[], role: 'founder' | 'investor') => profiles
        .map((profile, index) => ({ profile, index }))
        .filter(({ profile }) => normalizedQuery && [profile.name, profile.company, profile.firm_name, profile.headline]
          .some(value => normalizeSearchText(value).includes(normalizedQuery)))
        .map(({ profile, index }) => ({
          id: role === 'founder' ? `founder-${index}` : `investor-${profile.id}`,
          text: role === 'founder'
            ? `Company: ${profile.company || profile.name}. Founder: ${profile.name}.`
            : `Investor name: ${profile.name}. Firm: ${profile.firm_name || profile.company || profile.headline}.`
        }));
      const mergeLocal = (existing: any[], additions: any[]) => {
        const seenIds = new Set(existing.map(item => String(item.id)));
        const seenText = existing.map(item => normalizeSearchText(item.text));
        return [...existing, ...additions.filter(item =>
          !seenIds.has(String(item.id)) && !seenText.some(text => text.includes(normalizeSearchText(item.text.split('.')[0].split(':').slice(1).join(':'))))
        )];
      };
      fResults = mergeLocal(fResults, localMatches(foundersData as any[], 'founder'));
      iResults = mergeLocal(iResults, localMatches(investorsData as any[], 'investor'));

      // Search services can return database or graph IDs that the profile
      // page cannot resolve locally. If the result names a bundled profile,
      // route it through that profile's canonical app ID instead of allowing
      // the profile page to fall back to the signed-in account.
      const normalizePersonName = (value: unknown) => String(value || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      const resolveCanonicalId = (item: { id: string; text: string }, role: 'founder' | 'investor') => {
        const fields = new Map<string, string>();
        item.text.split('.').forEach(part => {
          const separator = part.indexOf(':');
          if (separator < 0) return;
          fields.set(part.slice(0, separator).trim().toLowerCase(), part.slice(separator + 1).trim());
        });
        const name = role === 'founder'
          ? fields.get('founder') || fields.get('founder name') || fields.get('name')
          : fields.get('investor name') || fields.get('name');
        if (!name) return item;
        if (role === 'founder') {
          const index = (foundersData as any[]).findIndex(profile => normalizePersonName(profile.name) === normalizePersonName(name));
          return index >= 0 ? { ...item, id: `founder-${index}` } : item;
        }
        const investor = (investorsData as any[]).find(profile => normalizePersonName(profile.name) === normalizePersonName(name));
        return investor ? { ...item, id: `investor-${investor.id}` } : item;
      };
      fResults = fResults.map((item: { id: string; text: string }) => resolveCanonicalId(item, 'founder'));
      iResults = iResults.map((item: { id: string; text: string }) => resolveCanonicalId(item, 'investor'));

      if (requestId === searchRequestId.current) {
        setRagResults({ founders: fResults, investors: iResults });
      }

    } catch (err) {
      console.error("RAG Search failed", err);
    } finally {
      if (requestId === searchRequestId.current) setIsSearching(false);
    }
  };

  const handleQueryChange = (query: string) => {
    setSearchQuery(query);
    if (timeoutId.current) clearTimeout(timeoutId.current);
    if (query.length < 2) {
      searchRequestId.current += 1;
      setRagResults({ founders: [], investors: [] });
      setIsSearching(false);
      return;
    }

    timeoutId.current = setTimeout(() => {
      performSearch(query);
    }, 500);
  };

  const handleSearch = (query: string) => {
    if (timeoutId.current) clearTimeout(timeoutId.current);
    performSearch(query);
  };

  const filteredUsers = searchQuery
    ? [
      ...users.filter(user =>
        user.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        user.headline.toLowerCase().includes(searchQuery.toLowerCase())
      ),
      ...extraSearchResults
    ]
    : [];

  // --- Dynamic Profile Fetching ---
  useEffect(() => {
    if (viewingUserId === 'current-user') {
      setFetchedUser(null);
      return;
    }

    const localUser = users.find(u => u.id === viewingUserId) || extraSearchResults.find(u => u.id === viewingUserId) || getInvestorProfile(viewingUserId) || getFounderProfile(viewingUserId);
    if (!localUser) {
      // Fetch from API
      console.log(`Fetching profile for: ${viewingUserId}`);
      const apiUrl = import.meta.env.VITE_API_URL || 'http://localhost:3000';
      apiFetch(`${apiUrl}/api/users/${viewingUserId}`)
        .then(res => res.json())
        .then(data => {
          if (data.success) {
            setFetchedUser(data.user);
          }
        })
        .catch(err => console.error("Error fetching user profile:", err));
    } else {
      setFetchedUser(null);
    }
  }, [viewingUserId, users, extraSearchResults]);

  const viewingUser = viewingUserId === 'current-user'
    ? currentUser
    : (users.find(u => u.id === viewingUserId) || extraSearchResults.find(u => u.id === viewingUserId) || getInvestorProfile(viewingUserId) || getFounderProfile(viewingUserId) || fetchedUser || currentUser);

  const isOwnProfile = viewingUserId === 'current-user';

  // --- Init Gun on Mount ---
  useEffect(() => {
    // We could init gun here or in the login handler. 
    // For this flow, let's init in login handler to keep it simple.
  }, []);

  const handleAppLogin = (id: string, role: string, name: string, token?: string, organization?: string, isDemo = false) => {
    if (isDemo) {
      setAuthToken('');
      const gunUrl = import.meta.env.VITE_GUN_URL || 'https://startupforge-gun-n6e0.onrender.com/gun';
      setGun(Gun([gunUrl]));
      setGunUser(null);
      setDemoIncomingRequests([]);
      setDemoOutgoingRequests([]);
      setCurrentUser(prev => ({
        ...prev,
        id,
        name,
        headline: `${role === 'investor' ? 'Investor' : 'Founder'} demo profile`,
        company: organization,
        role,
        isDemo: true
      }));
      setCurrentPage('home');
      setViewingUserId('current-user');
      setIsLoggedIn(true);
      return;
    }
    setAuthToken(token || '');
    // Real account messaging uses the authenticated API, not predictable Gun credentials.
    setGun(null);
    setGunUser(null);
    finishLogin(id, role, name);

    function finishLogin(id: string, role: string, name: string) {
      setIsLoggedIn(true);
      setCurrentUser(prev => ({
        ...prev,
        id,
        name,
        headline: `${role === 'investor' ? 'Investor' : 'Founder'} at ${organization || 'Startup Forge'}`,
        company: organization,
        role,
        isDemo: false
      }));
    }
  };

  useEffect(() => {
    setDemoIncomingRequests([]);
    setDemoOutgoingRequests([]);
    if (!isLoggedIn || !currentUser.isDemo || !currentUser.id) return;
    let active = true;
    const loadRequests = async () => {
      const apiUrl = import.meta.env.VITE_API_URL || 'http://localhost:3000';
      try {
        const [incomingResponse, outgoingResponse] = await Promise.all([
          apiFetch(`${apiUrl}/api/demo-connections/${encodeURIComponent(currentUser.id)}/incoming`),
          apiFetch(`${apiUrl}/api/demo-connections/${encodeURIComponent(currentUser.id)}/outgoing`)
        ]);
        if (!incomingResponse.ok || !outgoingResponse.ok) throw new Error('Could not load demo connection requests.');
        const [incoming, outgoing]: [DemoConnectionRequest[], DemoConnectionRequest[]] = await Promise.all([incomingResponse.json(), outgoingResponse.json()]);
        if (!active) return;
        setDemoIncomingRequests(incoming.filter(request => request.status === 'PENDING' || request.status === 'ACCEPTED'));
        setDemoOutgoingRequests(outgoing.filter(request => request.status === 'PENDING' || request.status === 'ACCEPTED'));
        incoming.forEach(request => cacheDemoConnectionActivity(currentUser.id, 'incoming', request));
        outgoing.forEach(request => cacheDemoConnectionActivity(currentUser.id, 'outgoing', request));
        const liveOutgoing = outgoing.filter(request => request.status === 'PENDING' || request.status === 'ACCEPTED');
        setFollowedUsers(new Set(liveOutgoing.map(request => demoDirectoryProfileId(request.receiverRole, request.receiverName))));
        setConnectedUsers(new Set([...incoming, ...outgoing].filter(request => request.status === 'ACCEPTED').map(request =>
          request.senderId === currentUser.id ? demoDirectoryProfileId(request.receiverRole, request.receiverName) : demoDirectoryProfileId(request.senderRole, request.senderName))));
      } catch (error) { console.warn('Unable to refresh demo connections:', error); }
    };
    void loadRequests();
    const timer = window.setInterval(loadRequests, 5000);
    return () => { active = false; window.clearInterval(timer); };
  }, [isLoggedIn, currentUser.id, currentUser.isDemo]);

  const handleAppLogout = () => {
    if (!currentUser.isDemo) void apiFetch(`${import.meta.env.VITE_API_URL || 'http://localhost:3000'}/api/auth/logout`, { method: 'POST' });
    setAuthToken('');
    try {
      if (typeof gunUser?.leave === 'function') gunUser.leave();
    } catch (error) {
      console.warn('Gun session could not be cleanly closed:', error);
    }
    setIsLoggedIn(false);
    setGun(null);
    setGunUser(null);
    setUserPair(null);
    setCurrentUser({
      id: '',
      name: '',
      headline: 'Startup Founder',
      avatar: 'https://cdn-icons-png.flaticon.com/512/149/149071.png',
      coverImage: 'https://images.unsplash.com/photo-1557683316-973673baf926?w=1200&h=400&fit=crop',
      connections: 0,
      about: 'Waiting for bio...',
      experience: '-',
      education: '-',
      isDemo: false,
    });
    setCurrentPage('home');
    setViewingUserId('current-user');
    setHistory(['home']);
    setHistoryIndex(0);
    setTargetChatUserId(null);
    setShowCreatePost(false);
    setSearchQuery('');
    setExtraSearchResults([]);
    setFetchedUser(null);
    setRagResults({ founders: [], investors: [] });
    setConnectedUsers(new Set());
    setFollowedUsers(new Set());
    setCoiTarget(null);
  };

  if (!isLoggedIn) {
    return <LandingPage onLogin={handleAppLogin} />;
  }

  return (
    <div className="min-h-screen bg-gray-50">
      <Toaster />
      {currentPage !== 'home' && (
        <button
          type="button"
          onClick={goBack}
          aria-label="Go back to the previous page"
          title="Go back to the previous page"
          className="fixed left-4 top-20 md:left-6 z-[95] inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white/95 px-4 py-2.5 text-sm font-semibold text-slate-700 shadow-lg backdrop-blur transition-colors hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-300"
        >
          <ArrowLeft className="h-4 w-4" />
          Back
        </button>
      )}
      <button
        type="button"
        onClick={handleAppLogout}
        title="Log out of StartupForge"
        aria-label="Log out of StartupForge"
        className="fixed bottom-20 right-4 lg:bottom-4 lg:right-6 z-[70] inline-flex items-center gap-2 rounded-full border border-rose-200 bg-white px-4 py-2.5 text-sm font-semibold text-rose-700 shadow-lg transition-colors hover:border-rose-300 hover:bg-rose-50 focus:outline-none focus:ring-2 focus:ring-rose-300"
      >
        <LogOut className="h-4 w-4" />
        Log out
      </button>
      {currentPage !== 'home' && currentPage !== 'network' && currentPage !== 'notifications' && currentPage !== 'messages' && currentPage !== 'conflict-report' && currentPage !== 'profile' && (
        <NavigationBar
          canGoBack={historyIndex > 0}
          canGoForward={historyIndex < history.length - 1}
          onBack={goBack}
          onForward={goForward}
          currentPage={currentPage}
          onNavigate={(page) => {
            if (page === 'home') {
              navigateTo('home');
            } else if (page === 'profile') {
              navigateTo('profile', 'current-user');
            } else if (page === 'messages') {
              navigateTo('messages');
            } else if (page === 'network') {
              navigateTo('network');
            } else if (page === 'notifications') {
              navigateTo('notifications');
            } else if (page === 'jobs') {
              navigateTo('jobs');
            }
          }}
          onSearch={handleSearch}
          searchResults={filteredUsers}
          onSelectUser={(userId) => navigateTo('profile', userId)}
        />
      )}

      {currentPage === 'home' && (
        <HomePage
          currentUser={currentUser}
          onNavigate={(page, userId) => {
            if (page === 'network') navigateTo('network');
            else if (page === 'notifications') navigateTo('notifications');
            else if (page === 'messages') navigateTo('messages');
            else if (page === 'profile') navigateTo('profile', userId || 'current-user');
            else if (page === 'conflict-report') navigateTo('conflict-report');
            else if (page === 'jobs') navigateTo('jobs');
            else if (page === 'home') navigateTo('home');
          }}
          onSearch={handleSearch}
          onQueryChange={handleQueryChange}
          ragResults={ragResults}
          isSearching={isSearching}
          onCheckConflict={(investor, company) => {
            setCoiTarget({ investor, company });
            navigateTo('conflict-report');
          }}
        />
      )}

      {currentPage === 'profile' && (
        <ProfilePage
          user={viewingUser}
          isOwnProfile={isOwnProfile}
          isFollowing={followedUsers.has(viewingUserId)}
          isConnected={connectedUsers.has(viewingUserId)}
          onUpdateProfile={handleUpdateProfile}
          onFollowUser={() => handleSendConnectionRequest(
            viewingUserId,
            viewingUser.role,
            viewingUser.name,
            viewingUser.headline,
            viewingUser.company || ''
          )}
          userPosts={posts.filter(p => p.userId === viewingUserId)}
          onViewConflictReport={() => navigateTo('conflict-report')}
          currentUser={currentUser}
          onNavigate={(page, id) => {
            if (page === 'home') navigateTo('home');
            else if (page === 'profile') navigateTo('profile', id || 'current-user');
            else if (page === 'network') navigateTo('network');
            else if (page === 'notifications') navigateTo('notifications');
            else if (page === 'messages') navigateTo('messages');
            else if (page === 'conflict-report') navigateTo('conflict-report');
            else navigateTo(page as any);
          }}
          onSearch={handleSearch}
          onQueryChange={handleQueryChange}
          ragResults={ragResults}
          isSearching={isSearching}
        />
      )}

      {currentPage === 'conflict-report' && (
        <ConflictReportPage
          currentUser={currentUser}
          onNavigate={(page, userId) => {
            if (userId) navigateTo('profile', userId);
            else if (page.startsWith('profile:')) navigateTo('profile', page.slice('profile:'.length));
            else if (page === 'network') navigateTo('network');
            else if (page === 'notifications') navigateTo('notifications');
            else if (page === 'messages') navigateTo('messages');
            else if (page === 'profile') navigateTo('profile', 'current-user');
            else if (page === 'conflict-report') navigateTo('conflict-report');
            else if (page === 'jobs') navigateTo('jobs');
            else navigateTo('home');
          }}
          onSearch={handleSearch}
          onQueryChange={handleQueryChange}
          ragResults={ragResults}
          isSearching={isSearching}
          onBack={goBack}
          currentInvestorName={coiTarget?.investor || (currentUser.role === 'investor' ? currentUser.name : '')}
          targetCompanyName={coiTarget?.company || (currentUser.role === 'founder' ? currentUser.company || '' : (viewingUser.id !== currentUser.id ? viewingUser.company || viewingUser.name : ''))}
        />
      )}

      {currentPage === 'messages' && (
        <MessagesPage
          // Pass Gun instance and user for real-time logic
          gun={gun}
          gunUser={gunUser}
          currentUser={currentUser}
          demoConnections={[...demoIncomingRequests, ...demoOutgoingRequests].filter((request, index, all) => request.status === 'ACCEPTED' && all.findIndex(item => item.id === request.id) === index)}
          onViewProfile={(userId) => navigateTo('profile', userId)}
          targetUserId={targetChatUserId}
          onNavigate={(page) => {
            if (page === 'home') navigateTo('home');
            else if (page === 'profile') navigateTo('profile', 'current-user');
            else if (page === 'messages') navigateTo('messages');
            else if (page === 'network') navigateTo('network');
            else if (page === 'notifications') navigateTo('notifications');
            else if (page === 'conflict-report') navigateTo('conflict-report');
          }}
          onSearch={handleSearch}
          onQueryChange={handleQueryChange}
          ragResults={ragResults}
          isSearching={isSearching}
        />
      )}

      {currentPage === 'network' && (
        <NetworkPage
          currentUser={currentUser}
          suggestedUsers={users}
          founders={foundersData.map((_f: any, i: number) => ({ ...getFounderProfile(`founder-${i}`)!, connections: 0 }))}
          investors={investorsData.map((i: any) => ({ ...getInvestorProfile(`investor-${i.id}`)!, connections: 0 }))}
          followedUsers={followedUsers}
          connectedUsers={connectedUsers}
          demoConnectionRequests={demoIncomingRequests}
          demoAcceptedConnections={demoOutgoingRequests.filter(request => request.status === 'ACCEPTED')}
          onRespondToDemoConnectionRequest={handleRespondToDemoRequest}
          onRejectRequest={handleRejectRequest}
          onFollowUser={handleSendConnectionRequest}
          onConnectionAccepted={(userId, role, name) => setConnectedUsers(previous => new Set([
            ...previous, userId, demoDirectoryProfileId(role, name)
          ]))}
          onViewProfile={(userId) => navigateTo('profile', userId)}
          onNavigate={(page, userId) => {
            if (userId) navigateTo('profile', userId);
            else if (page.startsWith('profile:')) navigateTo('profile', page.slice('profile:'.length));
            else if (page === 'network') navigateTo('network');
            else if (page === 'notifications') navigateTo('notifications');
            else if (page === 'messages') navigateTo('messages');
            else if (page === 'profile') navigateTo('profile', 'current-user');
            else if (page === 'conflict-report') navigateTo('conflict-report');
            else if (page === 'jobs') navigateTo('jobs');
            else if (page === 'home') navigateTo('home');
          }}
          onSearch={handleSearch}
          onQueryChange={handleQueryChange}
          ragResults={ragResults}
          isSearching={isSearching}
        />
      )}

      {currentPage === 'notifications' && (
        <NotificationsPage
          currentUser={currentUser}
          demoConnectionRequests={demoIncomingRequests}
          demoAcceptedConnections={demoOutgoingRequests.filter(request => request.status === 'ACCEPTED')}
          onViewJob={(jobId) => navigateTo('jobs')}
          onNavigate={(page, userId) => {
            if (userId) navigateTo('profile', userId);
            else if (page.startsWith('profile:')) navigateTo('profile', page.slice('profile:'.length));
            else if (page === 'network') navigateTo('network');
            else if (page === 'notifications') navigateTo('notifications');
            else if (page === 'messages') navigateTo('messages');
            else if (page === 'profile') navigateTo('profile', 'current-user');
            else if (page === 'conflict-report') navigateTo('conflict-report');
            else if (page === 'jobs') navigateTo('jobs');
            else if (page === 'home') navigateTo('home');
          }}
          onSearch={handleSearch}
          onQueryChange={handleQueryChange}
          ragResults={ragResults}
          isSearching={isSearching}
          onNavigateToChat={(userId) => {
            setTargetChatUserId(userId);
            navigateTo('messages');
          }}
        />
      )}

      {currentPage === 'jobs' && (
        <JobsPage
          currentUser={currentUser}
          onNavigate={(page, userId) => {
            if (userId) navigateTo('profile', userId);
            else if (page.startsWith('profile:')) navigateTo('profile', page.slice('profile:'.length));
            else if (page === 'network') navigateTo('network');
            else if (page === 'notifications') navigateTo('notifications');
            else if (page === 'messages') navigateTo('messages');
            else if (page === 'profile') navigateTo('profile', 'current-user');
            else if (page === 'conflict-report') navigateTo('conflict-report');
            else if (page === 'jobs') navigateTo('jobs');
            else if (page === 'home') navigateTo('home');
          }}
          onSearch={handleSearch}
          onQueryChange={handleQueryChange}
          ragResults={ragResults}
          isSearching={isSearching}
        />
      )}

      {showCreatePost && (
        <CreatePostModal
          currentUser={currentUser}
          users={users}
          onClose={() => setShowCreatePost(false)}
          onPost={handleCreatePost}
        />
      )}
    </div>
  );
}

export default App;





