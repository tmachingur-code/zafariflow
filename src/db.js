const Database = require("better-sqlite3");
const fs = require("fs");
const path = require("path");

const dbFile = path.resolve(process.env.DB_FILE || "./data/zafariflow.sqlite");
fs.mkdirSync(path.dirname(dbFile), { recursive: true });
const db = new Database(dbFile);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");
db.pragma("busy_timeout = 5000");

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('admin','developer','agent')),
  active INTEGER NOT NULL DEFAULT 1,
  bio TEXT NOT NULL DEFAULT '',
  profile_image TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_code TEXT NOT NULL UNIQUE,
  customer_name TEXT NOT NULL,
  customer_email TEXT,
  customer_phone TEXT,
  project_title TEXT NOT NULL,
  description TEXT NOT NULL,
  package_name TEXT,
  amount REAL,
  currency TEXT NOT NULL DEFAULT 'USD',
  priority TEXT NOT NULL DEFAULT 'normal' CHECK(priority IN ('low','normal','high','urgent')),
  status TEXT NOT NULL DEFAULT 'new' CHECK(status IN ('new','assigned','in_progress','review','changes_requested','completed','cancelled')),
  deadline TEXT,
  assigned_to INTEGER REFERENCES users(id),
  created_by INTEGER NOT NULL REFERENCES users(id),
  customer_accepted INTEGER NOT NULL DEFAULT 0,
  payment_status TEXT NOT NULL DEFAULT 'pending' CHECK(payment_status IN ('pending','deposit_paid','paid','refunded')),
  archived_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS agent_profiles (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  referral_code TEXT NOT NULL UNIQUE,
  commission_rate REAL NOT NULL CHECK(commission_rate >= 0 AND commission_rate <= 100),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS referrals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  agent_id INTEGER NOT NULL REFERENCES users(id),
  customer_name TEXT NOT NULL,
  customer_email TEXT,
  customer_phone TEXT,
  business_need TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'submitted' CHECK(status IN ('submitted','qualified','converted','rejected')),
  order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,
  commission_rate REAL NOT NULL CHECK(commission_rate >= 0 AND commission_rate <= 100),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS commissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  referral_id INTEGER NOT NULL UNIQUE REFERENCES referrals(id),
  order_id INTEGER NOT NULL UNIQUE REFERENCES orders(id),
  agent_id INTEGER NOT NULL REFERENCES users(id),
  amount REAL NOT NULL CHECK(amount >= 0),
  currency TEXT NOT NULL DEFAULT 'USD',
  status TEXT NOT NULL DEFAULT 'earned' CHECK(status IN ('earned','paid','reversed')),
  earned_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  paid_at TEXT,
  paid_by INTEGER REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS referral_timeline (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  referral_id INTEGER NOT NULL REFERENCES referrals(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  description TEXT NOT NULL,
  actor_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_referral_timeline
ON referral_timeline(referral_id, created_at);

CREATE INDEX IF NOT EXISTS idx_referrals_agent ON referrals(agent_id, created_at);
CREATE INDEX IF NOT EXISTS idx_referrals_status ON referrals(status);
CREATE INDEX IF NOT EXISTS idx_commissions_agent ON commissions(agent_id, status, earned_at);
CREATE TABLE IF NOT EXISTS updates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  message TEXT NOT NULL,
  progress INTEGER NOT NULL DEFAULT 0 CHECK(progress BETWEEN 0 AND 100),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS activity_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,
  actor_id INTEGER REFERENCES users(id),
  action TEXT NOT NULL,
  details TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS sessions (
  sid TEXT PRIMARY KEY,
  sess TEXT NOT NULL,
  expired INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  type TEXT NOT NULL DEFAULT 'general',
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  target_page TEXT,
  target_id INTEGER,
  is_read INTEGER NOT NULL DEFAULT 0 CHECK(is_read IN (0,1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_notifications_user_unread
ON notifications(user_id, is_read, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_assigned ON orders(assigned_to);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_archived ON orders(archived_at);
CREATE INDEX IF NOT EXISTS idx_updates_order ON updates(order_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expired ON sessions(expired);
`);


function migrateAgentRole() {
  const table = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='users'").get();
  if (!table || table.sql.includes("'agent'")) return;

  // Rebuild only the users table so existing IDs and all dependent records remain intact.
  db.pragma("foreign_keys = OFF");
  try {
    db.exec(`
      BEGIN IMMEDIATE;
      CREATE TABLE users_agent_migration (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE COLLATE NOCASE,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('admin','developer','agent')),
        active INTEGER NOT NULL DEFAULT 1,
        bio TEXT NOT NULL DEFAULT '',
        profile_image TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      INSERT INTO users_agent_migration
        (id,name,email,password_hash,role,active,bio,profile_image,created_at)
      SELECT id,name,email,password_hash,role,active,bio,profile_image,created_at FROM users;
      DROP TABLE users;
      ALTER TABLE users_agent_migration RENAME TO users;
      COMMIT;
    `);
  } catch (error) {
    try { db.exec("ROLLBACK"); } catch (_) {}
    throw error;
  } finally {
    db.pragma("foreign_keys = ON");
  }
}
migrateAgentRole();

function ensureColumn(table, column, definition) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!columns.some(item => item.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}
ensureColumn("users", "bio", "TEXT NOT NULL DEFAULT ''");
ensureColumn("users", "profile_image", "TEXT");
ensureColumn("orders", "archived_at", "TEXT");

module.exports = db;

// Remove the legacy table-level UNIQUE constraint from agent_profiles.referral_code.
// The permanent registry now enforces uniqueness for active assignments while allowing
// a retired code with no historical referrals to be reused safely.
const agentProfileSql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='agent_profiles'").get();
if (agentProfileSql && /referral_code\s+TEXT\s+NOT\s+NULL\s+UNIQUE/i.test(agentProfileSql.sql)) {
  db.exec(`BEGIN IMMEDIATE;
    CREATE TABLE agent_profiles_migration (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      referral_code TEXT NOT NULL,
      commission_rate REAL NOT NULL CHECK(commission_rate >= 0 AND commission_rate <= 100),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    INSERT INTO agent_profiles_migration(user_id,referral_code,commission_rate,created_at)
      SELECT user_id,referral_code,commission_rate,created_at FROM agent_profiles;
    DROP TABLE agent_profiles;
    ALTER TABLE agent_profiles_migration RENAME TO agent_profiles;
    COMMIT;`);
}

// Security, referral-code history and notification migrations.
ensureColumn("users", "archived_at", "TEXT");
ensureColumn("users", "archived_by", "INTEGER REFERENCES users(id)");
ensureColumn("users", "totp_secret_encrypted", "TEXT");
ensureColumn("users", "totp_enabled", "INTEGER NOT NULL DEFAULT 0");
ensureColumn("users", "totp_confirmed_at", "TEXT");
ensureColumn("users", "two_factor_required", "INTEGER NOT NULL DEFAULT 0");
ensureColumn("referrals", "referral_code", "TEXT");

db.exec(`
CREATE TABLE IF NOT EXISTS agent_referral_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  agent_id INTEGER NOT NULL REFERENCES users(id),
  referral_code TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('active','retired')),
  assigned_by INTEGER REFERENCES users(id),
  assigned_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  retired_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_one_active_code
ON agent_referral_codes(agent_id) WHERE status='active';
DROP INDEX IF EXISTS idx_agent_code_unique_active;
CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_code_permanent
ON agent_referral_codes(referral_code);
CREATE INDEX IF NOT EXISTS idx_agent_code_owner
ON agent_referral_codes(agent_id, assigned_at);
CREATE TABLE IF NOT EXISTS user_backup_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS email_notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  recipient TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','sent','failed')),
  attempt_count INTEGER NOT NULL DEFAULT 0,
  provider_message_id TEXT,
  error_message TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  sent_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_email_notifications_status ON email_notifications(status, created_at);
CREATE TABLE IF NOT EXISTS security_audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id INTEGER REFERENCES users(id),
  target_user_id INTEGER REFERENCES users(id),
  action TEXT NOT NULL,
  entity_type TEXT,
  entity_id TEXT,
  details_json TEXT,
  ip_address TEXT,
  user_agent TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_security_audit_created ON security_audit_logs(created_at DESC);
`);

// Backfill existing agent codes once. Registry entries are never deleted.
db.prepare(`
  INSERT OR IGNORE INTO agent_referral_codes(agent_id, referral_code, status, assigned_at)
  SELECT p.user_id, p.referral_code, 'active', p.created_at
  FROM agent_profiles p JOIN users u ON u.id=p.user_id
  WHERE u.role='agent'
`).run();

db.prepare("UPDATE referrals SET referral_code=(SELECT referral_code FROM agent_profiles WHERE user_id=referrals.agent_id) WHERE referral_code IS NULL").run();
