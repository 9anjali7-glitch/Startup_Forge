const express = require('express');
const { randomUUID } = require('crypto');
const normalizeAmount = value => String(value ?? '').replace(/[^0-9.]/g, '').replace(/\.00$/, '');
const router = express.Router();
const neo4j = require('neo4j-driver');
require('dotenv').config();

// Initialize Driver
const uri = process.env.NEO4J_URI || 'bolt://host.docker.internal:7687';
const driver = neo4j.driver(
    uri,
    neo4j.auth.basic(process.env.NEO4J_USER || 'neo4j', process.env.NEO4J_PASSWORD || 'password'),
    uri.startsWith('bolt') ? { encrypted: false } : {}
);

/**
 * GET Status
 * Checks for InvestmentReport nodes linked to this connectionId
 */
router.get('/status/:connectionId', async (req, res) => {
    const { connectionId } = req.params;
    const userId = String(req.auth?.id || '');
    if (!connectionId) return res.status(400).json({ error: "Missing connectionId" });

    const session = driver.session();
    try {
        // Find reports linked to this connection
        const result = await session.run(`
            MATCH (me {id: $userId})-[:CONNECTED_TO]-(other)
            WITH me, other, CASE WHEN toString(me.id) <= toString(other.id)
              THEN 'conn_' + toString(me.id) + '_' + toString(other.id)
              ELSE 'conn_' + toString(other.id) + '_' + toString(me.id) END AS pairId
            WHERE pairId = $connectionId
            MATCH (r:InvestmentReport {connectionId: pairId})
            RETURN DISTINCT r ORDER BY r.updated_at DESC
        `, { connectionId, userId });

        const reports = result.records.map(rec => {
            const node = rec.get('r');
            const report = node.properties;
            return {
                investmentId: report.investmentId || node.elementId,
                round: report.round,
                year: report.year,
                amount: report.amount,
                status: report.removalStatus === 'ACCEPTED' ? 'REMOVED' : (report.approvalStatus || 'PENDING_FOUNDER'),
                removalStatus: report.removalStatus || 'NONE',
                removalRequestedBy: report.removalRequestedBy,
                submittedBy: report.submittedBy,
                updatedAt: report.updated_at,
            };
        }).filter(report => report.amount != null);
        const current = reports.find(report => report.status === 'PENDING_FOUNDER') || reports[0];
        return res.json({
            status: current?.status || 'NONE',
            removalStatus: current?.removalStatus || 'NONE',
            removalRequestedBy: current?.removalRequestedBy,
            deal: current && current.status !== 'REMOVED' ? { round: current.round, year: current.year, amount: current.amount } : undefined,
            investorId: current?.submittedBy,
            investmentId: current?.investmentId,
            reports,
        });

    } catch (e) {
        console.error("Inv Status Error:", e);
        res.status(500).json({ error: "Server Error" });
    } finally {
        session.close();
    }
});

router.post('/remove-request', async (req, res) => {
    const userId = String(req.auth?.id || '');
    const connectionId = String(req.body?.connectionId || '');
    const investmentId = String(req.body?.investmentId || '');
    if (!userId || !connectionId) return res.status(400).json({ error: 'A connection is required.' });
    if (!investmentId) return res.status(400).json({ error: 'Choose the investment stage to remove.' });
    const session = driver.session();
    try {
        const result = await session.run(`
            MATCH (me {id: $userId})-[:CONNECTED_TO]-(other)
            WITH me, other, CASE WHEN toString(me.id) <= toString(other.id)
              THEN 'conn_' + toString(me.id) + '_' + toString(other.id)
              ELSE 'conn_' + toString(other.id) + '_' + toString(me.id) END AS pairId
            WHERE pairId = $connectionId
            MATCH (r:InvestmentReport {connectionId: pairId, role: 'investor', approvalStatus: 'ACCEPTED'})
            WHERE coalesce(r.investmentId, elementId(r)) = $investmentId
              AND r.amount IS NOT NULL AND coalesce(r.removalStatus, 'NONE') IN ['NONE', 'REJECTED']
            SET r.removalStatus = 'PENDING', r.removalRequestedBy = $userId,
                r.removalRequestedAt = datetime(), r.updated_at = datetime()
            RETURN r.removalStatus AS status
        `, { userId, connectionId, investmentId });
        if (!result.records.length) return res.status(409).json({ error: 'No confirmed investment is available to remove, or a request is already pending.' });
        res.json({ removalStatus: result.records[0].get('status') });
    } catch (error) {
        console.error('Investment removal request failed:', error.message);
        res.status(500).json({ error: 'Could not request investment removal.' });
    } finally { await session.close(); }
});

router.post('/remove-respond', async (req, res) => {
    const userId = String(req.auth?.id || '');
    const connectionId = String(req.body?.connectionId || '');
    const investmentId = String(req.body?.investmentId || '');
    const decision = String(req.body?.decision || '').toUpperCase();
    if (!userId || !connectionId || !investmentId || !['ACCEPTED', 'REJECTED'].includes(decision)) return res.status(400).json({ error: 'A valid stage removal decision is required.' });
    const session = driver.session();
    try {
        const result = await session.run(`
            MATCH (me {id: $userId})-[:CONNECTED_TO]-(other)
            WITH me, other, CASE WHEN toString(me.id) <= toString(other.id)
              THEN 'conn_' + toString(me.id) + '_' + toString(other.id)
              ELSE 'conn_' + toString(other.id) + '_' + toString(me.id) END AS pairId
            WHERE pairId = $connectionId
            MATCH (r:InvestmentReport {connectionId: pairId, role: 'investor', approvalStatus: 'ACCEPTED'})
            WHERE coalesce(r.investmentId, elementId(r)) = $investmentId
              AND r.removalStatus = 'PENDING' AND r.removalRequestedBy <> $userId
            SET r.removalStatus = $decision, r.removalRespondedBy = $userId,
                r.removalRespondedAt = datetime(), r.updated_at = datetime()
            RETURN r.removalStatus AS status
        `, { userId, connectionId, decision, investmentId });
        if (!result.records.length) return res.status(409).json({ error: 'No investment removal request is waiting for your agreement.' });
        res.json({ removalStatus: result.records[0].get('status') });
    } catch (error) {
        console.error('Investment removal decision failed:', error.message);
        res.status(500).json({ error: 'Could not record your decision.' });
    } finally { await session.close(); }
});

/**
 * POST Report (Intent)
 * Creates an InvestmentReport node with status='INTENT' or similar (just missing data)
 */
router.post('/report', async (req, res) => {
    const connectionId = String(req.body?.connectionId || '');
    const userId = String(req.auth?.id || '');
    if (!connectionId || !userId) return res.status(400).json({ error: "Missing info" });
    if (req.auth?.role !== 'investor') return res.status(403).json({ error: 'Only the investor can start an investment report.' });

    const session = driver.session();
    try {
        const result = await session.run(`
            MATCH (me:Investor {id: $userId})-[:CONNECTED_TO]-(founder:Company)
            WITH me, founder, CASE WHEN toString(me.id) <= toString(founder.id)
                THEN 'conn_' + toString(me.id) + '_' + toString(founder.id)
                ELSE 'conn_' + toString(founder.id) + '_' + toString(me.id) END AS pairId
            WHERE pairId = $connectionId
            MERGE (r:InvestmentReport {connectionId: pairId, submittedBy: $userId})
            ON CREATE SET r.created_at = datetime(), r.role = 'investor'
            RETURN r.connectionId AS connectionId
        `, { connectionId, userId });
        if (!result.records.length) return res.status(403).json({ error: 'You can only report an investment for a connected founder.' });
        res.json({ success: true });
    } catch (e) {
        console.error("Inv Report Error:", e);
        res.status(500).json({ error: "Server Error" });
    } finally {
        await session.close();
    }
});

/**
 * POST Confirm (Submit Data)
 * Updates the InvestmentReport node with actual details
 */
router.post('/confirm', async (req, res) => {
    const { connectionId, data } = req.body || {};
    const userId = String(req.auth?.id || '');
    const investmentId = String(req.body?.investmentId || randomUUID());
    if (!connectionId || !data || typeof data !== 'object' || Array.isArray(data)) {
        return res.status(400).json({ error: "Missing data" });
    }
    if (!userId || req.auth?.role !== 'investor') {
        return res.status(403).json({ error: 'Only the investor can submit investment details.' });
    }

    const round = String(data.round || '').trim();
    const year = String(data.year || '').trim();
    const amount = normalizeAmount(data.amount);
    const allowedRounds = new Set(['Pre-seed', 'Seed', 'Series A', 'Series B', 'Series C+']);
    if (!allowedRounds.has(round) || !/^\d{4}$/.test(year) || !(Number(amount) > 0)) {
        return res.status(400).json({ error: 'Choose a funding stage and enter a valid four-digit year and amount.' });
    }

    const session = driver.session();
    try {
        const membership = await session.run(`
            MATCH (me:Investor {id: $userId})-[:CONNECTED_TO]-(founder:Company)
            WITH me, founder, CASE WHEN toString(me.id) <= toString(founder.id)
                THEN 'conn_' + toString(me.id) + '_' + toString(founder.id)
                ELSE 'conn_' + toString(founder.id) + '_' + toString(me.id) END AS pairId
            WHERE pairId = $connectionId
            RETURN count(*) AS count
        `, { connectionId: String(connectionId), userId });
        if (membership.records[0]?.get('count')?.toNumber() === 0) {
            return res.status(403).json({ error: 'You can only submit investment details for a connected founder.' });
        }

        const pending = await session.run(`
            MATCH (r:InvestmentReport {connectionId: $connectionId, role: 'investor'})
            WHERE r.amount IS NOT NULL
              AND coalesce(r.approvalStatus, 'PENDING_FOUNDER') = 'PENDING_FOUNDER'
              AND coalesce(r.investmentId, elementId(r)) <> $investmentId
            RETURN r LIMIT 1
        `, { connectionId: String(connectionId), investmentId });
        if (pending.records.length) {
            return res.status(409).json({ error: 'Wait for the founder to review the current stage before submitting another.' });
        }

        const prior = await session.run(`
            MATCH (r:InvestmentReport {connectionId: $connectionId})
            WHERE coalesce(r.investmentId, elementId(r)) = $investmentId
            RETURN r.approvalStatus AS status
        `, { connectionId: String(connectionId), investmentId });
        if (prior.records[0]?.get('status') === 'ACCEPTED') {
            return res.status(409).json({ error: 'The founder already accepted this stage. Add a new stage instead.' });
        }

        await session.run(`
            MERGE (r:InvestmentReport {connectionId: $connectionId, investmentId: $investmentId})
            SET r.role = 'investor',
                r.submittedBy = $submittedBy,
                r.round = $round,
                r.year = $year,
                r.amount = $amount,
                r.approvalStatus = 'PENDING_FOUNDER',
                r.updated_at = datetime()
        `, {
            connectionId: String(connectionId),
            submittedBy: userId,
            investmentId,
            round,
            year,
            amount,
        });

        res.json({ status: 'PENDING_FOUNDER', investmentId });
    } catch (e) {
        console.error("Inv Confirm Error:", e);
        res.status(500).json({ error: "Server Error" });
    } finally {
        await session.close();
    }
});

router.post('/respond', async (req, res) => {
    const { connectionId, decision, investmentId } = req.body || {};
    const userId = String(req.auth?.id || '');
    const status = String(decision || '').toUpperCase();
    if (!connectionId || !userId || !investmentId || !['ACCEPTED', 'REJECTED'].includes(status)) return res.status(400).json({ error: 'A valid stage decision is required.' });
    if (req.auth?.role !== 'founder') return res.status(403).json({ error: 'Only the founder can accept or reject this report.' });
    const session = driver.session();
    try {
        const result = await session.run(`
            MATCH (me:Company {id: $userId})-[:CONNECTED_TO]-(investor:Investor)
            WITH me, investor, CASE WHEN toString(me.id) <= toString(investor.id)
                THEN 'conn_' + toString(me.id) + '_' + toString(investor.id)
                ELSE 'conn_' + toString(investor.id) + '_' + toString(me.id) END AS pairId
            WHERE pairId = $connectionId
            MATCH (r:InvestmentReport {connectionId: pairId, role: 'investor'})
            WHERE coalesce(r.investmentId, elementId(r)) = $investmentId
              AND toString(r.submittedBy) = toString(investor.id)
              AND r.amount IS NOT NULL AND coalesce(r.approvalStatus, 'PENDING_FOUNDER') = 'PENDING_FOUNDER'
            SET r.approvalStatus = $status, r.reviewedBy = $userId, r.reviewedAt = datetime(), r.updated_at = datetime()
            RETURN r.round AS round, r.year AS year, r.amount AS amount, r.approvalStatus AS status
        `, { connectionId: String(connectionId), status, userId, investmentId: String(investmentId) });
        if (!result.records.length) return res.status(409).json({ error: 'There is no pending investment stage to review.' });
        const row = result.records[0];
        res.json({ status: row.get('status'), investmentId, deal: { round: row.get('round'), year: row.get('year'), amount: row.get('amount') } });
    } catch (error) {
        console.error('Investment decision failed:', error);
        res.status(500).json({ error: 'Could not record the founder decision.' });
    } finally { await session.close(); }
});

router.get('/profile-history', async (req, res) => {
    const role = String(req.query.role || '').toLowerCase();
    const name = String(req.query.name || '').trim().slice(0, 120);
    const company = String(req.query.company || '').trim().slice(0, 160);
    if (!['founder', 'investor'].includes(role) || name.length < 2) {
        return res.status(400).json({ error: 'A valid profile role and name are required.' });
    }
    const session = driver.session();
    try {
        const result = await session.run(`
            MATCH (f:Company)-[:CONNECTED_TO]-(i:Investor)
            WITH f, i, CASE WHEN toString(f.id) < toString(i.id)
                THEN 'conn_' + toString(f.id) + '_' + toString(i.id)
                ELSE 'conn_' + toString(i.id) + '_' + toString(f.id) END AS connectionId
            MATCH (r:InvestmentReport {connectionId: connectionId, role: 'investor', approvalStatus: 'ACCEPTED'})
            WHERE r.amount IS NOT NULL AND coalesce(r.removalStatus, 'NONE') <> 'ACCEPTED'
              AND (($role = 'founder' AND
                    (toLower(trim(coalesce(f.founder, ''))) = toLower($name)
                     OR toLower(trim(coalesce(f.name, ''))) = toLower($name)
                     OR ($company <> '' AND toLower(trim(coalesce(f.name, ''))) = toLower($company))))
                OR ($role = 'investor' AND
                    toLower(trim(coalesce(i.name, ''))) = toLower($name)
                    AND ($company = '' OR toLower(trim(coalesce(i.firm_name, ''))) = toLower($company))))
            RETURN coalesce(f.name, f.company, f.founder) AS company,
                   coalesce(f.founder, f.name) AS founder, i.name AS investor,
                   r.round AS round, r.year AS year, r.amount AS amount,
                   toString(r.updated_at) AS time
            ORDER BY time DESC
        `, { role, name, company });
        return res.json(result.records.map(record => ({
            company: record.get('company'), founder: record.get('founder'),
            investor: record.get('investor'), round: record.get('round'),
            year: record.get('year'), amount: record.get('amount'), time: record.get('time'),
        })));
    } catch (error) {
        console.error('Registered profile investment history failed:', error.message);
        return res.status(503).json({ error: 'Investment history is temporarily unavailable.' });
    } finally {
        await session.close();
    }
});

/**
 * GET Updates
 * Returns confirmed investments from the network
 */
router.get('/updates', async (req, res) => {
    const userId = req.auth?.id || req.headers['x-user-id'];
    if (!userId) return res.status(401).json({ error: "Unauthorized" });

    const session = driver.session();
    try {
        // An investor submits one report and the founder accepts it in the inbox.
        // The accepted report is the agreed record; a second founder report is not created.
        const query = `
            MATCH (me {id: $userId})-[:CONNECTED_TO]-(other)
            WITH me, other,
              CASE WHEN toString(me.id) < toString(other.id)
                THEN 'conn_' + toString(me.id) + '_' + toString(other.id)
                ELSE 'conn_' + toString(other.id) + '_' + toString(me.id)
              END AS connectionId
            MATCH (r:InvestmentReport {connectionId: connectionId, role: 'investor', approvalStatus: 'ACCEPTED'})
            WHERE r.amount IS NOT NULL
              AND coalesce(r.removalStatus, 'NONE') <> 'ACCEPTED'
              AND toString(r.submittedBy) IN [toString(me.id), toString(other.id)]
            WITH DISTINCT r,
              CASE WHEN 'Company' IN labels(me) THEN me ELSE other END AS founderNode,
              CASE WHEN 'Investor' IN labels(me) THEN me ELSE other END AS investorNode
            RETURN founderNode.id AS founder_id,
                coalesce(founderNode.name, founderNode.company, founderNode.founder) AS company,
                founderNode.founder AS founder,
                investorNode.name AS investor,
                r.round AS round,
                r.amount AS amount,
                r.year AS year,
                toString(r.updated_at) AS time
            ORDER BY time DESC
        `;

        const result = await session.run(query, { userId });
        const updates = result.records.map(rec => ({
            founder_id: rec.get('founder_id'),
            company: rec.get('company'),
            founder: rec.get('founder'),
            investor: rec.get('investor'),
            round: rec.get('round'),
            amount: rec.get('amount'),
            year: rec.get('year'),
            time: rec.get('time')
        }));

        res.json(updates);

    } catch (e) {
        console.error("Inv Updates Error:", e);
        res.status(500).json({ error: "Server Error" });
    } finally {
        session.close();
    }
});

module.exports = router;



