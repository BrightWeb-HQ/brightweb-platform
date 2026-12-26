import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// Runs after checkWorkflowTransactions, which applies the marketing migrations.
export async function checkMarketingAudience({ db, service, connect, check }) {
  const topic = randomUUID(), otherTopic = randomUUID();
  await db.query("INSERT INTO marketing_topics(id,slug,label) VALUES($1,'audience-a','A'),($2,'audience-b','B')", [topic, otherTopic]);
  async function contact(email, { first = null, last = null, createdAt = '2026-01-01T00:00:00Z', topics = [], language, event } = {}) {
    const id = randomUUID();
    await db.query('INSERT INTO crm_contacts(id,email,first_name,last_name,created_at) VALUES($1,$2,$3,$4,$5)', [id, email, first, last, createdAt]);
    for (const topicId of topics) {
      await db.query("INSERT INTO marketing_subscriptions(contact_id,topic_id,status,consent_at) VALUES($1,$2,'subscribed',now())", [id, topicId]);
    }
    if (language) await db.query('INSERT INTO marketing_contact_settings(contact_id,preferred_language) VALUES($1,$2) ON CONFLICT (contact_id) DO UPDATE SET preferred_language=EXCLUDED.preferred_language', [id, language]);
    if (event) await db.query("INSERT INTO marketing_message_events(contact_id,event_type,occurred_at) VALUES($1,$2,now()-$3::interval)", [id, ...event]);
    return id;
  }
  const preview = async (rule, limit = 50, client = service) =>
    (await client.query('SELECT match_count::int AS count, sample FROM public.preview_marketing_segment($1,$2)', [JSON.stringify(rule), limit])).rows[0];
  const window = { createdAfter: '2030-01-01T00:00:00Z', createdBefore: '2030-01-02T00:00:00Z' };
  const at = '2030-01-01T12:00:00Z';

  await check('segment preview normalizes, orders and limits contacts like the application', async () => {
    const newest = await contact('\u00a0\tÉCOLE@Example.test\ufeff', { first: ' Ana ', last: 'Silva\u2003', createdAt: '2030-01-01T13:00:00Z' });
    const tied = [await contact('ONE@example.test', { first: '', last: 'Only', createdAt: at }), await contact('ΣΟΦΟΣ@example.test', { createdAt: at })].sort();
    await contact('\u3000\n', { createdAt: at });
    await contact(null, { createdAt: at });
    const all = await preview(window);
    assert.equal(all.count, 3);
    assert.deepEqual(all.sample.map(row => row.id), [newest, ...tied]);
    assert.deepEqual(all.sample[0], { id: newest, email: '\u00a0\tÉCOLE@Example.test\ufeff'.trim().toLowerCase(), name: 'Ana  Silva' });
    assert.ok(all.sample.some(row => row.email === 'ΣΟΦΟΣ@example.test'.toLowerCase() && row.name === ''));
    assert.deepEqual(await preview(window, 1), { count: 3, sample: all.sample.slice(0, 1) });
    assert.deepEqual(await preview({ createdAfter: '2090-01-01' }), { count: 0, sample: [] });
  });
  await check('segment preview combines every rule and excludes suppressed people by default', async () => {
    const range = { createdAfter: '2031-01-01T00:00:00Z', createdBefore: '2031-01-02T00:00:00Z' };
    const createdAt = '2031-01-01T12:00:00Z';
    const full = await contact('full@example.test', { createdAt, topics: [topic], language: 'pt-PT', event: ['clicked', '6 days 23 hours'] });
    const blocked = await contact(' Blocked@Example.test', { createdAt, topics: [otherTopic], language: 'pt-PT', event: ['clicked', '1 hour'] });
    const late = await contact('late@example.test', { createdAt, topics: [topic, otherTopic], language: 'en', event: ['opened', '7 days 1 hour'] });
    await db.query("INSERT INTO marketing_suppressions(email,reason) VALUES('blocked@example.test','bounced')");
    const ids = async rule => (await preview({ ...range, ...rule })).sample.map(row => row.id).sort();
    assert.deepEqual(await ids({}), [full, late].sort());
    assert.deepEqual(await ids({ excludeSuppressed: null, topicIds: [] }), [full, late].sort());
    assert.deepEqual(await ids({ excludeSuppressed: false }), [full, blocked, late].sort());
    assert.deepEqual(await ids({ topicIds: [topic] }), [full, late].sort());
    assert.deepEqual(await ids({ topicIds: [topic, otherTopic], excludeSuppressed: false }), [full, blocked, late].sort());
    assert.deepEqual(await ids({ preferredLanguage: 'pt-PT' }), [full]);
    assert.deepEqual(await ids({ engagedWithinDays: 7 }), [full]);
    assert.deepEqual(await ids({ engagedWithinDays: 8, engagementType: 'opened' }), [late]);
    assert.deepEqual(await ids({ engagementType: 'opened' }), [full, late].sort());
    assert.deepEqual(await ids({ topicIds: [topic], preferredLanguage: 'en', engagedWithinDays: 7 }), []);
  });
  await check('segment functions are reachable only by the service role', async () => {
    for (const role of ['anon', 'authenticated']) {
      const client = await connect(role);
      await assert.rejects(preview({}, 1, client), { code: '42501' });
      await assert.rejects(client.query("SELECT * FROM public.marketing_segment_matches('{}')"), { code: '42501' });
    }
  });

  const members = [];
  for (const [email, topics] of [['a1@example.test', [topic]], [' A2@example.test', [topic]], ['blocked@example.test ', [topic]], ['b1@example.test', [otherTopic]]]) {
    members.push(await contact(email, { topics, createdAt: '2032-01-01T00:00:00Z' }));
  }
  const sendTopic = randomUUID();
  await db.query("INSERT INTO marketing_topics(id,slug,label) VALUES($1,'audience-send','Send')", [sendTopic]);
  await db.query("INSERT INTO marketing_subscriptions(contact_id,topic_id,status,consent_at) SELECT unnest($1::uuid[]),$2,'subscribed',now()", [members.slice(0, 3), sendTopic]);
  async function campaign({ status = 'draft', scheduledAt = null, segment = null, topicId = sendTopic } = {}) {
    const id = randomUUID();
    await db.query("INSERT INTO marketing_campaigns(id,name,subject,topic_id,segment_id,body_html,status,scheduled_at) VALUES($1,'Synthetic','S',$2,$3,'x',$4,$5)", [id, topicId, segment, status, scheduledAt]);
    return id;
  }
  const segment = async rule => (await db.query("INSERT INTO marketing_segments(name,rule_json) VALUES('Synthetic',$1) RETURNING id", [JSON.stringify(rule)])).rows[0].id;
  const send = (client, id, dueAt = null) => client.query('SELECT * FROM public.send_marketing_campaign($1,$2)', [id, dueAt]);
  const state = async id => (await db.query("SELECT status, total_recipients AS total, (SELECT count(*)::int FROM marketing_campaign_recipients r WHERE r.campaign_id=c.id) AS rows FROM marketing_campaigns c WHERE id=$1", [id])).rows[0];
  const recipients = async id => Object.fromEntries((await db.query('SELECT email,status FROM marketing_campaign_recipients WHERE campaign_id=$1', [id])).rows.map(row => [row.email, row.status]));

  await check('campaign recipient totals equal a recount after every kind of write', async () => {
    const [a, b] = [await campaign(), await campaign()];
    const exact = async (...totals) => {
      for (const [index, id] of [a, b].entries()) {
        const current = await state(id);
        assert.equal(current.total, current.rows);
        assert.equal(current.total, totals[index]);
      }
    };
    const insert = 'INSERT INTO marketing_campaign_recipients(campaign_id,contact_id,email) SELECT c,k,k::text FROM unnest($1::uuid[]) c, unnest($2::uuid[]) k ON CONFLICT (campaign_id,contact_id)';
    await service.query(`${insert} DO NOTHING`, [[a, b], members]);
    await exact(4, 4);
    await service.query(`${insert} DO NOTHING`, [[a, b], members]);
    await service.query(`${insert} DO UPDATE SET email=EXCLUDED.email`, [[a], members]);
    await service.query("UPDATE marketing_campaign_recipients SET status='sent' WHERE campaign_id=$1", [a]);
    await exact(4, 4);
    await service.query("INSERT INTO marketing_campaign_recipients(campaign_id,email) VALUES($1,'one@example.test')", [a]);
    await exact(5, 4);
    await service.query('DELETE FROM marketing_campaign_recipients WHERE campaign_id=ANY($1) AND contact_id=ANY($2)', [[a, b], members.slice(0, 2)]);
    await exact(3, 2);
    await service.query('DELETE FROM marketing_campaigns WHERE id=$1', [a]);
    assert.equal((await db.query('SELECT 1 FROM marketing_campaign_recipients WHERE campaign_id=$1', [a])).rowCount, 0);
    assert.deepEqual(await state(b), { status: 'draft', total: 2, rows: 2 });
  });
  await check('sending queues topic opt-ins, records suppressions and starts delivery together', async () => {
    const id = await campaign();
    await db.query("INSERT INTO marketing_campaign_recipients(campaign_id,contact_id,email,status) VALUES($1,$2,'a1@example.test','sent')", [id, members[0]]);
    const expanded = (await service.query('SELECT total::int,queued::int,suppressed::int FROM public.expand_marketing_campaign_recipients($1)', [id])).rows[0];
    assert.deepEqual(expanded, { total: 3, queued: 2, suppressed: 1 });
    const [row] = (await send(service, id)).rows;
    assert.deepEqual([row.id, row.status, row.scheduled_at, row.total_recipients], [id, 'sending', null, 3]);
    assert.deepEqual(await recipients(id), { 'a1@example.test': 'sent', 'a2@example.test': 'queued', 'blocked@example.test': 'suppressed' });
    await assert.rejects(send(service, id), /Only draft or scheduled campaigns can be sent\./);
    await assert.rejects(send(service, randomUUID()), /Campaign not found\./);
  });
  await check('a segment only narrows the topic and an empty audience still starts', async () => {
    const narrowed = await campaign({ segment: await segment({ topicIds: [topic, otherTopic] }) });
    await send(service, narrowed);
    assert.deepEqual(await recipients(narrowed), { 'a1@example.test': 'queued', 'a2@example.test': 'queued' });
    const empty = await campaign({ segment: await segment({ createdAfter: '2090-01-01' }) });
    await send(service, empty);
    assert.deepEqual(await state(empty), { status: 'sending', total: 0, rows: 0 });
  });
  await check('a failed send leaves nothing behind and can be retried', async () => {
    const id = await campaign();
    await db.query(`CREATE FUNCTION public.reject_campaign_start() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.status='sending' THEN RAISE EXCEPTION 'synthetic failure'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER reject_campaign_start BEFORE UPDATE ON public.marketing_campaigns FOR EACH ROW EXECUTE FUNCTION public.reject_campaign_start();`);
    try {
      await assert.rejects(send(service, id), /synthetic failure/);
      assert.deepEqual(await state(id), { status: 'draft', total: 0, rows: 0 });
    } finally {
      await db.query('DROP TRIGGER reject_campaign_start ON public.marketing_campaigns; DROP FUNCTION public.reject_campaign_start();');
    }
    await send(service, id);
    assert.deepEqual(await state(id), { status: 'sending', total: 3, rows: 3 });
  });
  await check('rows queued by an earlier interrupted send outside the audience are kept but not mailed', async () => {
    const id = await campaign();
    await db.query("INSERT INTO marketing_campaign_recipients(campaign_id,contact_id,email,status) VALUES($1,$2,'a1@example.test','queued'),($1,$3,'b1@example.test','queued'),($1,NULL,'gone@example.test','queued')", [id, members[0], members[3]]);
    await send(service, id);
    assert.deepEqual(await recipients(id), {
      'a1@example.test': 'queued', 'a2@example.test': 'queued', 'blocked@example.test': 'suppressed',
      'b1@example.test': 'skipped', 'gone@example.test': 'skipped',
    });
    assert.deepEqual(await state(id), { status: 'sending', total: 5, rows: 5 });
  });
  await check('simultaneous sends start a campaign once', async () => {
    const id = await campaign(), first = await connect('service_role'), second = await connect('service_role');
    await first.query('BEGIN');
    await send(first, id);
    const pending = send(second, id).then(() => null, error => error);
    await first.query('COMMIT');
    assert.match((await pending).message, /Only draft or scheduled/);
    assert.deepEqual(await state(id), { status: 'sending', total: 3, rows: 3 });
  });
  await check('scheduled promotion starts only campaigns that are still due', async () => {
    const now = '2026-06-01T12:00:00Z';
    const due = await campaign({ status: 'scheduled', scheduledAt: '2026-06-01T11:00:00Z' });
    assert.equal((await send(service, due, now)).rowCount, 1);
    assert.equal((await send(service, due, now)).rowCount, 0);
    for (const options of [{ status: 'scheduled', scheduledAt: '2026-06-01T13:00:00Z' }, { status: 'canceled' }, {}]) {
      const id = await campaign(options), before = await state(id);
      assert.equal((await send(service, id, now)).rowCount, 0);
      assert.deepEqual(await state(id), before);
    }
    assert.equal((await send(service, randomUUID(), now)).rowCount, 0);
  });
  await check('sending and scheduled promotion refuse an invalid saved rule and change nothing', async () => {
    const days = /Segment engagement window must be between 1 and 3650 days\./, date = /Segment contact date must be valid\./;
    const order = /Segment created-after date must precede created-before date\./, type = /Segment engagement type must be opened or clicked\./;
    const now = '2026-06-01T12:00:00Z', scheduledAt = '2026-06-01T11:00:00Z';
    const refused = [
      ...[null, '30', '', 0, -1, 1.5, 3651, true, [], {}].map(value => [{ engagedWithinDays: value }, days]),
      ...['', 'nope', 'now', 'infinity', '2026-13-01', 5, true, {}].flatMap(value => [[{ createdAfter: value }, date], [{ createdBefore: value }, date]]),
      [{ createdAfter: '2026-01-02', createdBefore: '2026-01-01' }, order],
      ...[null, '', 'delivered', 1].map(value => [{ engagementType: value }, type]),
      [{ topicIds: [topic, null] }, /uuid/],
    ];
    const snapshot = async id => (await db.query('SELECT to_jsonb(c) AS campaign, (SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) FROM marketing_campaign_recipients r WHERE r.campaign_id=c.id) AS recipients FROM marketing_campaigns c WHERE c.id=$1', [id])).rows[0];
    for (const [rule, message] of refused) {
      const segmentId = await segment(rule);
      const draft = await campaign({ segment: segmentId }), due = await campaign({ segment: segmentId, status: 'scheduled', scheduledAt });
      await db.query("INSERT INTO marketing_campaign_recipients(campaign_id,contact_id,email,status) SELECT unnest($1::uuid[]),$2,'b1@example.test','queued'", [[draft, due], members[3]]);
      const before = [await snapshot(draft), await snapshot(due)];
      await assert.rejects(send(service, draft), message, JSON.stringify(rule));
      await assert.rejects(send(service, due, now), message, JSON.stringify(rule));
      await assert.rejects(service.query('SELECT * FROM public.expand_marketing_campaign_recipients($1)', [draft]), message);
      assert.deepEqual([await snapshot(draft), await snapshot(due)], before);
    }
    const valid = await segment({ createdAfter: null, createdBefore: '2090-01-01T00:00:00.000Z', engagementType: 'opened' });
    const due = await campaign({ segment: valid, status: 'scheduled', scheduledAt });
    assert.equal((await send(service, due, now)).rowCount, 1);
    assert.deepEqual(await state(due), { status: 'sending', total: 2, rows: 2 });
  });
  await check('campaign send functions are reachable only by the service role', async () => {
    const id = await campaign();
    for (const role of ['anon', 'authenticated']) {
      const client = await connect(role);
      for (const call of ['send_marketing_campaign', 'expand_marketing_campaign_recipients', 'marketing_campaign_audience']) {
        await assert.rejects(client.query(`SELECT * FROM public.${call}($1)`, [id]), { code: '42501' });
      }
      await assert.rejects(client.query("SELECT public.validate_marketing_segment_rule('{}')"), { code: '42501' });
    }
    assert.deepEqual(await state(id), { status: 'draft', total: 0, rows: 0 });
  });
}
