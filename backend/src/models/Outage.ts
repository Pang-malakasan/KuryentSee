import { query, withTransaction } from '../db.js';

export type OutageType =
  | "RED_ALERT"
  | "YELLOW_ALERT"
  | "MANUAL_LOAD_DROPPING"
  | "SCHEDULED_INTERRUPTION"
  | "EMERGENCY_INTERRUPTION"
  | "POWER_RESUMED"
  | "GRID_STATUS";

export type OutageStatus = "UPCOMING" | "ON_GOING" | "COMPLETED";

export interface OutageArea {
  cityOrMunicipality: string;
  barangays?: string[];
}

export interface IOutage {
  _id: string;
  sourcePostId: string;
  type: OutageType;
  status: OutageStatus;
  affectedAreas: OutageArea[];
  timeWindow: string;
  datePosted: Date;
  dateEffective: Date;
  reason: string;
  rawText: string;
  createdAt: Date;
  updatedAt: Date;
}

export type NewOutage = Omit<IOutage, "_id" | "createdAt" | "updatedAt">;

const COLUMNS = `id, source_post_id, type, status, affected_areas, time_window,
  date_posted, date_effective, reason, raw_text, created_at, updated_at`;

const SORT = `ORDER BY date_effective DESC, date_posted DESC`;

function mapRow(row: any): IOutage {
  return {
    _id: String(row.id),
    sourcePostId: row.source_post_id,
    type: row.type,
    status: row.status,
    affectedAreas: Array.isArray(row.affected_areas) ? row.affected_areas : [],
    timeWindow: row.time_window,
    datePosted: new Date(row.date_posted),
    dateEffective: new Date(row.date_effective),
    reason: row.reason || '',
    rawText: row.raw_text,
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
  };
}

// List all advisories, newest first.
export async function getAllOutages(): Promise<IOutage[]> {
  const result = await query(`SELECT ${COLUMNS} FROM outages ${SORT}`);
  return result.rows.map(mapRow);
}

// List advisories with the given statuses, newest first.
export async function getOutagesByStatuses(
  statuses: OutageStatus[]
): Promise<IOutage[]> {
  const result = await query(
    `SELECT ${COLUMNS} FROM outages WHERE status = ANY($1) ${SORT}`,
    [statuses]
  );
  return result.rows.map(mapRow);
}

// List active RED_ALERT and YELLOW_ALERT advisories.
export async function getActiveGridAlerts(): Promise<IOutage[]> {
  const result = await query(
    `SELECT ${COLUMNS} FROM outages WHERE type = ANY($1) AND status = ANY($2) ${SORT}`,
    [
      ["RED_ALERT", "YELLOW_ALERT"],
      ["UPCOMING", "ON_GOING"],
    ]
  );
  return result.rows.map(mapRow);
}

// List advisories for one city or municipality (case-insensitive).
export async function getOutagesByCity(city: string): Promise<IOutage[]> {
  const result = await query(
    `SELECT ${COLUMNS} FROM outages
     WHERE EXISTS (
       SELECT 1 FROM jsonb_array_elements(affected_areas) AS area
       WHERE lower(area->>'cityOrMunicipality') = lower($1)
     ) ${SORT}`,
    [city]
  );
  return result.rows.map(mapRow);
}

// Advisories used by the live outage map.
export async function getOutagesForMap(): Promise<IOutage[]> {
  const result = await query(
    `SELECT ${COLUMNS} FROM outages WHERE status = ANY($1) AND type = ANY($2) ${SORT}`,
    [
      ["ON_GOING", "UPCOMING", "COMPLETED"],
      [
        "EMERGENCY_INTERRUPTION",
        "MANUAL_LOAD_DROPPING",
        "SCHEDULED_INTERRUPTION",
      ],
    ]
  );
  return result.rows.map(mapRow);
}

// Find one advisory by the start of its sourcePostId (a post can have several rows).
export async function findOutageBySourcePostIdPrefix(
  prefix: string
): Promise<IOutage | null> {
  const result = await query(
    `SELECT ${COLUMNS} FROM outages
     WHERE left(source_post_id, length($1)) = $1
     LIMIT 1`,
    [prefix]
  );
  return result.rows[0] ? mapRow(result.rows[0]) : null;
}

// Replace all advisories of one post with new rows.
export async function replaceOutagesForPost(
  prefix: string,
  outages: NewOutage[]
): Promise<void> {
  await withTransaction(async (client) => {
    await client.query(
      `DELETE FROM outages WHERE left(source_post_id, length($1)) = $1`,
      [prefix]
    );

    for (const outage of outages) {
      await client.query(
        `INSERT INTO outages
           (source_post_id, type, status, affected_areas, time_window,
            date_posted, date_effective, reason, raw_text)
         VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, $9)`,
        [
          outage.sourcePostId,
          outage.type,
          outage.status,
          JSON.stringify(outage.affectedAreas || []),
          outage.timeWindow,
          outage.datePosted,
          outage.dateEffective,
          outage.reason || '',
          outage.rawText,
        ]
      );
    }
  });
}

export async function getOutagesWithoutReason(): Promise<IOutage[]> {
  const result = await query(
    `SELECT ${COLUMNS} FROM outages WHERE reason IS NULL OR reason = ''`
  );
  return result.rows.map(mapRow);
}

export async function updateOutageReason(
  id: string,
  reason: string
): Promise<void> {
  await query(
    `UPDATE outages SET reason = $2, updated_at = now() WHERE id = $1`,
    [id, reason]
  );
}

export async function getIncompleteOutages(): Promise<IOutage[]> {
  const result = await query(
    `SELECT ${COLUMNS} FROM outages WHERE status <> 'COMPLETED'`
  );
  return result.rows.map(mapRow);
}

export async function updateOutageStatus(
  id: string,
  status: OutageStatus
): Promise<void> {
  await query(
    `UPDATE outages SET status = $2, updated_at = now() WHERE id = $1`,
    [id, status]
  );
}
