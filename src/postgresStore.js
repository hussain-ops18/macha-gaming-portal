const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Pool } = require('pg');
const session = require('express-session');

const MIGRATION_PATH = path.join(__dirname, '..', 'migrations', '001_platform.sql');

function sha256(value) {
    return crypto.createHash('sha256').update(value).digest('hex');
}

function normalizeUsername(username) {
    return String(username || '').trim().toLowerCase();
}

function createPool() {
    if (!process.env.DATABASE_URL) return null;
    return new Pool({
        connectionString: process.env.DATABASE_URL,
        ssl: process.env.DATABASE_SSL === 'disable' ? false : { rejectUnauthorized: false }
    });
}

async function ensureSchema(pool) {
    if (!pool) return;
    const sql = fs.readFileSync(MIGRATION_PATH, 'utf8');
    await pool.query(sql);
}

class PostgresSessionStore extends session.Store {
    constructor(pool) {
        super();
        this.pool = pool;
    }

    get(sid, callback) {
        this.pool.query(
            'SELECT sess FROM auth_sessions WHERE sid = $1 AND expire > NOW()',
            [sid]
        ).then(result => callback(null, result.rows[0]?.sess || null)).catch(callback);
    }

    set(sid, sess, callback) {
        const expire = sess.cookie?.expires ? new Date(sess.cookie.expires) : new Date(Date.now() + 86400000);
        this.pool.query(
            `INSERT INTO auth_sessions (sid, sess, expire)
             VALUES ($1, $2::jsonb, $3)
             ON CONFLICT (sid) DO UPDATE SET sess = EXCLUDED.sess, expire = EXCLUDED.expire`,
            [sid, JSON.stringify(sess), expire]
        ).then(() => callback(null)).catch(callback);
    }

    destroy(sid, callback) {
        this.pool.query('DELETE FROM auth_sessions WHERE sid = $1', [sid])
            .then(() => callback(null)).catch(callback);
    }

    touch(sid, sess, callback) {
        const expire = sess.cookie?.expires ? new Date(sess.cookie.expires) : new Date(Date.now() + 86400000);
        this.pool.query(
            'UPDATE auth_sessions SET expire = $2, sess = $3::jsonb WHERE sid = $1',
            [sid, expire, JSON.stringify(sess)]
        ).then(() => callback(null)).catch(callback);
    }
}

async function findUserByUsername(pool, username) {
    if (!pool) return null;
    const result = await pool.query(
        'SELECT * FROM users WHERE username_normalized = $1',
        [normalizeUsername(username)]
    );
    return result.rows[0] || null;
}

async function findUserByEmail(pool, email) {
    if (!pool) return null;
    const result = await pool.query(
        'SELECT * FROM users WHERE lower(email) = lower($1)',
        [String(email).trim()]
    );
    return result.rows[0] || null;
}

async function createUser(pool, { username, email, passwordHash }) {
    const normalized = normalizeUsername(username);
    const uid = `UID-${crypto.randomInt(1000, 10000)}`;
    const result = await pool.query(
        `INSERT INTO users (username, username_normalized, email, password_hash, uid)
         VALUES ($1, $2, lower($3), $4, $5)
         RETURNING *`,
        [String(username).trim(), normalized, String(email).trim(), passwordHash, uid]
    );
    return result.rows[0];
}

async function incrementMatchWins(pool, username) {
    if (!pool) return;
    await pool.query(
        'UPDATE users SET match_wins = match_wins + 1, updated_at = NOW() WHERE username_normalized = $1',
        [normalizeUsername(username)]
    );
}

async function createAuthToken(pool, table, userId, ttlMinutes) {
    const rawToken = crypto.randomBytes(32).toString('hex');
    await pool.query(
        `INSERT INTO ${table} (user_id, token_hash, expires_at)
         VALUES ($1, $2, NOW() + ($3 * interval '1 minute'))`,
        [userId, sha256(rawToken), ttlMinutes]
    );
    return rawToken;
}

async function consumeAuthToken(pool, table, rawToken) {
    const tokenHash = sha256(rawToken);
    const result = await pool.query(
        `UPDATE ${table}
         SET used_at = NOW()
         WHERE token_hash = $1 AND used_at IS NULL AND expires_at > NOW()
         RETURNING user_id`,
        [tokenHash]
    );
    return result.rows[0]?.user_id || null;
}

module.exports = {
    createPool,
    ensureSchema,
    PostgresSessionStore,
    findUserByUsername,
    findUserByEmail,
    createUser,
    incrementMatchWins,
    createAuthToken,
    consumeAuthToken,
    normalizeUsername
};
