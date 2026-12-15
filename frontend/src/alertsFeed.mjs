export function startAlertFeedRequests(apiUrl, userId, signal, fetcher) {
  const headers = { 'x-user-id': userId };
  const connectionNotificationsPromise = Promise.all([
    fetcher(`${apiUrl}/connections/notifications`, { headers, signal }),
    fetcher(`${apiUrl}/connections/requests/incoming`, { headers, signal }),
  ]).then(async ([acceptedResponse, requestsResponse]) => {
    if (!acceptedResponse.ok) throw new Error(`Alerts returned HTTP ${acceptedResponse.status}`);
    const accepted = await acceptedResponse.json();
    if (!Array.isArray(accepted)) throw new Error('Alerts response was invalid');

    const requests = requestsResponse.ok ? await requestsResponse.json() : [];
    if (!Array.isArray(requests)) throw new Error('Connection request feed was invalid');
    return { accepted, requests };
  });

  // Investment history is independent and must not block connection alerts.
  const investmentUpdatesPromise = fetcher(`${apiUrl}/api/investments/updates`, { headers, signal }).catch(error => error);
  return { connectionNotificationsPromise, investmentUpdatesPromise };
}
