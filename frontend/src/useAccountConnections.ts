import { useEffect, type Dispatch, type SetStateAction } from 'react';
import { apiFetch } from './apiFetch';
import type { User } from './App';
import foundersData from './data/founders.json';
import investorsData from './data/investors.json';

type SetUsers = Dispatch<SetStateAction<Set<string>>>;

function directoryId(role: string, name: string): string {
  const normalizedName = String(name || '').trim().toLowerCase();
  if (role === 'founder') {
    const index = (foundersData as any[]).findIndex(profile => String(profile.name || '').trim().toLowerCase() === normalizedName);
    if (index >= 0) return `founder-${index}`;
  }
  const investor = (investorsData as any[]).find(profile => String(profile.name || '').trim().toLowerCase() === normalizedName);
  return investor ? `investor-${investor.id}` : `directory-${role}-${normalizedName.replace(/[^a-z0-9]+/g, '-')}`;
}

export function useAccountConnections(isLoggedIn: boolean, currentUser: User, setFollowedUsers: SetUsers, setConnectedUsers: SetUsers) {
  useEffect(() => {
    if (!isLoggedIn || currentUser.isDemo || !currentUser.id) return;
    let active = true;
    let loading = false;
    const apiUrl = import.meta.env.VITE_API_URL || 'http://localhost:3000';
    const headers = { 'x-user-id': currentUser.id };

    const load = async () => {
      if (loading) return;
      loading = true;
      try {
        const [outgoingResponse, connectedResponse] = await Promise.all([
          apiFetch(`${apiUrl}/connections/requests/outgoing`, { headers }),
          apiFetch(`${apiUrl}/connections/connected`, { headers })
        ]);
        if (!outgoingResponse.ok || !connectedResponse.ok) throw new Error('Could not load connection status.');
        const [outgoing, connected] = await Promise.all([outgoingResponse.json(), connectedResponse.json()]);
        if (!active) return;
        setFollowedUsers(new Set(outgoing.filter((request: any) => request.status === 'PENDING').flatMap((request: any) => [
          String(request.receiver_id), directoryId(request.receiver_role, request.receiver_name)
        ])));
        setConnectedUsers(new Set(connected.flatMap((profile: any) => [
          String(profile.id), directoryId(profile.role, profile.name)
        ])));
      } catch (error) {
        console.warn('Unable to refresh account connections:', error);
      } finally {
        loading = false;
      }
    };

    void load();
    const refreshTimer = window.setInterval(() => { void load(); }, 5000);
    return () => { active = false; window.clearInterval(refreshTimer); };
  }, [isLoggedIn, currentUser.id, currentUser.isDemo, setFollowedUsers, setConnectedUsers]);
}

