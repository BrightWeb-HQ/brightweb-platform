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
}
