type AlertFetcher = (input: string, init: RequestInit) => Promise<Response>;

export function startAlertFeedRequests(
  apiUrl: string,
  userId: string,
  signal: AbortSignal,
  fetcher: AlertFetcher,
): {
  connectionNotificationsPromise: Promise<{ accepted: any[]; requests: any[] }>;
  investmentUpdatesPromise: Promise<Response | Error>;
};
