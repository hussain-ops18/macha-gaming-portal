function calculateElo(rating, opponentAverage, won, kFactor = 32) {
    const safeRating = Number.isFinite(rating) ? rating : 1000;
    const expected = 1 / (1 + Math.pow(10, (opponentAverage - safeRating) / 400));
    return Math.max(0, Math.round(safeRating + kFactor * ((won ? 1 : 0) - expected)));
}

async function createPublicMatch(pool, { gameKey, roomCode, participants }) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const matchResult = await client.query(
            `INSERT INTO matches (game_key, mode, room_code, status)
             VALUES ($1, 'public', $2, 'active')
             RETURNING id`,
            [gameKey, roomCode]
        );
        const matchId = matchResult.rows[0].id;

        for (const participant of participants) {
            const userResult = await client.query(
                'SELECT coin_balance FROM users WHERE id = $1 FOR UPDATE',
                [participant.userId]
            );
            const balance = userResult.rows[0]?.coin_balance ?? 0;
            if (balance < 10) throw new Error('Insufficient coin balance.');
            const balanceAfter = balance - 10;
            await client.query(
                'UPDATE users SET coin_balance = $1, updated_at = NOW() WHERE id = $2',
                [balanceAfter, participant.userId]
            );
            await client.query(
                `INSERT INTO coin_ledger
                 (user_id, match_id, event_key, amount, balance_after, reason)
                 VALUES ($1, $2, $3, -10, $4, 'public_match_entry')
                 ON CONFLICT (user_id, event_key) DO NOTHING`,
                [participant.userId, matchId, `entry:${matchId}:${participant.userId}`, balanceAfter]
            );
            await client.query(
                `INSERT INTO match_participants (match_id, user_id)
                 VALUES ($1, $2)
                 ON CONFLICT (match_id, user_id) DO NOTHING`,
                [matchId, participant.userId]
            );
        }

        await client.query('COMMIT');
        return matchId;
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally {
        client.release();
    }
}

async function completePublicMatch(pool, { matchId, gameKey, winners, disconnectedUserIds = [] }) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const participants = await client.query(
            `SELECT mp.user_id, mp.rating_before, u.coin_balance
             FROM match_participants mp
             JOIN users u ON u.id = mp.user_id
             WHERE mp.match_id = $1
             FOR UPDATE OF mp, u`,
            [matchId]
        );
        if (!participants.rowCount) throw new Error('Public match has no participants.');

        const winnerSet = new Set(winners);
        for (const participant of participants.rows) {
            const won = winnerSet.has(participant.user_id);
            const disconnected = disconnectedUserIds.includes(participant.user_id);

            await client.query(
                `UPDATE match_participants
                 SET won = $2, disconnected = $3
                 WHERE match_id = $1 AND user_id = $4`,
                [matchId, won, disconnected, participant.user_id]
            );

            if (!disconnected && won) {
                const ledgerKey = `reward:${matchId}:${participant.user_id}`;
                const balanceAfter = participant.coin_balance + 20;
                await client.query(
                    'UPDATE users SET coin_balance = $1, match_wins = match_wins + 1, updated_at = NOW() WHERE id = $2',
                    [balanceAfter, participant.user_id]
                );
                await client.query(
                    `INSERT INTO coin_ledger
                     (user_id, match_id, event_key, amount, balance_after, reason)
                     VALUES ($1, $2, $3, 20, $4, 'public_match_reward')
                     ON CONFLICT (user_id, event_key) DO NOTHING`,
                    [participant.user_id, matchId, ledgerKey, balanceAfter]
                );
            }
        }

        await client.query(
            `UPDATE matches SET status = 'completed', completed_at = NOW()
             WHERE id = $1`,
            [matchId]
        );
        await client.query('COMMIT');
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally {
        client.release();
    }
}

async function updateDailyPlayStreak(pool, userId, playDay) {
    await pool.query(
        `INSERT INTO daily_play_streaks (user_id, current_streak, longest_streak, last_play_day)
         VALUES ($1, 1, 1, $2)
         ON CONFLICT (user_id) DO UPDATE SET
           current_streak = CASE
             WHEN daily_play_streaks.last_play_day = $2 THEN daily_play_streaks.current_streak
             WHEN ($2::date - daily_play_streaks.last_play_day::date) = 1 THEN daily_play_streaks.current_streak + 1
             ELSE 1
           END,
           longest_streak = GREATEST(
             daily_play_streaks.longest_streak,
             CASE
               WHEN daily_play_streaks.last_play_day = $2 THEN daily_play_streaks.current_streak
               WHEN ($2::date - daily_play_streaks.last_play_day::date) = 1 THEN daily_play_streaks.current_streak + 1
               ELSE 1
             END
           ),
           last_play_day = $2,
           updated_at = NOW()`,
        [userId, playDay]
    );
}

async function updateGameProgress(pool, { matchId, gameKey, participants, winners }) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const winnerSet = new Set(winners);
        for (const participant of participants) {
            const statsResult = await client.query(
                `SELECT rating FROM user_game_stats
                 WHERE user_id = $1 AND game_key = $2
                 FOR UPDATE`,
                [participant.userId, gameKey]
            );
            const ratingBefore = statsResult.rows[0]?.rating ?? 1000;
            const opponentRatings = await client.query(
                `SELECT ugs.rating
                 FROM match_participants mp
                 JOIN user_game_stats ugs ON ugs.user_id = mp.user_id AND ugs.game_key = $2
                 WHERE mp.match_id = $1 AND mp.user_id <> $3`,
                [matchId, gameKey, participant.userId]
            );
            const opponentAverage = opponentRatings.rows.length
                ? opponentRatings.rows.reduce((sum, row) => sum + row.rating, 0) / opponentRatings.rows.length
                : ratingBefore;
            const won = winnerSet.has(participant.userId);
            const ratingAfter = calculateElo(ratingBefore, opponentAverage, won, 32);
            await client.query(
                `INSERT INTO user_game_stats
                 (user_id, game_key, rating, wins, consecutive_wins, longest_consecutive_wins)
                 VALUES ($1, $2, $3, $4, $5, $6)
                 ON CONFLICT (user_id, game_key) DO UPDATE SET
                   rating = EXCLUDED.rating,
                   wins = user_game_stats.wins + $7,
                   consecutive_wins = CASE WHEN $8 THEN user_game_stats.consecutive_wins + 1 ELSE 0 END,
                   longest_consecutive_wins = GREATEST(
                     user_game_stats.longest_consecutive_wins,
                     CASE WHEN $8 THEN user_game_stats.consecutive_wins + 1 ELSE 0 END
                   ),
                   updated_at = NOW()`,
                [
                    participant.userId,
                    gameKey,
                    ratingAfter,
                    won ? 1 : 0,
                    won ? 1 : 0,
                    won ? 1 : 0,
                    won ? 1 : 0,
                    won
                ]
            );
            await client.query(
                `INSERT INTO rating_history
                 (user_id, match_id, game_key, rating_before, rating_after)
                 VALUES ($1, $2, $3, $4, $5)`,
                [participant.userId, matchId, gameKey, ratingBefore, ratingAfter]
            );
        }
        await client.query('COMMIT');
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally {
        client.release();
    }
}

module.exports = {
    calculateElo,
    createPublicMatch,
    completePublicMatch,
    updateDailyPlayStreak,
    updateGameProgress
};
