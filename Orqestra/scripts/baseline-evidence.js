const projections = {
  users: 'id,email,password_hash,created_at',
  workflows: 'id,user_id,name,trigger_type,config,created_at,cron_expression,next_run_at,last_run_at',
  executions: 'id,workflow_id,user_id,status,started_at,finished_at,duration_ms,moved_to_dlq,final_failure_reason',
  execution_steps: 'id,execution_id,step_id,step_type,status,output,created_at,started_at,finished_at,error_message,retry_count'
};

async function baselineEvidence(db) {
  const evidence = {};
  for (const [table, columns] of Object.entries(projections)) {
    const { rows: [row] } = await db.query(`
      SELECT count(*)::integer AS count,
             encode(sha256(convert_to(COALESCE(string_agg(row_to_json(r)::text, E'\n' ORDER BY id), ''), 'UTF8')), 'hex') AS digest
      FROM (SELECT ${columns} FROM public.${table}) r
    `);
    evidence[table] = row;
  }
  evidence.historicalQueued = (await db.query(
    "SELECT count(*)::integer AS count FROM public.executions WHERE id <= 3541 AND status='queued'"
  )).rows[0].count;
  return evidence;
}

module.exports = { baselineEvidence };
