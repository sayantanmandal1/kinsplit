import type { Database } from "./db.js";
import { transaction } from "./db.js";
export async function maintain(db: Database) {
  await transaction(db, async client => {
    await client.query("DELETE FROM rate_limits WHERE expires_at<now()");
    await client.query("DELETE FROM sessions WHERE expires_at<now()");
    await client.query("DELETE FROM challenges WHERE expires_at<now()");
    await client.query("DELETE FROM invites WHERE expires_at<now() OR revoked=true");
    await client.query(`DELETE FROM users u WHERE NOT verified AND deleted_at IS NULL AND created_at<now()-interval '7 days'
      AND NOT EXISTS(SELECT 1 FROM members m WHERE m.user_id=u.id)
      AND NOT EXISTS(SELECT 1 FROM groups g WHERE g.owner_id=u.id)
      AND NOT EXISTS(SELECT 1 FROM support_orders s WHERE s.user_id=u.id)`);
  });
}
