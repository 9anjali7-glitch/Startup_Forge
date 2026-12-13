// Synthetic examples are created only when a demo scenario is explicitly checked.
// MERGE makes this safe to repeat after restarts without touching other graph data.
async function ensureCoiDemoFixtures(session) {
  await session.run(`
    MERGE (investor:Investor {id: 'demo-investor-jordan-lee'})
    SET investor.name = 'Jordan Lee (Demo Investor)', investor.firm_name = 'Northstar Capital (Demo)',
        investor.domain = 'Healthcare Technology', investor.demo_fixture = true
    MERGE (domain:Domain {name: 'Healthcare Technology'})
    MERGE (portfolio:Company {id: 'demo-direct-portfolio'})
    SET portfolio.name = 'Harbor Health Analytics', portfolio.domain = 'Healthcare Technology',
        portfolio.description = 'Synthetic healthcare data platform used as a direct conflict demo.', portfolio.demo_fixture = true
    MERGE (directTarget:Company {id: 'demo-direct-target'})
    SET directTarget.name = 'Northstar Care Systems', directTarget.domain = 'Healthcare Technology',
        directTarget.description = 'Synthetic target used to demonstrate a direct portfolio conflict.', directTarget.demo_fixture = true
    MERGE (investor)-[investment:INVESTED_IN]->(portfolio)
    SET investment.evidence_type = 'synthetic demo fixture', investment.notes = 'Illustrative demo relationship; not a real diligence finding.'
    MERGE (portfolio)-[:OPERATES_IN]->(domain)
    MERGE (directTarget)-[:OPERATES_IN]->(domain)
    MERGE (portfolio)-[direct:COMPETES_WITH]->(directTarget)
    SET direct.evidence_type = 'synthetic demo fixture', direct.notes = 'Illustrative direct competitor relationship; not a real-world finding.'

    MERGE (parent:Company {id: 'demo-indirect-parent'})
    SET parent.name = 'Summit Digital Holdings', parent.description = 'Synthetic holding company used for the indirect conflict demo.', parent.demo_fixture = true
    MERGE (subsidiary:Company {id: 'demo-indirect-subsidiary'})
    SET subsidiary.name = 'Summit Care Networks', subsidiary.domain = 'Healthcare Technology',
        subsidiary.description = 'Synthetic subsidiary used for the indirect conflict demo.', subsidiary.demo_fixture = true
    MERGE (indirectTarget:Company {id: 'demo-indirect-target'})
    SET indirectTarget.name = 'Cedarline Health', indirectTarget.domain = 'Healthcare Technology',
        indirectTarget.description = 'Synthetic target used to demonstrate an indirect ownership conflict.', indirectTarget.demo_fixture = true
    MERGE (investor)-[parentInvestment:INVESTED_IN]->(parent)
    SET parentInvestment.evidence_type = 'synthetic demo fixture', parentInvestment.notes = 'Illustrative demo relationship; not a real diligence finding.'
    MERGE (parent)-[ownership:HAS_SUBSIDIARY]->(subsidiary)
    SET ownership.evidence_type = 'synthetic demo fixture'
    MERGE (subsidiary)-[indirect:COMPETES_WITH]->(indirectTarget)
    SET indirect.evidence_type = 'synthetic demo fixture', indirect.notes = 'Illustrative indirect competitor relationship; not a real-world finding.'

    MERGE (sectorPortfolio:Company {id: 'demo-sector-portfolio'})
    SET sectorPortfolio.name = 'Meridian Claims Data', sectorPortfolio.domain = 'Healthcare Technology',
        sectorPortfolio.description = 'Synthetic portfolio company used for a same-sector screening example.', sectorPortfolio.demo_fixture = true
    MERGE (sectorTarget:Company {id: 'demo-sector-target'})
    SET sectorTarget.name = 'Bluewater Patient Systems', sectorTarget.domain = 'Healthcare Technology',
        sectorTarget.description = 'Synthetic target used for a same-sector screening example.', sectorTarget.demo_fixture = true
    MERGE (investor)-[sectorInvestment:INVESTED_IN]->(sectorPortfolio)
    SET sectorInvestment.evidence_type = 'synthetic demo fixture', sectorInvestment.notes = 'Illustrative demo relationship; not a real diligence finding.'
    MERGE (sectorPortfolio)-[:OPERATES_IN]->(domain)
    MERGE (sectorTarget)-[:OPERATES_IN]->(domain)
  `);
}


async function ensureCoiSyntheticSamples(session) {
  await session.run(`
    MERGE (aster:Investor {id: 'synthetic-investor-aster-vale'})
    SET aster.name = 'Aster Vale Ventures', aster.firm_name = 'Aster Vale Ventures',
        aster.domain = 'Financial Technology', aster.demo_fixture = true,
        aster.synthetic_sample = true, aster.profile_source = 'StartupForge synthetic sample data'
    MERGE (cobalt:Company {id: 'synthetic-cobalt-ledger'})
    SET cobalt.name = 'Cobalt Ledger Systems', cobalt.domain = 'Financial Technology',
        cobalt.description = 'Synthetic portfolio company used only in a conflict screening sample.',
        cobalt.demo_fixture = true, cobalt.synthetic_sample = true
    MERGE (pineforge:Company {id: 'synthetic-pineforge-payments'})
    SET pineforge.name = 'Pineforge Payments', pineforge.domain = 'Financial Technology',
        pineforge.description = 'Synthetic target company used only in a conflict screening sample.',
        pineforge.demo_fixture = true, pineforge.synthetic_sample = true
    MERGE (aster)-[asterInvestment:INVESTED_IN]->(cobalt)
    SET asterInvestment.evidence_type = 'synthetic test fixture',
        asterInvestment.notes = 'Fictional investment created for a StartupForge screening sample.'
    MERGE (cobalt)-[asterCompetition:COMPETES_WITH]->(pineforge)
    SET asterCompetition.evidence_type = 'synthetic test fixture',
        asterCompetition.notes = 'Fictional competitor link created for a StartupForge screening sample.'

    MERGE (morrow:Investor {id: 'synthetic-investor-morrow-bay'})
    SET morrow.name = 'Morrow Bay Capital', morrow.firm_name = 'Morrow Bay Capital',
        morrow.domain = 'Financial Technology', morrow.demo_fixture = true,
        morrow.synthetic_sample = true, morrow.profile_source = 'StartupForge synthetic sample data'
    MERGE (copperleaf:Company {id: 'synthetic-copperleaf-holdings'})
    SET copperleaf.name = 'Copperleaf Holdings', copperleaf.domain = 'Financial Technology',
        copperleaf.description = 'Synthetic parent company used only in a conflict screening sample.',
        copperleaf.demo_fixture = true, copperleaf.synthetic_sample = true
    MERGE (fieldstone:Company {id: 'synthetic-fieldstone-billing'})
    SET fieldstone.name = 'Fieldstone Billing', fieldstone.domain = 'Financial Technology',
        fieldstone.description = 'Synthetic subsidiary used only in a conflict screening sample.',
        fieldstone.demo_fixture = true, fieldstone.synthetic_sample = true
    MERGE (silverline:Company {id: 'synthetic-silverline-pay'})
    SET silverline.name = 'Silverline Pay', silverline.domain = 'Financial Technology',
        silverline.description = 'Synthetic target company used only in a conflict screening sample.',
        silverline.demo_fixture = true, silverline.synthetic_sample = true
    MERGE (morrow)-[morrowInvestment:INVESTED_IN]->(copperleaf)
    SET morrowInvestment.evidence_type = 'synthetic test fixture',
        morrowInvestment.notes = 'Fictional investment created for a StartupForge screening sample.'
    MERGE (copperleaf)-[morrowOwnership:HAS_SUBSIDIARY]->(fieldstone)
    SET morrowOwnership.evidence_type = 'synthetic test fixture'
    MERGE (fieldstone)-[morrowCompetition:COMPETES_WITH]->(silverline)
    SET morrowCompetition.evidence_type = 'synthetic test fixture',
        morrowCompetition.notes = 'Fictional competitor link created for a StartupForge screening sample.'

    MERGE (juniper:Investor {id: 'synthetic-investor-juniper-strand'})
    SET juniper.name = 'Juniper Strand Partners', juniper.firm_name = 'Juniper Strand Partners',
        juniper.domain = 'Robotics', juniper.demo_fixture = true,
        juniper.synthetic_sample = true, juniper.profile_source = 'StartupForge synthetic sample data'
    MERGE (brightwell:Company {id: 'synthetic-brightwell-robotics'})
    SET brightwell.name = 'Brightwell Robotics', brightwell.domain = 'Robotics',
        brightwell.description = 'Synthetic portfolio company used only in a conflict screening sample.',
        brightwell.demo_fixture = true, brightwell.synthetic_sample = true
    MERGE (northwind:Company {id: 'synthetic-northwind-automation'})
    SET northwind.name = 'Northwind Automation', northwind.domain = 'Robotics',
        northwind.description = 'Synthetic target company used only in a conflict screening sample.',
        northwind.demo_fixture = true, northwind.synthetic_sample = true
    MERGE (juniper)-[juniperInvestment:INVESTED_IN]->(brightwell)
    SET juniperInvestment.evidence_type = 'synthetic test fixture',
        juniperInvestment.notes = 'Fictional investment created for a StartupForge screening sample.'
    MERGE (brightwell)-[juniperCompetition:COMPETES_WITH]->(northwind)
    SET juniperCompetition.evidence_type = 'synthetic test fixture',
        juniperCompetition.notes = 'Fictional competitor link created for a StartupForge screening sample.'

    MERGE (cinder:Investor {id: 'synthetic-investor-cinder-peak'})
    SET cinder.name = 'Cinder Peak Capital', cinder.firm_name = 'Cinder Peak Capital',
        cinder.domain = 'Healthcare Technology', cinder.demo_fixture = true,
        cinder.synthetic_sample = true, cinder.profile_source = 'StartupForge synthetic sample data'
    MERGE (ridgeway:Company {id: 'synthetic-ridgeway-health'})
    SET ridgeway.name = 'Ridgeway Health Holdings', ridgeway.domain = 'Healthcare Technology',
        ridgeway.description = 'Synthetic parent company used only in a conflict screening sample.',
        ridgeway.demo_fixture = true, ridgeway.synthetic_sample = true
    MERGE (clearwater:Company {id: 'synthetic-clearwater-care'})
    SET clearwater.name = 'Clearwater Care Network', clearwater.domain = 'Healthcare Technology',
        clearwater.description = 'Synthetic subsidiary used only in a conflict screening sample.',
        clearwater.demo_fixture = true, clearwater.synthetic_sample = true
    MERGE (hearthside:Company {id: 'synthetic-hearthside-clinics'})
    SET hearthside.name = 'Hearthside Clinics', hearthside.domain = 'Healthcare Technology',
        hearthside.description = 'Synthetic target company used only in a conflict screening sample.',
        hearthside.demo_fixture = true, hearthside.synthetic_sample = true
    MERGE (cinder)-[cinderInvestment:INVESTED_IN]->(ridgeway)
    SET cinderInvestment.evidence_type = 'synthetic test fixture',
        cinderInvestment.notes = 'Fictional investment created for a StartupForge screening sample.'
    MERGE (ridgeway)-[cinderOwnership:HAS_SUBSIDIARY]->(clearwater)
    SET cinderOwnership.evidence_type = 'synthetic test fixture'
    MERGE (clearwater)-[cinderCompetition:COMPETES_WITH]->(hearthside)
    SET cinderCompetition.evidence_type = 'synthetic test fixture',
        cinderCompetition.notes = 'Fictional competitor link created for a StartupForge screening sample.'
  `);
}

async function ensureCoiPublicExamples(session) {
  await session.run(`
    MERGE (berkshire:Investor {id: 'public-example-berkshire-hathaway'})
    SET berkshire.name = 'Berkshire Hathaway Inc. (Public Example)',
        berkshire.firm_name = 'Berkshire Hathaway Inc.', berkshire.domain = 'Diversified Holdings',
        berkshire.demo_fixture = true, berkshire.demo_kind = 'public-source example',
        berkshire.profile_image_url = 'https://thumb.wikimedia.org/wikipedia/commons/thumb/6/6e/Berkshire-Hathaway-Logo.svg/960px-Berkshire-Hathaway-Logo.svg.png',
        berkshire.website = 'https://www.berkshirehathaway.com/',
        berkshire.headquarters = 'Omaha, Nebraska, United States',
        berkshire.profile_summary = 'Diversified holding company; public equity positions are reported periodically in SEC filings.'
    MERGE (apple:Company {id: 'public-example-apple'})
    SET apple.name = 'Apple Inc.', apple.domain = 'Consumer Electronics', apple.demo_fixture = true,
        apple.demo_kind = 'public-source example', apple.website = 'https://www.apple.com/',
        apple.profile_summary = 'Publicly traded technology company; SEC records report Berkshire equity holdings.'
    MERGE (samsung:Company {id: 'public-example-samsung'})
    SET samsung.name = 'Samsung Electronics Co., Ltd.', samsung.domain = 'Consumer Electronics',
        samsung.demo_fixture = true, samsung.demo_kind = 'public-source example', samsung.website = 'https://www.samsung.com/'
    MERGE (berkshire)-[bhApple:INVESTED_IN]->(apple)
    SET bhApple.evidence_type = 'public-source example; SEC 13F reported 2026-06-30',
        bhApple.source_url = 'https://www.sec.gov/Archives/edgar/data/1067983/000119312526352200/0001193125-26-352200-index.htm',
        bhApple.source_as_of = '2026-06-30',
        bhApple.notes = 'The SEC 2026 Q2 13F information table reports Berkshire holdings of 227,917,808 Apple shares as of June 30, 2026. A quarterly reported position, not a live holdings feed.'
    MERGE (apple)-[appleSamsung:COMPETES_WITH]->(samsung)
    SET appleSamsung.evidence_type = 'public-source example; Samsung filing dated 2026-03-12',
        appleSamsung.source_url = 'https://www1.hkexnews.hk/listedco/listconews/sehk/2026/0312/2026031200834.pdf',
        appleSamsung.source_as_of = '2026-03-12',
        appleSamsung.notes = 'Samsung identifies Apple as a competitor in mobile phones in its 2026 filing.'

    MERGE (beats:Company {id: 'public-example-beats-electronics'})
    SET beats.name = 'Beats Electronics', beats.domain = 'Consumer Audio', beats.demo_fixture = true,
        beats.demo_kind = 'public-source example', beats.website = 'https://www.beatsbydre.com/'
    MERGE (bose:Company {id: 'public-example-bose'})
    SET bose.name = 'Bose Corporation', bose.domain = 'Consumer Audio', bose.demo_fixture = true,
        bose.demo_kind = 'public-source example', bose.website = 'https://www.bose.com/'
    MERGE (apple)-[appleBeats:HAS_SUBSIDIARY]->(beats)
    SET appleBeats.evidence_type = 'public-source example; Beats company profile says acquired July 2014',
        appleBeats.source_url = 'https://www.beatsbydre.com/company/aboutus',
        appleBeats.source_as_of = '2014-07',
        appleBeats.notes = 'Beats’ official company profile states Apple acquired Beats in July 2014.'
    MERGE (beats)-[beatsBose:COMPETES_WITH]->(bose)
    SET beatsBose.evidence_type = 'public-source example; European Commission market evidence dated 2014-07-25',
        beatsBose.source_url = 'https://ec.europa.eu/competition/mergers/cases/decisions/m7290_20140725_20310_3804651_EN.pdf',
        beatsBose.source_as_of = '2014-07-25',
        beatsBose.notes = 'The Commission decision describes Bose products as closer in price and features to Beats than Apple’s products in the assessed headphone market. Historical market evidence; current overlap may differ.'
  `);
}

module.exports = { ensureCoiDemoFixtures, ensureCoiPublicExamples, ensureCoiSyntheticSamples };
