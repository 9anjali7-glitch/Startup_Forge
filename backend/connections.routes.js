const express = require('express');
const neo4j = require('neo4j-driver');
const pool = require('./db');
const router = express.Router();
require('dotenv').config();

// Initialize Driver (Same as server.js)
const uri = process.env.NEO4J_URI || 'bolt://host.docker.internal:7687';
const driver = neo4j.driver(
    uri,
    neo4j.auth.basic(process.env.NEO4J_USER || 'neo4j', process.env.NEO4J_PASSWORD || 'password'),
    uri.startsWith('bolt') ? { encrypted: false } : {}
);

const { graphIdLookup, sameGraphId } = require('./identity');

/**
 * Send Connection Request
 */
router.post('/request', async (req, res) => {
    const { sender_id, sender_role, receiver_id, receiver_role, message } = req.body;
    const senderName = String(req.auth?.name || req.body?.sender_name || '').trim();
    let receiverName = String(req.body?.receiver_name || '').trim();
    const senderCompany = String(req.auth?.organization || req.body?.sender_company || req.body?.sender_headline || '').trim();
    let receiverCompany = String(req.body?.receiver_company || req.body?.receiver_headline || '').trim();
    const normalizedSenderRole = String(req.auth?.role || sender_role || '').toLowerCase();
    const normalizedReceiverRole = String(receiver_role || '').toLowerCase();

    if (!['founder', 'investor'].includes(normalizedSenderRole) || !['founder', 'investor'].includes(normalizedReceiverRole)) {
        return res.status(400).json({ error: 'A valid founder or investor role is required.' });
    }
    if (!sender_id || !receiver_id || (!receiverName && !String(receiver_id).trim())) {
        return res.status(400).json({ error: 'Sender and receiver profiles are required.' });
    }

    if (String(sender_id) === String(receiver_id) && normalizedSenderRole === normalizedReceiverRole) {
        return res.status(400).json({ error: 'Cannot connect to yourself' });
    }
    if (senderName && receiverName && senderName.toLowerCase() === receiverName.toLowerCase() && normalizedSenderRole === normalizedReceiverRole) {
        return res.status(400).json({ error: 'Cannot connect to yourself' });
    }

    const session = driver.session();
    try {
        // Construct Labels
        const senderLabel = normalizedSenderRole === 'investor' ? 'Investor' : 'Company';
        const receiverLabel = normalizedReceiverRole === 'investor' ? 'Investor' : 'Company';
        const senderLookup = graphIdLookup(sender_id);
        let resolvedReceiverId = String(receiver_id);
        let resolvedReceiverAccount = false;
        if (receiverName) {
            const accountResult = await pool.query(`
                SELECT user_id, name, organization
                FROM auth_accounts
                WHERE role = $1 AND lower(trim(name)) = lower(trim($2))
                ORDER BY created_at ASC
                LIMIT 10
            `, [normalizedReceiverRole, receiverName]);
            const companyKey = receiverCompany.toLowerCase().replace(/[^a-z0-9]/g, '');
            const exactOrganizationMatches = accountResult.rows.filter(account =>
                companyKey && String(account.organization || '').toLowerCase().replace(/[^a-z0-9]/g, '') === companyKey);
            const account = exactOrganizationMatches.length === 1
                ? exactOrganizationMatches[0]
                : accountResult.rows.length === 1 ? accountResult.rows[0] : null;
            if (account) {
                resolvedReceiverAccount = true;
                resolvedReceiverId = String(account.user_id);
                receiverName = String(account.name);
                receiverCompany = String(account.organization);
            }
        }
        const receiverLookup = graphIdLookup(resolvedReceiverId);
        const senderNameMatch = senderLabel === 'Investor'
            ? `toLower(trim(coalesce(s.name, ''))) = toLower($senderName)`
            : `(toLower(trim(coalesce(s.founder, ''))) = toLower($senderName) OR toLower(trim(coalesce(s.name, ''))) = toLower($senderName) OR toLower(trim(coalesce(s.name, ''))) = toLower($senderCompany))`;
        const receiverNameMatch = receiverLabel === 'Investor'
            ? `(toLower(trim(coalesce(r.name, ''))) = toLower($receiverName) OR toLower(trim(coalesce(r.firm_name, ''))) = toLower($receiverCompany))`
            : `(toLower(trim(coalesce(r.founder, ''))) = toLower($receiverName) OR toLower(trim(coalesce(r.name, ''))) = toLower($receiverName) OR toLower(trim(coalesce(r.name, ''))) = toLower($receiverCompany))`;
        // Authenticated accounts must be matched by their stable account IDs.
        // Name fallback is only for public directory profiles without accounts.
        const senderIdentityMatch = req.auth?.id
            ? '(toString(s.id) IN $senderIdAliases OR elementId(s) = $senderElementId)'
            : `(toString(s.id) IN $senderIdAliases OR elementId(s) = $senderElementId OR ${senderNameMatch})`;
        const receiverIdentityMatch = resolvedReceiverAccount
            ? '(toString(r.id) IN $receiverIdAliases OR elementId(r) = $receiverElementId)'
            : `(toString(r.id) IN $receiverIdAliases OR elementId(r) = $receiverElementId OR ${receiverNameMatch})`;

        // Account sync can be deferred when the graph is unavailable during login.
        // Recreate the authenticated sender profile here so the request is not
        // rejected just because that earlier best-effort sync did not complete.
        if (req.auth?.id) {
            if (normalizedSenderRole === 'investor') {
                await session.run(`
                    MERGE (s:Investor {id: $id})
                    ON CREATE SET s.name = $name, s.firm_name = $organization,
                        s.profile_source = 'account registration', s.is_active_investing = true
                    ON MATCH SET s.name = $name, s.firm_name = $organization
                `, { id: String(req.auth.id), name: senderName, organization: senderCompany });
            } else {
                await session.run(`
                    MERGE (s:Company {id: $id})
                    ON CREATE SET s.name = $organization, s.founder = $name,
                        s.profile_source = 'account registration'
                    ON MATCH SET s.name = $organization, s.founder = $name
                `, { id: String(req.auth.id), name: senderName, organization: senderCompany });
            }
        }

        // If the selected profile is a registered account, use its account ID
        // so duplicate directory nodes cannot capture the request instead.
        if (resolvedReceiverId !== String(receiver_id)) {
            if (normalizedReceiverRole === 'investor') {
                await session.run(`
                    MERGE (r:Investor {id: $id})
                    ON CREATE SET r.name = $name, r.firm_name = $organization,
                        r.profile_source = 'account registration', r.is_active_investing = true
                    ON MATCH SET r.name = $name, r.firm_name = $organization
                `, { id: resolvedReceiverId, name: receiverName, organization: receiverCompany });
            } else {
                await session.run(`
                    MERGE (r:Company {id: $id})
                    ON CREATE SET r.name = $organization, r.founder = $name,
                        r.profile_source = 'account registration'
                    ON MATCH SET r.name = $organization, r.founder = $name
                `, { id: resolvedReceiverId, name: receiverName, organization: receiverCompany });
            }
        }

        // Check if ALREADY connected or pending
        // We use MERGE to ensure idempotency for 'PENDING'
        // But if 'ACCEPTED' exists, we should fail or return success?
        // Logic: MERGE relationship.

        const result = await session.run(`
            MATCH (s:${senderLabel}), (r:${receiverLabel})
            WHERE ${senderIdentityMatch}
              AND ${receiverIdentityMatch}
            WITH s, r
            ORDER BY elementId(s), elementId(r)
            LIMIT 1
            MERGE (s)-[rel:REQUESTED_CONNECTION]->(r)
            ON CREATE SET rel.status = 'PENDING', rel.message = $message, rel.created_at = datetime()
            WITH s, r, rel, rel.status AS previousStatus
            SET rel.status = CASE WHEN previousStatus IN ['REJECTED', 'REMOVED', 'CANCELLED'] THEN 'PENDING' ELSE previousStatus END,
                rel.created_at = CASE WHEN previousStatus IN ['REJECTED', 'REMOVED', 'CANCELLED'] THEN datetime() ELSE rel.created_at END,
                rel.responded_at = CASE WHEN previousStatus IN ['REJECTED', 'REMOVED', 'CANCELLED'] THEN null ELSE rel.responded_at END,
                rel.message = $message
            RETURN rel.status as status
        `, {
            senderIdAliases: senderLookup.aliases,
            senderElementId: senderLookup.elementId,
            receiverIdAliases: receiverLookup.aliases,
            receiverElementId: receiverLookup.elementId,
            senderName,
            senderCompany,
            receiverName,
            receiverCompany,
            message: typeof message === 'string' ? message.slice(0, 1000) : ''
        });

        if (result.records.length === 0) {
            const receiverCheck = await session.run(`
                MATCH (r:${receiverLabel})
                WHERE (toString(r.id) IN $receiverIdAliases OR elementId(r) = $receiverElementId OR ${receiverNameMatch})
                RETURN count(r) AS count
            `, {
                receiverIdAliases: receiverLookup.aliases,
                receiverElementId: receiverLookup.elementId,
                receiverName,
                receiverCompany
            });
            const receiverFound = receiverCheck.records[0]?.get('count')?.toNumber() > 0;
            return res.status(404).json({
                error: receiverFound
                    ? 'Your profile could not be matched to an active graph account. Sign out and back in, then try again.'
                    : `The selected ${normalizedReceiverRole} profile is not available for connections yet. Refresh the profile list and retry.`
            });
        }

        const status = result.records[0].get('status');
        if (status === 'ACCEPTED') {
            return res.status(409).json({ error: 'Already connected' });
        }

        res.status(201).json({ status: 'PENDING' });

    } catch (err) {
        console.error("Neo4j Connect Error:", err);
        res.status(500).json({ error: 'Server error' });
    } finally {
        session.close();
    }
});

/** Reject a pending connection request without deleting its audit history. */
router.post('/reject/:id', async (req, res) => {
    const userId = req.headers['x-user-id'];
    const [senderId, receiverId] = req.params.id.split('_');
    if (!userId) return res.status(400).json({ error: 'Missing x-user-id header' });
    if (!senderId || !sameGraphId(receiverId, userId)) return res.status(400).json({ error: 'Invalid request id' });

    const session = driver.session();
    try {
        const senderLookup = graphIdLookup(senderId);
        const receiverLookup = graphIdLookup(userId);
        const result = await session.run(`
            MATCH (sender)-[r:REQUESTED_CONNECTION {status: 'PENDING'}]->(receiver)
            WHERE (toString(sender.id) IN $senderIdAliases OR elementId(sender) = $senderElementId)
              AND (toString(receiver.id) IN $receiverIdAliases OR elementId(receiver) = $receiverElementId)
            SET r.status = 'REJECTED', r.responded_at = datetime()
            RETURN r.status AS status
        `, {
            senderIdAliases: senderLookup.aliases,
            senderElementId: senderLookup.elementId,
            receiverIdAliases: receiverLookup.aliases,
            receiverElementId: receiverLookup.elementId
        });
        if (!result.records.length) return res.status(404).json({ error: 'Pending request not found' });
        res.json({ status: 'REJECTED' });
    } catch (err) {
        console.error('Reject request error:', err);
        res.status(500).json({ error: 'Server error' });
    } finally {
        await session.close();
    }
});

/**
 * Get Incoming Requests
 */
router.get('/notifications', async (req, res) => {
    const userId = req.headers['x-user-id'];
    if (!userId) return res.status(400).json({ error: 'Missing x-user-id header' });

    const session = driver.session();
    try {
        const userLookup = graphIdLookup(userId);
        const result = await session.run(`
            MATCH (me)-[r:REQUESTED_CONNECTION {status: 'ACCEPTED'}]->(receiver)
            WHERE toString(me.id) IN $userIdAliases OR elementId(me) = $userElementId
            WITH coalesce(toString(receiver.id), 'neo4j:' + elementId(receiver)) AS receiver_id,
                coalesce(receiver.name, receiver.founder, receiver.company) AS receiver_name,
                collect(r) AS requests
            WITH receiver_id, receiver_name, requests[0] AS r
            RETURN elementId(r) AS id, receiver_id, receiver_name, toString(r.responded_at) AS responded_at
            ORDER BY responded_at DESC
        `, { userIdAliases: userLookup.aliases, userElementId: userLookup.elementId });
        res.json(result.records.map(record => ({
            id: record.get('id'), receiver_id: record.get('receiver_id'),
            receiver_name: record.get('receiver_name'), responded_at: record.get('responded_at')
        })));
    } catch (err) {
        console.error('Notification fetch error:', err);
        res.status(500).json({ error: 'Server error' });
    } finally {
        await session.close();
    }
});

router.get('/connected', async (req, res) => {
    const userId = req.headers['x-user-id'];
    if (!userId) return res.status(400).json({ error: 'Missing x-user-id header' });
    const session = driver.session();
    try {
        const userLookup = graphIdLookup(userId);
        const result = await session.run(`
            MATCH (me)-[:CONNECTED_TO]-(other)
            WHERE toString(me.id) IN $userIdAliases OR elementId(me) = $userElementId
            RETURN DISTINCT coalesce(toString(other.id), 'neo4j:' + elementId(other)) AS other_id,
                CASE WHEN 'Investor' IN labels(other) THEN other.name
                     ELSE coalesce(other.founder, other.name, other.company) END AS other_name,
                CASE WHEN 'Investor' IN labels(other) THEN 'investor' ELSE 'founder' END AS other_role
        `, { userIdAliases: userLookup.aliases, userElementId: userLookup.elementId });
        res.json(result.records.map(record => ({
            id: record.get('other_id'), name: record.get('other_name'), role: record.get('other_role')
        })));
    } catch (error) {
        console.error('Connected profile fetch error:', error.message);
        res.status(500).json({ error: 'Could not load connected profiles.' });
    } finally {
        await session.close();
    }
});

router.post('/remove-request', async (req, res) => {
    const userId = String(req.auth?.id || req.get('x-user-id') || '');
    const connectionId = String(req.body?.connectionId || '');
    const targetUserId = String(req.body?.targetUserId || '');
    const targetLookup = graphIdLookup(targetUserId);
    const userLookup = graphIdLookup(userId);
    if (!userId || (!connectionId && !targetUserId)) return res.status(400).json({ error: 'A connected profile is required.' });
    const session = driver.session();
    try {
        const result = await session.run(`
            MATCH (me)-[:CONNECTED_TO]-(other)
            WHERE toString(me.id) IN $userIdAliases OR elementId(me) = $userElementId
            WITH me, other,
                CASE WHEN toString(me.id) <= toString(other.id)
                    THEN 'conn_' + toString(me.id) + '_' + toString(other.id)
                    ELSE 'conn_' + toString(other.id) + '_' + toString(me.id) END AS pairId
            WHERE ($targetUserId <> '' AND (toString(other.id) IN $targetUserAliases OR elementId(other) = $targetElementId))
               OR ($targetUserId = '' AND pairId = $connectionId)
            WITH me, other,
                CASE WHEN toString(me.id) <= toString(other.id) THEN me ELSE other END AS nodeA,
                CASE WHEN toString(me.id) <= toString(other.id) THEN other ELSE me END AS nodeB
            MERGE (nodeA)-[r:CONNECTION_REMOVAL_REQUEST]->(nodeB)
            ON CREATE SET r.status = 'PENDING', r.requestedBy = $userId, r.requestedAt = datetime()
            ON MATCH SET r.status = CASE WHEN r.status IN ['REJECTED', 'SUPERSEDED', 'ACCEPTED'] THEN 'PENDING' ELSE r.status END,
                r.requestedBy = CASE WHEN r.status IN ['REJECTED', 'SUPERSEDED', 'ACCEPTED'] THEN $userId ELSE r.requestedBy END,
                r.requestedAt = CASE WHEN r.status IN ['REJECTED', 'SUPERSEDED', 'ACCEPTED'] THEN datetime() ELSE r.requestedAt END
            RETURN r.status AS status
        `, { userId, connectionId, targetUserId, targetUserAliases: targetLookup.aliases, targetElementId: targetLookup.elementId, userIdAliases: userLookup.aliases, userElementId: userLookup.elementId });
        if (!result.records.length) return res.status(404).json({ error: 'This profile is not an active connection.' });
        const status = result.records[0].get('status');
        if (status === 'ACCEPTED') return res.status(409).json({ error: 'This connection has already been removed.' });
        res.json({ status });
    } catch (error) {
        console.error('Connection removal request failed:', error.message);
        res.status(500).json({ error: 'Could not request connection removal.' });
    } finally { await session.close(); }
});

router.get('/remove-status/:connectionId', async (req, res) => {
    const userId = String(req.auth?.id || req.get('x-user-id') || '');
    const connectionId = String(req.params.connectionId || '');
    if (!userId) return res.status(400).json({ error: 'Missing user ID.' });
    const session = driver.session();
    try {
        const result = await session.run(`
            MATCH (me)-[r:CONNECTION_REMOVAL_REQUEST]-(other)
            WHERE toString(me.id) IN $userIdAliases OR elementId(me) = $userElementId
            WITH me, other, r,
                CASE WHEN toString(me.id) <= toString(other.id)
                    THEN 'conn_' + toString(me.id) + '_' + toString(other.id)
                    ELSE 'conn_' + toString(other.id) + '_' + toString(me.id) END AS pairId
            WHERE pairId = $connectionId
            RETURN r.status AS status, r.requestedBy AS requestedBy, elementId(r) AS requestId
            ORDER BY r.requestedAt DESC LIMIT 1
        `, { userId, connectionId, ...graphIdLookup(userId) });
        if (!result.records.length) return res.json({ status: 'NONE' });
        const row = result.records[0];
        res.json({ status: row.get('status'), requestedBy: row.get('requestedBy'), requestId: row.get('requestId') });
    } catch (error) {
        console.error('Connection removal status failed:', error.message);
        res.status(500).json({ error: 'Could not load connection removal status.' });
    } finally { await session.close(); }
});

router.post('/remove-respond', async (req, res) => {
    const userId = String(req.auth?.id || req.get('x-user-id') || '');
    const requestId = String(req.body?.requestId || '');
    const decision = String(req.body?.decision || '').toUpperCase();
    if (!userId || !requestId || !['ACCEPTED', 'REJECTED'].includes(decision)) {
        return res.status(400).json({ error: 'Choose whether to agree to the removal request.' });
    }
    const session = driver.session();
    try {
        const result = await session.run(`
            MATCH (me)-[r:CONNECTION_REMOVAL_REQUEST]-(other)
            WHERE elementId(r) = $requestId AND r.status = 'PENDING' AND r.requestedBy <> $userId
              AND (toString(me.id) IN $userIdAliases OR elementId(me) = $userElementId
                OR ($userRole = 'founder' AND 'Company' IN labels(me)
                    AND toLower(trim(coalesce(me.founder, ''))) = toLower($userName)
                    AND toLower(trim(coalesce(me.name, ''))) = toLower($organization))
                OR ($userRole = 'investor' AND 'Investor' IN labels(me)
                    AND toLower(trim(coalesce(me.name, ''))) = toLower($userName)
                    AND toLower(trim(coalesce(me.firm_name, ''))) = toLower($organization)))
            SET r.status = $decision, r.respondedBy = $userId, r.respondedAt = datetime()
            WITH me, other, r
            CALL {
                WITH me, other
                OPTIONAL MATCH (me)-[c:CONNECTED_TO]-(other)
                WITH c WHERE c IS NOT NULL AND $decision = 'ACCEPTED'
                DELETE c
                RETURN count(c) AS removed
            }
            WITH me, other, r
            OPTIONAL MATCH (sender)-[accepted:REQUESTED_CONNECTION {status: 'ACCEPTED'}]->(receiver)
            WHERE (sender = me AND receiver = other) OR (sender = other AND receiver = me)
            SET accepted.status = CASE WHEN $decision = 'ACCEPTED' THEN 'REMOVED' ELSE accepted.status END,
                accepted.removedAt = CASE WHEN $decision = 'ACCEPTED' THEN datetime() ELSE accepted.removedAt END
            RETURN r.status AS status
        `, { userId, requestId, decision, userIdAliases: graphIdLookup(userId).aliases, userElementId: graphIdLookup(userId).elementId,
            userRole: String(req.auth?.role || '').toLowerCase(), userName: String(req.auth?.name || ''), organization: String(req.auth?.organization || '') });
        if (!result.records.length) return res.status(409).json({ error: 'No removal request is waiting for your agreement.' });
        res.json({ status: result.records[0].get('status') });
    } catch (error) {
        console.error('Connection removal decision failed:', error.message);
        res.status(500).json({ error: 'Could not record your decision.' });
    } finally { await session.close(); }
});

router.get('/removal-requests/incoming', async (req, res) => {
    const userId = String(req.auth?.id || req.get('x-user-id') || '');
    if (!userId) return res.status(400).json({ error: 'Missing user ID.' });
    const lookup = graphIdLookup(userId);
    const session = driver.session();
    try {
        const result = await session.run(`
            MATCH (me)-[r:CONNECTION_REMOVAL_REQUEST]-(requester)
            WHERE r.status = 'PENDING' AND r.requestedBy <> $userId
              AND (toString(me.id) IN $userIdAliases OR elementId(me) = $userElementId
                OR ($userRole = 'founder' AND 'Company' IN labels(me)
                    AND toLower(trim(coalesce(me.founder, ''))) = toLower($userName)
                    AND toLower(trim(coalesce(me.name, ''))) = toLower($organization))
                OR ($userRole = 'investor' AND 'Investor' IN labels(me)
                    AND toLower(trim(coalesce(me.name, ''))) = toLower($userName)
                    AND toLower(trim(coalesce(me.firm_name, ''))) = toLower($organization)))
            RETURN DISTINCT elementId(r) AS requestId,
                coalesce(toString(requester.id), elementId(requester)) AS requesterId,
                CASE WHEN 'Investor' IN labels(requester) THEN requester.name
                     ELSE coalesce(requester.founder, requester.name, requester.company) END AS requesterName,
                CASE WHEN 'Investor' IN labels(requester) THEN requester.firm_name
                     ELSE coalesce(requester.company, requester.name) END AS requesterHeadline
            ORDER BY requesterName
        `, { userId, userIdAliases: lookup.aliases, userElementId: lookup.elementId,
            userRole: String(req.auth?.role || '').toLowerCase(), userName: String(req.auth?.name || ''), organization: String(req.auth?.organization || '') });
        res.json(result.records.map(record => ({ requestId: record.get('requestId'), requesterId: record.get('requesterId'), requesterName: record.get('requesterName'), requesterHeadline: record.get('requesterHeadline') })));
    } catch (error) {
        console.error('Incoming connection removal requests failed:', error.message);
        res.status(500).json({ error: 'Could not load connection removal requests.' });
    } finally { await session.close(); }
});

router.get('/requests/incoming', async (req, res) => {
    const userId = req.headers['x-user-id'];
    if (!userId) return res.status(400).json({ error: 'Missing x-user-id header' });

    const session = driver.session();
    try {
        const userLookup = graphIdLookup(userId);
        // Find requests directed AT this user
        // We don't know the user's role easily from header (unless passed), 
        // asking for both labels is safest or check if it exists.
        // Queries both possibilities:
        const query = `
            MATCH (sender)-[r:REQUESTED_CONNECTION {status: 'PENDING'}]->(me)
            WHERE toString(me.id) IN $userIdAliases OR elementId(me) = $userElementId
            WITH coalesce(toString(sender.id), 'neo4j:' + elementId(sender)) AS sender_id, labels(sender) AS sender_labels,
                sender.name AS sender_name, sender.firm_name AS sender_firm,
                coalesce(sender.company, sender.name) AS sender_company,
                sender.founder AS sender_founder, collect(r) AS requests
            WITH sender_id, sender_labels, sender_name, sender_firm, sender_company,
                sender_founder, requests[0] AS r
            RETURN 
                sender_id as sender_id,
                sender_labels,
                sender_name,
                sender_firm,
                sender_company,
                sender_founder,
                r.message as message,
                r.created_at as created_at
        `;

        const result = await session.run(query, { userIdAliases: userLookup.aliases, userElementId: userLookup.elementId });

        const mapped = result.records.map(rec => {
            const labels = rec.get('sender_labels');
            const isInvestor = labels.includes('Investor');
            const senderRole = isInvestor ? 'INVESTOR' : 'FOUNDER';
            const senderName = isInvestor ? rec.get('sender_name') : rec.get('sender_founder'); // Company node has 'founder' prop as name often? 
            // Wait, server.js says: Company node: founder=name, name=company_name
            // Let's re-verify server.js mapping. 
            // In server.js login: founder -> u.founder AS name, u.name AS headline
            // So 'sender_name' here should be the person's name.

            const name = isInvestor ? rec.get('sender_name') : rec.get('sender_founder');
            const headline = isInvestor ? rec.get('sender_firm') : rec.get('sender_company'); // Name of company is headline

            return {
                id: `${rec.get('sender_id')}_${userId}_${senderRole}`, // Synthetic ID for "Accept" endpoint
                sender_id: rec.get('sender_id'),
                sender_role: senderRole,
                sender_name: name,
                sender_headline: headline,
                sender_avatar: isInvestor
                    ? 'https://cdn-icons-png.flaticon.com/512/147/147144.png'
                    : 'https://cdn-icons-png.flaticon.com/512/149/149071.png',
                message: rec.get('message'),
                // created_at: rec.get('created_at').toString() // returns Neo4j object, simplfy:
                created_at: new Date().toISOString()
            };
        });

        res.json(mapped);
    } catch (err) {
        console.error("Neo4j Incoming Error:", err);
        res.status(500).json({ error: 'Server error' });
    } finally {
        session.close();
    }
});

/**
 * Get Outgoing Requests
 */
router.get('/requests/outgoing', async (req, res) => {
    const userId = req.headers['x-user-id'];
    const session = driver.session();
    try {
        if (!userId) return res.status(400).json({ error: 'Missing x-user-id header' });
        const userLookup = graphIdLookup(userId);
        const query = `
            MATCH (me)-[r:REQUESTED_CONNECTION {status: 'PENDING'}]->(receiver)
            WHERE toString(me.id) IN $userIdAliases OR elementId(me) = $userElementId
            RETURN DISTINCT coalesce(toString(receiver.id), 'neo4j:' + elementId(receiver)) as receiver_id,
                CASE WHEN 'Investor' IN labels(receiver) THEN receiver.name
                     ELSE coalesce(receiver.founder, receiver.name, receiver.company) END as receiver_name,
                CASE WHEN 'Investor' IN labels(receiver) THEN 'investor' ELSE 'founder' END as receiver_role,
                r.status as status
        `;
        const result = await session.run(query, { userIdAliases: userLookup.aliases, userElementId: userLookup.elementId });
        res.json(result.records.map(r => ({
            receiver_id: r.get('receiver_id'),
            receiver_name: r.get('receiver_name'),
            receiver_role: r.get('receiver_role'),
            status: r.get('status')
        })));
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Server error' });
    } finally {
        session.close();
    }
});

/**
 * Accept Request
 * Endpoint: POST /accept/:id
 * ID expected: "senderId_receiverId_senderRole" (Synthetic) OR just handle logic if we parse it.
 * Actually, checking the Frontend App.tsx, it calls handleAcceptRequest(requestId).
 * In NotificationsPage (implied), it renders the list using the 'id' we returned in GET /incoming.
 */
router.post('/accept/:id', async (req, res) => {
    const { id } = req.params; // Synthetic ID
    const userId = req.headers['x-user-id']; // Me (The Receiver)

    if (!userId) return res.status(400).json({ error: 'Missing x-user-id header' });

    // Parse the Synthetic ID: senderId_receiverId_senderRole
    // receiverId should match userId
    const parts = id.split('_');
    if (parts.length < 2) return res.status(400).json({ error: 'Invalid Request ID format' });

    const senderId = parts[0];
    const receiverIdFromId = parts[1]; // Should be me
    // Optional parts[2] is role

    if (!sameGraphId(receiverIdFromId, userId)) {
        return res.status(403).json({ error: 'Unauthorized: ID mismatch' });
    }

    const session = driver.session();
    try {
        const senderLookup = graphIdLookup(senderId);
        const receiverLookup = graphIdLookup(userId);
        // Transaction: 
        // 1. Mark REQUESTED_CONNECTION as ACCEPTED
        // 2. Create CONNECTED_TO relationships (bidirectional)

        // We match ANY label for sender since we have ID.
        // But matching by ID on generic nodes might be slow without label. 
        // We'll trust ID uniqueness or try both.

        const query = `
            MATCH (s)-[r:REQUESTED_CONNECTION]->(me)
            WHERE (toString(s.id) IN $senderIdAliases OR elementId(s) = $senderElementId)
              AND (toString(me.id) IN $userIdAliases OR elementId(me) = $userElementId)
            SET r.status = 'ACCEPTED', r.responded_at = datetime()
            MERGE (s)-[:CONNECTED_TO]->(me)
            MERGE (me)-[:CONNECTED_TO]->(s)
            WITH s, me, r
            CALL {
                WITH s, me
                OPTIONAL MATCH (s)-[removal:CONNECTION_REMOVAL_REQUEST]-(me)
                WHERE removal.status = 'ACCEPTED'
                SET removal.status = 'SUPERSEDED', removal.supersededAt = datetime()
                RETURN count(removal) AS superseded
            }
            RETURN r.status as status
        `;

        const result = await session.run(query, {
            senderIdAliases: senderLookup.aliases,
            senderElementId: senderLookup.elementId,
            userIdAliases: receiverLookup.aliases,
            userElementId: receiverLookup.elementId
        });

        if (result.records.length === 0) {
            return res.status(404).json({ error: 'Request not found' });
        }

        res.json({ status: 'ACCEPTED' });

    } catch (err) {
        console.error("Accept Error:", err);
        res.status(500).json({ error: 'Server error processing acceptance' });
    } finally {
        session.close();
    }
});

module.exports = router;

