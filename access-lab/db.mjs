import { PGlite } from '@electric-sql/pglite';

// Only synthetic fixtures. Each order represents a single subscription period.
export async function createStore() {
  const db = new PGlite();
  await db.exec(`
    CREATE TABLE orders (
      id text PRIMARY KEY,
      plan text NOT NULL
    );
    CREATE TABLE jobs (
      id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      order_id text UNIQUE REFERENCES orders NOT NULL,
      state text NOT NULL CHECK (state IN ('queued', 'done', 'cancelled'))
    );
    CREATE TABLE access_log (
      order_id text PRIMARY KEY REFERENCES orders,
      active boolean NOT NULL
    );
    CREATE TABLE events (
      id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      order_id text REFERENCES orders NOT NULL,
      kind text NOT NULL CHECK
        (kind IN ('paid','repeat','grant','refund','stale','refund-repeat'))
    );
  `);

  async function log(tx, id, kind) {
    await tx.query('INSERT INTO events(order_id,kind) VALUES ($1,$2)', [id,kind]);
    return {order:id, kind};
  }

  // Keep creation of the job and its audit trail atomic. A cancelled job is
  // retained so a delayed notification cannot re-create the original order.
  async function notify(tx,id) {
    const inserted = await tx.query(`INSERT INTO jobs(order_id,state) VALUES ($1,'queued')
      ON CONFLICT (order_id) DO NOTHING RETURNING id`,[id]);
    if (inserted.rows.length) return log(tx,id,'paid');
    const {rows:[job]} = await tx.query('SELECT state FROM jobs WHERE order_id=$1',[id]);
    return log(tx,id,job.state==='cancelled' ? 'stale' : 'repeat');
  }

  async function refund(tx,id) {
    const {rows:[job]} = await tx.query('SELECT state FROM jobs WHERE order_id=$1 FOR UPDATE',[id]);
    if (!job) return {error:'no_payment'};
    if (job.state==='cancelled') return log(tx,id,'refund-repeat');
    await tx.query("UPDATE jobs SET state='cancelled' WHERE order_id=$1",[id]);
    await tx.query('UPDATE access_log SET active=false WHERE order_id=$1',[id]);
    return log(tx,id,'refund');
  }

  // Run precisely one worker step. The manual clock makes the race between a
  // refund and a grant reproducible without sleeping or starting a background job.
  async function runNext(tx) {
    const {rows:[job]} = await tx.query(`SELECT order_id FROM jobs
       WHERE state='queued' ORDER BY id LIMIT 1 FOR UPDATE`);
    if (!job) return {error:'empty_queue'};
    const id = job.order_id;
    await tx.query('INSERT INTO access_log(order_id,active) VALUES ($1,true)',[id]);
    await tx.query("UPDATE jobs SET state='done' WHERE order_id=$1",[id]);
    return log(tx,id,'grant');
  }

  async function seed(tx) {
    await tx.exec(`
      TRUNCATE events, access_log, jobs, orders RESTART IDENTITY;
      INSERT INTO orders(id,plan) VALUES
        ('A108','Месяц'), ('A110','Год'), ('A104','Месяц'), ('A102','Год');
    `);
    await notify(tx,'A102');
    await runNext(tx);
    await notify(tx,'A104');
    await runNext(tx);
    await refund(tx,'A104');
    await notify(tx,'A108');
    await notify(tx,'A108');
    return {kind:'reset'};
  }

  async function inspect(tx) {
    const {rows:orders} = await tx.query(`
      WITH totals AS (
        SELECT order_id, count(*) FILTER (WHERE kind IN ('paid','repeat','stale'))::int AS notices,
               count(*) FILTER (WHERE kind='grant')::int AS grants
        FROM events GROUP BY order_id
      )
      SELECT o.id, o.plan, coalesce(j.state,'unpaid') AS state,
             coalesce(a.active,false) AS active,
             coalesce(t.notices,0) AS notices, coalesce(t.grants,0) AS grants,
             CASE WHEN j.state='queued' THEN j.id END AS ticket
        FROM orders o
        LEFT JOIN jobs j ON j.order_id=o.id
        LEFT JOIN access_log a ON a.order_id=o.id
        LEFT JOIN totals t ON t.order_id=o.id
       ORDER BY CASE o.id WHEN 'A108' THEN 0 ELSE 1 END, o.id DESC
    `);
    const {rows:events} = await tx.query('SELECT id, order_id AS "order", kind FROM events ORDER BY id');
    const queue = orders.filter(o => o.ticket !== null)
      .sort((a,b) => a.ticket-b.ticket).map(o=>o.id);
    return {orders,events,queue};
  }

  async function perform(action='read',id) {
    return db.transaction(async tx => {
      let result;
      if (action==='reset') result = await seed(tx);
      else if (action==='next') result = await runNext(tx);
      else if (action==='pay' || action==='refund') {
        const {rows} = await tx.query('SELECT id FROM orders WHERE id=$1',[id]);
        if (!rows.length) return {error:'unknown_order'};
        result = await (action==='pay' ? notify(tx,id) : refund(tx,id));
      } else if (action!=='read') return {error:'unknown_action'};
      if (result?.error) return result;
      return {...await inspect(tx),result};
    });
  }
  await perform('reset');
  return {perform,close:()=>db.close()};
}
