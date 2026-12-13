import { neon } from "@neondatabase/serverless";

export type ApiVideoJob = {
  id: string;
  providerRequestId: string;
  model: string;
  status: string;
  prompt: string;
  input: Record<string, unknown>;
  output: Record<string, unknown> | null;
  error: unknown;
  createdAt: string;
  updatedAt: string;
};

function database() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not configured.");
  return neon(url);
}

export async function ensureApiJobsTable() {
  const sql = database();
  await sql`CREATE TABLE IF NOT EXISTS personal_video_api_jobs (
    id TEXT PRIMARY KEY,
    provider_request_id TEXT NOT NULL UNIQUE,
    model TEXT NOT NULL,
    status TEXT NOT NULL,
    prompt TEXT NOT NULL,
    input JSONB NOT NULL,
    output JSONB,
    error JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`;
}

function mapRow(row: Record<string, unknown>): ApiVideoJob {
  return {
    id: String(row.id),
    providerRequestId: String(row.provider_request_id),
    model: String(row.model),
    status: String(row.status),
    prompt: String(row.prompt),
    input: (row.input ?? {}) as Record<string, unknown>,
    output: (row.output ?? null) as Record<string, unknown> | null,
    error: row.error ?? null,
    createdAt: new Date(String(row.created_at)).toISOString(),
    updatedAt: new Date(String(row.updated_at)).toISOString(),
  };
}

export async function insertApiJob(job: {
  id: string; providerRequestId: string; model: string; status: string;
  prompt: string; input: Record<string, unknown>;
}) {
  const sql = database();
  await sql`INSERT INTO personal_video_api_jobs
    (id, provider_request_id, model, status, prompt, input)
    VALUES (${job.id}, ${job.providerRequestId}, ${job.model}, ${job.status},
    ${job.prompt}, ${JSON.stringify(job.input)}::jsonb)`;
}

export async function getApiJob(id: string): Promise<ApiVideoJob | null> {
  const sql = database();
  const rows = await sql`SELECT * FROM personal_video_api_jobs WHERE id = ${id} LIMIT 1`;
  return rows[0] ? mapRow(rows[0] as Record<string, unknown>) : null;
}

export async function listApiJobs(limit: number): Promise<ApiVideoJob[]> {
  const sql = database();
  const rows = await sql`SELECT * FROM personal_video_api_jobs
    ORDER BY created_at DESC LIMIT ${limit}`;
  return rows.map((row) => mapRow(row as Record<string, unknown>));
}

export async function updateApiJob(
  id: string,
  update: { status: string; output?: Record<string, unknown> | null; error?: unknown },
) {
  const sql = database();
  await sql`UPDATE personal_video_api_jobs SET
    status = ${update.status},
    output = ${update.output === undefined ? null : JSON.stringify(update.output)}::jsonb,
    error = ${update.error === undefined ? null : JSON.stringify(update.error)}::jsonb,
    updated_at = NOW()
    WHERE id = ${id}`;
}
