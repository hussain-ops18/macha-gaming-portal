const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const fs = require('fs');
const bcrypt = require('bcryptjs');
const Groq = require('groq-sdk');
const session = require('express-session');
const crypto = require('crypto');
const helmet = require('helmet');
const {
    createPool,
    ensureSchema,
    PostgresSessionStore,
    findUserByUsername,
    findUserByEmail,
    createUser,
    incrementMatchWins,
    createAuthToken,
    consumeAuthToken
} = require('./src/postgresStore');
const { sendResendEmail } = require('./src/email');
const { createPublicMatch, completePublicMatch, updateDailyPlayStreak, updateGameProgress } = require('./src/progression');

const app = express();
const server = http.createServer(app);

app.disable('x-powered-by');
app.use(helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false
}));

const io = new Server(server, {
    pingTimeout: 30000,   
    pingInterval: 10000,  
    cors: { origin: "*" }
});

app.use(express.json({ limit: '64kb' }));
app.use(express.urlencoded({ extended: true, limit: '64kb' }));

const authAttempts = new Map();
function authRateLimit(req, res, next) {
    const key = req.ip || 'unknown';
    const now = Date.now();
    const state = authAttempts.get(key) || { count: 0, resetAt: now + 10 * 60 * 1000 };
    if (now > state.resetAt) {
        state.count = 0;
        state.resetAt = now + 10 * 60 * 1000;
    }
    state.count += 1;
    authAttempts.set(key, state);
    if (state.count > 20) {
        return res.status(429).json({ error: 'Too many authentication attempts. Try again later.' });
    }
    next();
}

const pgPool = createPool();
const sessionStore = pgPool ? new PostgresSessionStore(pgPool) : undefined;
const sessionSecret = process.env.SESSION_SECRET;
if (!sessionSecret && process.env.NODE_ENV === 'production') {
    throw new Error('SESSION_SECRET is required in production');
}
const sessionMiddleware = session({
    name: 'macha_session',
    secret: sessionSecret || 'development-only-change-this-secret',
    store: sessionStore,
    resave: false,
    saveUninitialized: false,
    cookie: {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        maxAge: 24 * 60 * 60 * 1000
    }
});
app.use(sessionMiddleware);
app.use(express.static('public'));

app.get('/api/health', async (req, res) => {
    let database = 'fallback-json';
    if (pgPool) {
        try {
            await pgPool.query('SELECT 1');
            database = 'connected';
        } catch {
            database = 'unavailable';
        }
    }
    res.status(database === 'unavailable' ? 503 : 200).json({
        status: database === 'unavailable' ? 'degraded' : 'ok',
        database,
        groqConfigured: Boolean(groqApiKey)
    });
});

const groqApiKey = process.env.GROQ_API_KEY;
const groq = groqApiKey ? new Groq({ apiKey: groqApiKey }) : null;

// --- PERMANENT HARD DATABASE DATA STORAGE MANAGER PIPELINE ---
const BACKUP_DB_FILE_PATH = 'user-profiles-persistent-db.json';
let localUserDatabase = {};

if (fs.existsSync(BACKUP_DB_FILE_PATH)) {
    try {
        const rawJsonStringData = fs.readFileSync(BACKUP_DB_FILE_PATH, 'utf8');
        if (rawJsonStringData && rawJsonStringData.trim() !== "") {
            localUserDatabase = JSON.parse(rawJsonStringData);
            console.log("💾 Permanent database records synchronized successfully.");
        }
    } catch (dbErr) {
        localUserDatabase = {};
    }
}

function commitActiveMemoryChangesToDiskStorage() {
    try {
        fs.writeFileSync(BACKUP_DB_FILE_PATH, JSON.stringify(localUserDatabase, null, 2), 'utf8');
    } catch (saveErr) {
        console.error("❌ Database sync failure!");
    }
}

const wordsData = JSON.parse(fs.readFileSync('words.json', 'utf8'));
const connectWordsData = JSON.parse(fs.readFileSync('public/games/takkunu-paaru/words-db.json', 'utf8'));

let rooms = {}; 
let takkunuRooms = {}; 
let nyRooms = {}; 
let chainRooms = {}; // 🌟 GAME 4: WORD CHAIN LOBBY STORAGE

// ================= AUTHENTICATION APIS =================
function isStrongPassword(password) {
    return typeof password === 'string'
        && password.length >= 8
        && /[A-Z]/.test(password)
        && /[a-z]/.test(password)
        && /\d/.test(password);
}

app.post('/api/signup', authRateLimit, async (req, res) => {
    try {
        const { username, password, email } = req.body;
        const normalizedUser = String(username || '').trim().toLowerCase();
        const normalizedEmail = String(email || '').trim().toLowerCase();
        if (!normalizedUser || normalizedUser.length < 3 || normalizedUser.length > 32) {
            return res.status(400).json({ error: "Username must be 3-32 characters." });
        }
        if (!password || password.length < 8) {
            return res.status(400).json({ error: "Password must be at least 8 characters." });
        }
        if (!isStrongPassword(password)) {
            return res.status(400).json({ error: "Password needs uppercase, lowercase, and a number." });
        }
        if (pgPool && !/^.+@.+\..+$/.test(normalizedEmail)) {
            return res.status(400).json({ error: "A valid email is required." });
        }

        if (pgPool) {
            if (await findUserByUsername(pgPool, normalizedUser) || await findUserByEmail(pgPool, normalizedEmail)) {
                return res.status(409).json({ error: "An account with that username or email already exists." });
            }
            const passwordHash = await bcrypt.hash(password, 12);
            const created = await createUser(pgPool, { username: normalizedUser, email: normalizedEmail, passwordHash });
            const token = await createAuthToken(pgPool, 'email_verification_tokens', created.id, 60);
            const appUrl = process.env.APP_URL || 'http://localhost:3000';
            await sendResendEmail({
                to: normalizedEmail,
                subject: 'Verify your Macha Gaming account',
                html: `<p>Verify your account:</p><p><a href="${appUrl}/verify-email?token=${encodeURIComponent(token)}">Verify email</a></p>`
            }).catch(err => console.error(`Email verification delivery failed: ${err.message}`));
            return res.status(201).json({
                success: true,
                pendingVerification: true,
                username: created.username,
                uid: created.uid,
                wins: 0
            });
        }

        if (localUserDatabase[normalizedUser]) return res.status(400).json({ error: "Intha peerla aal ikukaanga macha!" });
        const hashedPassword = await bcrypt.hash(password, 10);
        const generatedUid = "UID-" + Math.floor(1000 + Math.random() * 9000);
        
        localUserDatabase[normalizedUser] = { rawUsername: username.trim(), passwordHash: hashedPassword, matchWins: 0, userUID: generatedUid };
        commitActiveMemoryChangesToDiskStorage();
        req.session.account = { username: normalizedUser, uid: generatedUid };
        res.json({ success: true, username: localUserDatabase[normalizedUser].rawUsername, wins: 0, uid: generatedUid });
    } catch (err) { res.status(500).json({ error: "Signup error!" }); }
});

app.post('/api/login', authRateLimit, async (req, res) => {
    try {
        const { username, password } = req.body;
        const normalizedUser = username.trim().toLowerCase();
        if (pgPool) {
            const userRecord = await findUserByUsername(pgPool, normalizedUser);
            if (!userRecord) return res.status(400).json({ error: "Intha user-e illaye macha!" });
            const isMatch = await bcrypt.compare(password, userRecord.password_hash);
            if (!isMatch) return res.status(400).json({ error: "Password thappu! ❌" });
            if (!userRecord.email_verified) return res.status(403).json({ error: "Email verification required." });
            req.session.account = { id: userRecord.id, username: userRecord.username_normalized, uid: userRecord.uid };
            return res.json({ success: true, username: userRecord.username, wins: userRecord.match_wins, uid: userRecord.uid });
        }
        const userRecord = localUserDatabase[normalizedUser];
        if (!userRecord) return res.status(400).json({ error: "Intha user-e illaye macha!" });
        const isMatch = await bcrypt.compare(password, userRecord.passwordHash);
        if (!isMatch) return res.status(400).json({ error: "Password thappu! ❌" });
        req.session.account = { username: normalizedUser, uid: userRecord.userUID };
        res.json({ success: true, username: userRecord.rawUsername, wins: userRecord.matchWins, uid: userRecord.userUID });
    } catch (err) { res.status(500).json({ error: "Login error!" }); }
});

app.post('/api/logout', (req, res) => {
    req.session.destroy(() => res.json({ success: true }));
});

app.get('/api/me', (req, res) => {
    if (!req.session.account) return res.status(401).json({ error: "Authentication required." });
    res.json({ success: true, account: req.session.account });
});

app.get('/api/profile', async (req, res) => {
    if (!req.session.account) return res.status(401).json({ error: "Authentication required." });
    if (!pgPool) {
        const account = localUserDatabase[req.session.account.username];
        return res.json({
            success: true,
            profile: {
                username: account?.rawUsername || req.session.account.username,
                uid: req.session.account.uid,
                wins: account?.matchWins || 0,
                    coins: 100,
                    hasPostalPin: false,
                    postalPinConsent: false
            }
        });
    }
    const result = await pgPool.query(
        `SELECT username, uid, match_wins, coin_balance,
                postal_pin_hash IS NOT NULL AS has_postal_pin,
                postal_pin_consent
         FROM users WHERE id = $1`,
        [req.session.account.id]
    );
    const profile = result.rows[0];
    if (!profile) return res.status(404).json({ error: "Profile not found." });
    res.json({
        success: true,
        profile: {
            username: profile.username,
            uid: profile.uid,
            wins: profile.match_wins,
            coins: profile.coin_balance,
            hasPostalPin: Boolean(profile.has_postal_pin),
            postalPinConsent: Boolean(profile.postal_pin_consent)
        }
    });
});

app.get('/api/leaderboards/:gameKey', async (req, res) => {
    if (!pgPool) return res.json({ success: true, leaderboard: [] });
    const gameKey = String(req.params.gameKey || '');
    if (!['game1', 'game2', 'game3', 'game4'].includes(gameKey)) {
        return res.status(400).json({ error: "Invalid game key." });
    }
    const result = await pgPool.query(
        `SELECT u.username, u.match_wins, s.rating, s.wins, s.consecutive_wins
         FROM user_game_stats s
         JOIN users u ON u.id = s.user_id
         WHERE s.game_key = $1
         ORDER BY s.rating DESC, s.wins DESC, u.username ASC
         LIMIT 50`,
        [gameKey]
    );
    res.json({ success: true, leaderboard: result.rows });
});

function hashPostalPin(pin) {
    const cleanPin = String(pin || '').trim();
    if (!/^\d{6}$/.test(cleanPin)) return null;
    const pepper = process.env.PIN_PEPPER || 'development-only-pin-pepper';
    return crypto.createHmac('sha256', pepper).update(cleanPin).digest('hex');
}

app.post('/api/profile/pin', async (req, res) => {
    if (!req.session.account) return res.status(401).json({ error: "Authentication required." });
    if (!pgPool) return res.status(400).json({ error: "Postal PIN storage requires PostgreSQL mode." });
    if (req.body.consent !== true) return res.status(400).json({ error: "Explicit PIN consent is required." });
    const pinHash = hashPostalPin(req.body.pin);
    if (!pinHash) return res.status(400).json({ error: "PIN must contain exactly 6 digits." });
    await pgPool.query(
        'UPDATE users SET postal_pin_hash = $1, postal_pin_consent = TRUE, updated_at = NOW() WHERE id = $2',
        [pinHash, req.session.account.id]
    );
    res.json({ success: true });
});

app.delete('/api/profile/pin', async (req, res) => {
    if (!req.session.account) return res.status(401).json({ error: "Authentication required." });
    if (!pgPool) return res.status(400).json({ error: "Postal PIN storage requires PostgreSQL mode." });
    await pgPool.query(
        'UPDATE users SET postal_pin_hash = NULL, postal_pin_consent = FALSE, updated_at = NOW() WHERE id = $1',
        [req.session.account.id]
    );
    res.json({ success: true });
});

app.post('/api/verify-email', async (req, res) => {
    if (!pgPool) return res.status(400).json({ error: "Email verification is not enabled in local fallback mode." });
    const userId = await consumeAuthToken(pgPool, 'email_verification_tokens', String(req.body.token || ''));
    if (!userId) return res.status(400).json({ error: "Verification link is invalid or expired." });
    await pgPool.query(
        'UPDATE users SET email_verified = TRUE, updated_at = NOW() WHERE id = $1',
        [userId]
    );
    res.json({ success: true });
});

app.post('/api/request-password-reset', authRateLimit, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!pgPool) return res.status(404).json({ error: "Password recovery requires PostgreSQL mode." });
    const user = await findUserByEmail(pgPool, String(req.body.email || '').trim());
    if (user) {
        const token = await createAuthToken(pgPool, 'password_reset_tokens', user.id, 30);
        const appUrl = process.env.APP_URL || 'http://localhost:3000';
        await sendResendEmail({
            to: user.email,
            subject: 'Reset your Macha Gaming password',
            html: `<p>Reset your password:</p><p><a href="${appUrl}/reset-password?token=${encodeURIComponent(token)}">Reset password</a></p>`
        }).catch(err => console.error(`Password reset delivery failed: ${err.message}`));
    }
    res.json({ success: true, message: "If the account exists, reset instructions have been sent." });
});

app.post('/api/reset-password', authRateLimit, async (req, res) => {
    if (!pgPool) return res.status(404).json({ error: "Password recovery requires PostgreSQL mode." });
    if (!req.body.password || req.body.password.length < 8) {
        return res.status(400).json({ error: "Password must be at least 8 characters." });
    }
    if (!isStrongPassword(req.body.password)) {
        return res.status(400).json({ error: "Password needs uppercase, lowercase, and a number." });
    }
    const userId = await consumeAuthToken(pgPool, 'password_reset_tokens', String(req.body.token || ''));
    if (!userId) return res.status(400).json({ error: "Reset link is invalid or expired." });
    const passwordHash = await bcrypt.hash(req.body.password, 12);
    await pgPool.query(
        'UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2',
        [passwordHash, userId]
    );
    res.json({ success: true });
});

function shuffleArray(arr) {
    let cloned = [...arr];
    for (let i = cloned.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [cloned[i], cloned[j]] = [cloned[j], cloned[i]];
    }
    return cloned;
}

// ================= GAME 1 ENGINE LOGIC =================
function executeGameLogicEngine(roomCode) {
    const room = rooms[roomCode];
    if (!room || !room.players || room.players.length === 0) return;
    
    room.gameStarted = true; room.drawings = {}; room.votes = {};
    if (!room.usedWordsHistoryList) room.usedWordsHistoryList = [];

    const thingsCategoryPackageNode = wordsData.categories[0]; 
    let availableFreshWordsPool = thingsCategoryPackageNode.items.filter(word => !room.usedWordsHistoryList.includes(word));
    
    if (availableFreshWordsPool.length < 2) { room.usedWordsHistoryList = []; availableFreshWordsPool = [...thingsCategoryPackageNode.items]; }

    let fullyShuffledWordTokens = shuffleArray([...availableFreshWordsPool]);
    const ultimateTeamTargetMainWord = fullyShuffledWordTokens[0];
    const ultimateSpyContextDecoyWord = fullyShuffledWordTokens[1];

    room.usedWordsHistoryList.push(ultimateTeamTargetMainWord); room.usedWordsHistoryList.push(ultimateSpyContextDecoyWord);

    let masterPoolOfPlayers = room.players.filter(p => p.isActive !== false);
    let randomizedPlayersArrayMatrix = shuffleArray(masterPoolOfPlayers);
    const totalLobbySizeCount = randomizedPlayersArrayMatrix.length;

    let assignedDetectivesCount = 2; if (totalLobbySizeCount <= 4) assignedDetectivesCount = 1; 

    const globalDetectivesIdsArray = [];
    for (let d = 0; d < assignedDetectivesCount; d++) { if(randomizedPlayersArrayMatrix[d]) globalDetectivesIdsArray.push(randomizedPlayersArrayMatrix[d].id); }
    
    const spyTargetObject = randomizedPlayersArrayMatrix[assignedDetectivesCount] || randomizedPlayersArrayMatrix[0];
    const globalSpyImpostorPlayerId = spyTargetObject.id;

    room.players.forEach((player) => {
        if (globalDetectivesIdsArray.includes(player.id)) { player.role = "Detective 🔍"; player.word = "வார்த்தைகள் மறைக்கப்பட்டுள்ளது. வரைபட பலகையை கவனித்து துப்பு துலக்குங்கள்! 🧠"; } 
        else if (player.id === globalSpyImpostorPlayerId) { player.role = "Spy 🕵️‍♂️"; player.word = ultimateSpyContextDecoyWord; } 
        else { player.role = "Team Member 🎨"; player.word = ultimateTeamTargetMainWord; }
        io.to(player.id).emit('assignRole', { role: player.role, word: player.word });
    });
}

// ================= GAME 3 ENGINE LOGIC =================
function ny_switchToNextActiveInvestigatorTurn(roomCode) {
    const room = nyRooms[roomCode];
    if (!room || room.revealedWinner) return;
    if (room.turnTimeout) clearTimeout(room.turnTimeout);

    let investigatorsList = room.players.filter(p => p.isActive !== false && !p.role.includes("Secret Target"));
    if(investigatorsList.length === 0) return;

    room.currentTurnIndex = (room.currentTurnIndex + 1) % investigatorsList.length;
    room.activeTurnPlayerId = investigatorsList[room.currentTurnIndex].id;

    io.to(roomCode).emit('ny_turnUpdatedEvent', { activePlayerId: room.activeTurnPlayerId, activePlayerName: investigatorsList[room.currentTurnIndex].name });

    room.turnTimeout = setTimeout(() => {
        ny_switchToNextActiveInvestigatorTurn(roomCode); 
    }, 30000);
}

function ny_runEngineInit(roomCode) {
    const cleanCode = roomCode.toString().trim().toUpperCase();
    const room = nyRooms[cleanCode]; if (!room) return;
    
    room.gameStarted = true; room.questionsLog = []; room.revealedWinner = null;
    room.currentTurnIndex = -1; room.activeTurnPlayerId = null;
    if(room.gameTimeout) clearTimeout(room.gameTimeout);
    if(room.turnTimeout) clearTimeout(room.turnTimeout);
    if (!room.usedSecretWordsHistory) room.usedSecretWordsHistory = [];

    const globalFixedQuestionsPool = [
        "இது உயிருள்ள ஒன்றா? ❓",
        "இதால தானா ஓடவோ அல்லது நடந்து போகவோ முடியுமா? ❓",
        "இது நிஜ உலகத்துல தினமும் சாப்பாடு அல்லது தண்ணி சாப்பிடுமா? ❓",
        "இது நிலத்தில் வாழுமா அல்லது நிலத்தில் நிலையா இருக்குற ஒரு பொருளா? ❓"
    ];

    const secretNyBank = [
        { answerDisplay: "VIRAT KOHLI (விராட் கோலி)", validAnswers: ["VIRAT KOHLI", "VIRAT", "KOHLI", "விராட் கோலி", "கோலி", "விராட்", "VIRATKOHLI", "VIRAAT"] },
        { answerDisplay: "VIJAY (தளபதி விஜய்)", validAnswers: ["VIJAY", "THALAPATHY", "தளபதி", "விஜய்", "JOSEPH VIJAY", "VIJAI", "THALAPATHI"] },
        { answerDisplay: "AJITH KUMAR (தல அஜித்குமார்)", validAnswers: ["AJITH", "AK", "AJITH KUMAR", "தல", "அжит", "THALA", "AJEETH"] },
        { answerDisplay: "RAJNIKANTH (சூப்பர்ஸ்டார் ரஜினி)", validAnswers: ["RAJNIKANTH", "SUPERSTAR", "ரஜினி", "ரஜினிகாந்த்", "THALAIVAR", "RAJSINI", "RAJNIKANT"] },
        { answerDisplay: "KAMAL HAASAN (உலகநாயகன் கமல்)", validAnswers: ["KAMAL", "KAMAL HAASAN", "கமல்", "கமல்ஹாசன்", "ULAGANAYAGAN", "KAMALHASAN", "KH"] },
        { answerDisplay: "SURIYA (நடிகர் சூர்யா)", validAnswers: ["SURIYA", "SURYA", "சூர்யா", "ரோலக்ஸ்", "ROLEX", "SOORIYA", "SOORYA"] },
        { answerDisplay: "DHANUSH (நடிகர் தனுஷ்)", validAnswers: ["DHANUSH", "தனுஷ்", "D", "ASURAN", "DANUSH"] },
        
        { answerDisplay: "FREE FIRE (ஃப்ரீ ஃபையர்)", validAnswers: ["FREE FIRE", "FF", "FREEFIRE", "ஃப்ரீ ஃபையர்", "பிரீ பயர்", "FREE FIRE MAX", "FREEFIREMAX", "PIRI PYAR"] },
        { answerDisplay: "BGMI (பப்ஜி / பிஜிஎம்ஐ)", validAnswers: ["BGMI", "PUBG", "BATTLEGROUNDS", "பப்ஜி", "பிஜிஎம்ஐ", "PABJI", "PUBG MOBILE"] },
        { answerDisplay: "CHESS (சதுரங்கம்)", validAnswers: ["CHESS", "சதுரங்கம்", "செஸ்", "செஸ் விளையாட்டு", "CHESS BOARD", "SATHURANGAM", "SEZ"] },
        { answerDisplay: "FOOTBALL (கால்பந்து)", validAnswers: ["FOOTBALL", "SOCCER", "கால்பந்து", "RONALDO", "MESSI", "FOOT BAL", "KAALPANTHU"] },
        { answerDisplay: "CRICKET (கிரிக்கெட்)", validAnswers: ["CRICKET", "கிரிக்கெட்", "DHONI", "KIRIKET", "CRICKT"] },
        { answerDisplay: "LUDO (லுடோ விளையாட்டு)", validAnswers: ["LUDO", "லுடோ", "தாயக்கட்டம்", "THAYAKATTAM", "LOODO"] },
        { answerDisplay: "CARROM (கேரம் போர்டு)", validAnswers: ["CARROM", "கேரம்", "CARROM BOARD", "KERAM", "CAEROM"] },
        
        { answerDisplay: "GHILLI (கில்லி படம்)", validAnswers: ["GHILLI", "GILLI", "கில்லி", "GHILI", "GILI"] },
        { answerDisplay: "BAAHUBALI (பாகுபலி)", validAnswers: ["BAAHUBALI", "BAHUBALI", "பாகுபலி", "BAAHUBALEE", "BAGUBALI"] },
        { answerDisplay: "VIKRAM (விக்ரம் படம்)", validAnswers: ["VIKRAM", "விக்ரம்", "WIKRAM", "VIKRAM MOVIE"] },
        { answerDisplay: "LEO (லியோ படம்)", validAnswers: ["LEO", "லியோ", "LEYO", "LEO MOVIE"] },
        { answerDisplay: "JAILER (ஜெயிலர் படம்)", validAnswers: ["JAILER", "ஜெயிலர்", "JAILOR", "JAYLER"] },
        { answerDisplay: "MANJUMMEL BOYS (மஞ்சும்மல் பாய்ஸ்)", validAnswers: ["MANJUMMEL BOYS", "MANJUMMEL", "மஞ்சும்மல் பாய்ஸ்", "MANJUMAL BOYS", "MANJUMMELBOYS"] },
        
        { answerDisplay: "BIRYANI (பிரியாணி)", validAnswers: ["பிரியாணி", "BIRYANI", "BRIYANI", "பிரியானி", "CHICKEN BIRYANI", "BIRIYANI", "BERYANI", "SAAPADU", "SAPADU"] },
        { answerDisplay: "PAROTTA (பரோட்டா)", validAnswers: ["PAROTTA", "POROTTA", "பரோட்டா", "புரோட்டா", "BAROTTA", "PAROTA"] },
        { answerDisplay: "DOSA (தோசை)", validAnswers: ["DOSA", "தோசை", "தோஸை", "DOSAI", "THOSAI", "THOSA"] },
        { answerDisplay: "ICE CREAM (ஐஸ்கிரீம்)", validAnswers: ["ICE CREAM", "ICECREAM", "ஐஸ்கிரீம்", "குல்பி", "ICE CRAM", "AYIS KREEM", "AYISKREEM"] },
        { answerDisplay: "COFFEE (கா比)", validAnswers: ["COFFEE", "காபி", "TEA", "டீ", "CHA", "KAAPI", "KAPI", "COFI"] },
        { answerDisplay: "MILK (பால்)", validAnswers: ["MILK", "பால்", "PAAL"] },
        { answerDisplay: "EGG (முட்டை)", validAnswers: ["EGG", "முட்டை", "முட்டே", "MUTTAI", "MUTTE"] },
        { answerDisplay: "BREAD (பிரெட் / ரொட்டி)", validAnswers: ["BREAD", "பிரெட்", "ரொட்டி", "BERAD", "ROTTI", "ROTI"] },
        { answerDisplay: "MAGGI (மேகி நூடுல்ஸ்)", validAnswers: ["MAGGI", "NODDLES", "மேகி", "நூடுல்ஸ்", "MAGIE", "NOODLES"] },
        { answerDisplay: "BURGER (பர்கர்)", validAnswers: ["BURGER", "பர்கர்", "PIZZA", "பிட்சா", "BERGER", "PEEZA", "PITSA"] },
        
        { answerDisplay: "APPLE (ஆப்பிள் பழம்)", validAnswers: ["APPLE", "ஆப்பிள்", "AAPLE", "AUPLE", "AAPPIL"] },
        { answerDisplay: "BANANA (வாழைப்பழம்)", validAnswers: ["BANANA", "வாழைப்பழம்", "வாழை", "VALAIPAZHAM", "VALAPALAM", "VALAI"] },
        { answerDisplay: "MANGO (மாம்பழம்)", validAnswers: ["MANGO", "மாம்பழம்", "மாங்காய்", "MAAMPAZHAM", "MAMPALAM", "MAANGAI"] },
        { answerDisplay: "ORANGE (ஆரஞ்சு பழம்)", validAnswers: ["ORANGE", "ஆரஞ்சு", "ORANJU", "AARANJU"] },
        { answerDisplay: "WATERMELON (தர்பೂசணி)", validAnswers: ["WATERMELON", "தர்பூசணி", "தர்பூசனி", "THARPOOSANI", "DARPOOSANI", "WATER MELON"] },
        { answerDisplay: "JACKFRUIT (பலாப்பழம்)", validAnswers: ["JACKFRUIT", "பலாப்பழம்", "பலா", "PALAAPAZHAM", "PALAPALAM", "PALAA"] },
        
        { answerDisplay: "ROYAL ENFIELD (புலெட் / ராயல் என்பீல்ட்)", validAnswers: ["ROYAL ENFIELD", "BULLET", "RE", "புலெட்", "ராயல் என்பீல்ட்", "பைக்", "ROYALENFIELD", "BIKE", "ROIYAL", "POLET"] },
        { answerDisplay: "OPPO (ஒப்போ மொபைல்)", validAnswers: ["OPPO", "ஒப்போ", "OPPO PHONE", "OPO"] },
        { answerDisplay: "VIVO (விவோ மொபைல்)", validAnswers: ["VIVO", "விவோ", "VIVO PHONE", "WIWO"] },
        { answerDisplay: "IPHONE (ஐபோன் / ஆப்பிள் போன்)", validAnswers: ["IPHONE", "APPLE PHONE", "ஐபோன்", "AIPL PHONE", "EYEPHONE"] },
        { answerDisplay: "CAR (கார் / மகிழுந்து)", validAnswers: ["CAR", "கார்", "VEHICLE", "KAAR"] },
        { answerDisplay: "BICYCLE (சைக்கிள் / மிதிவண்டி)", validAnswers: ["BICYCLE", "CYCLE", "சைக்கிள்", "மிதிவண்டி", "SAIKIL", "MITHIVANDI"] },
        { answerDisplay: "GOLD (தங்கம்)", validAnswers: ["GOLD", "தங்கம்", "JEWELRY", "THANGAM", "GOLDU"] },
        { answerDisplay: "WATCH (கடிகாரம் / வாட்ச்)", validAnswers: ["WATCH", "SMARTWATCH", "கடிகாரம்", "வாட்ச்", "TIME", "VAATCH", "KADIGARAM"] },
        { answerDisplay: "PEN (பேனா)", validAnswers: ["PEN", "பேனா", "PENCIL", "பென்சில்", "PAENA", "PAENAA", "PENSIL"] },
        { answerDisplay: "SHOES (காலணி / ஷூ)", validAnswers: ["SHOES", "SHOE", "ஷூ", "காலணி", "SNEAKERS", "SHOO", "KAALANI"] },
        
        { answerDisplay: "LAPTOP (கணினி / லேப்டாப்)", validAnswers: ["LAPTOP", "COMPUTER", "லேப்டாப்", "கணினி", "TUF", "ASUS", "PC", "KANINI", "LABTOP"] },
        { answerDisplay: "TELEVISION (டிவி / தொலைக்காட்சி)", validAnswers: ["TELEVISION", "TV", "டிவி", "தொலைக்காட்சி", "TEEVI", "THOLAIKAATCHI"] },
        { answerDisplay: "FAN (மின்விசிறி / ஃபேன்)", validAnswers: ["FAN", "மின்விசிறி", "ஃபேன்", "PAEN", "MINVISIRI"] },
        { answerDisplay: "REFRIGERATOR (ஃப்ர்ட்ஜ்)", validAnswers: ["FRIDGE", "REFRIGERATOR", "ஃப்ர்ட்ஜ்", "PIRIDGE", "FIRIDGE", "FIRIJ"] },
        { answerDisplay: "WASHING MACHINE (வாஷிங் மெஷின்)", validAnswers: ["WASHING MACHINE", "வாஷிங் மெஷின்", "WASHING", "VAASHING MECHINE"] },
        { answerDisplay: "AIR CONDITIONER (ஏசி)", validAnswers: ["AC", "AIR CONDITIONER", "ஏசி", "AYSEE", "AIRCONDITIONER"] },
        
        { answerDisplay: "CAT (பூனை)", validAnswers: ["CAT", "பூனை", "MEOW", "POONAI", "POONE"] },
        { answerDisplay: "DOG (நாய்)", validAnswers: ["DOG", "நாய்", "PUPPY", "NAAI", "NAY"] },
        { answerDisplay: "LION (சிங்கம்)", validAnswers: ["LION", "சிங்கம்", "SIMBHA", "SINGAM"] },
        { answerDisplay: "TIGER (புலி)", validAnswers: ["TIGER", "புலி", "PULI"] },
        { answerDisplay: "ELEPHANT (யானை)", validAnswers: ["ELEPHANT", "யானை", "YAANAI", "YANAI", "YANE"] },
        { answerDisplay: "MONKEY (குரங்கு)", validAnswers: ["MONKEY", "குரங்கு", "கொரில்லா", "KURANGU", "KORILA"] },
        { answerDisplay: "COW (பசு மாடு)", validAnswers: ["COW", "மாடு", "பசு", "MAADU", "PASU"] },
        { answerDisplay: "SNAKE (பாம்பு)", validAnswers: ["SNAKE", "பாம்பு", "COBRA", "PAAMBU", "PAMBU"] },
        { answerDisplay: "FISH (மீன்)", validAnswers: ["FISH", "மீன்", "SHARK", "MEEN"] },
        { answerDisplay: "BIRD (பறவை)", validAnswers: ["BIRD", "பறவை", "காகம்", "PARAVAI", "PARAVE"] },
        
        { answerDisplay: "நாற்காலி (CHAIR)", validAnswers: ["நாற்காலி", "CHAIR", "நாற்காலீ", "சேர்", "NAARKALI", "NAARKALEE", "CHER"] },
        { answerDisplay: "BED (படுக்கை / கட்டில்)", validAnswers: ["BED", "கட்டில்", "மெத்தை", "SLEEP", "KATTIL", "METHTHAI"] },
        { answerDisplay: "DOOR (கதவு)", validAnswers: ["DOOR", "கதவு", "WINDOW", "ஜன்னல்", "KATHAVU", "JANNAL"] },
        { answerDisplay: "SPOON (ஸ்பூன் / கரண்டி)", validAnswers: ["SPOON", "ஸ்பூன்", "கரண்டி", "SPUN", "KARANDI"] },
        { answerDisplay: "BOTTLE (பாட்டில்)", validAnswers: ["BOTTLE", "பாட்டில்", "FLASK", "BAATIL", "PAATIL"] },
        { answerDisplay: "MIRROR (கண்ணாடி)", validAnswers: ["MIRROR", "கண்ணாடி", "KANNAADI", "KANADI"] },
        { answerDisplay: "UMBRELLA (குடை)", validAnswers: ["UMBRELLA", "குடை", "மழைக்குடை", "KUDAI", "AMBRELA"] },
        { answerDisplay: "SOAP (சோப்பு)", validAnswers: ["SOAP", "சோப்பு", "SOPU", "SOP"] },
        { answerDisplay: "PILLOW (தலைையணை)", validAnswers: ["PILLOW", "தலையணை", "THALAIYANAI", "THALAVANAI"] },
        { answerDisplay: "KEY (சாவி)", validAnswers: ["KEY", "சாவி", "பூட்டுச் சாவி", "SAAVI", "KEE"] },
        { answerDisplay: "LOCK (பூட்டு)", validAnswers: ["LOCK", "பூட்டு", "POOTTU", "POOTU"] },
        { answerDisplay: "COCONUT (தேங்காய்)", validAnswers: ["COCONUT", "தேங்காய்", "இளநீர்", "THEENGAI", "THENGAI", "ELANEER"] },
        { answerDisplay: "BACKPACK (பள்ளி பை / பேக்)", validAnswers: ["BACKPACK", "BAG", "பை", "பேக்", "PAI", "BAEG", "BAEGU"] },
        { answerDisplay: "KEYBOARD (விசைப்பலகை)", validAnswers: ["KEYBOARD", "விசைப்பலகை", "கீபோர்டு", "KEEBOARD", "KEEBORD"] },
        { answerDisplay: "MOUSE (மவுஸ்)", validAnswers: ["MOUSE", "மவுஸ்", "MAUS", "MAUSE"] },
        { answerDisplay: "HEADPHONES (ஹெட்போன்)", validAnswers: ["HEADPHONES", "HEADPHONE", "EARPHONES", "ஹெட்போன்", "HEDPHONE", "HEDPHON"] },
        { answerDisplay: "TRAIN (இரயில் / புகைவண்டி)", validAnswers: ["TRAIN", "இரயில்", "ENGINE", "RAYIL", "IRAIL", "VANDI"] },
        { answerDisplay: "AIRPLANE (விமானம்)", validAnswers: ["AIRPLANE", "AEROPLANE", "விமானம்", "FLIGHT", "VIMAANAM", "VIMANAM"] },
        { answerDisplay: "SUN (சூரியன்)", validAnswers: ["சூரியன்", "SUN", "SURIYAN", "ஞாயிறு", "SOORIYAN", "SOORYAN", "SURYAN"] },
        { answerDisplay: "RAIN (மழை)", validAnswers: ["RAIN", "மழை", "CLOUDS", "MAZHAI", "MALAI"] },
        { answerDisplay: "BOOK (புத்தகம்)", validAnswers: ["BOOK", "புத்தகம்", "BOOKS", "நூல்", "PUTHTHAGAM", "PUTHAGAM"] },
        { answerDisplay: "HELMET (ஹெல்மெட்)", validAnswers: ["HELMET", "ஹெல்மெட்", "தொப்பி", "HELMAT", "ELMET"] }
    ];

    let freshAvailableWords = secretNyBank.filter(item => !room.usedSecretWordsHistory.includes(item.answerDisplay));
    if (freshAvailableWords.length === 0) { room.usedSecretWordsHistory = []; freshAvailableWords = [...secretNyBank]; }

    const selectedTargetItem = freshAvailableWords[Math.floor(Math.random() * freshAvailableWords.length)];
    
    room.secretWordDisplay = selectedTargetItem.answerDisplay;
    room.secretWordValidList = [...selectedTargetItem.validAnswers]; 
    room.defaultAutoClues = [...globalFixedQuestionsPool]; 
    room.usedSecretWordsHistory.push(room.secretWordDisplay); 

    let activePack = room.players.filter(p => p.isActive !== false);
    let pureClonedPlayersList = activePack.map(player => ({ id: player.id, name: player.name, scoreWins: player.scoreWins || 0, isActive: true }));
    let thoroughlyShuffledPlayers = shuffleArray(shuffleArray(shuffleArray(pureClonedPlayersList)));
    
    const targetSecretPlayerId = thoroughlyShuffledPlayers[0].id;

    room.players.forEach(p => {
        if(p.id === targetSecretPlayerId) { p.role = "Secret Target 👑"; p.word = room.secretWordDisplay; } 
        else { p.role = "Investigator 🕵️‍♂️"; p.word = "FIND THE SECRET TARGET NAME!"; }
        io.to(p.id).emit('ny_assignedRoleEvent', { role: p.role, word: p.word, autoClues: room.defaultAutoClues });
    });

    ny_switchToNextActiveInvestigatorTurn(cleanCode);

    room.gameTimeout = setTimeout(() => {
        if (!room.revealedWinner) {
            if(room.turnTimeout) clearTimeout(room.turnTimeout);
            const secretPlayerNode = room.players.find(p => p.role.includes("Secret Target"));
            room.revealedWinner = secretPlayerNode ? secretPlayerNode.name : "Secret Target";
            
            room.players.forEach(p => {
                const searchStringKey = p.name.toString().trim().toLowerCase();
                const dbUser = localUserDatabase[searchStringKey];
                if(dbUser && p.role.includes("Secret Target")) dbUser.matchWins += 1;
                p.currentWins = dbUser ? dbUser.matchWins : 0;
            });
            commitActiveMemoryChangesToDiskStorage();
            recordPublicOutcome(room, 'game3', secretPlayerNode ? [secretPlayerNode.name] : []);
            io.to(roomCode).emit('ny_matchOverExpired', { winner: room.revealedWinner, secretWord: room.secretWordDisplay, players: room.players });
        }
    }, 240000);
}

// ================= 🌟 GAME 4 LOGIC: TRUE REAL-TIME GROQ LLM API PARSER =================
// 🎯 This uses zero-fixed word lists. It queries the Llama-3 LLM live in the cloud. [cite: ]
// ================= 🌟 GAME 4 ENGINE: 100% TRUE CLOUD AI ENGINE (ZERO FIXED/STOCK WORDS) =================
async function aiVerifyWordCategoryMatchMatrix(wordText, selectedCategory) {
    if (!wordText || wordText.trim().length < 2) {
        return { valid: false, unavailable: false };
    }
    if (!groq) {
        console.error("Groq validation unavailable: GROQ_API_KEY is not configured.");
        return { valid: false, unavailable: true };
    }
    
    const inputWord = wordText.trim().toLowerCase();
    const categoryName = selectedCategory.toUpperCase();

    for (let attempt = 1; attempt <= 2; attempt += 1) {
        try {
            // 📡 100% Live Cloud Query Matrix - No Stock Data Locally!
            const response = await groq.chat.completions.create({
                model: "llama-3.1-8b-instant",
                messages: [
                {
                    role: "system",
                    content: "You are the absolute evaluation engine for an Antakshari game. You must evaluate inputs in English, Tamil script, and Thanglish (Tamil words in English letters). Check if the input word exactly belongs to the category. You must strictly output a JSON object with a single boolean key 'valid': {\"valid\": true} or {\"valid\": false}. No formatting, no chat, no punctuation, no explanations."
                },
                {
                    role: "user",
                    content: `Category: ${categoryName}
                    User Input: ${inputWord}
                    
                    Strict Boundary Matrix:
                    1. FOODS: Must be cooked items, dishes, snacks, tiffin, meals, or beverages (e.g., biryani, parotta, dosa, meals, tea, sapadu). Human/family relationships, names, pronouns, raw fruits, or dry spices/condiments (e.g., anna, annan, thambi, amma, appa, macha, apple, elakai, milagu) are completely INVALID and 'valid' must be false.
                    2. FRUITS: Only whole edible fruits (e.g., apple, banana, mango, eechampalam, dates) are VALID. Cooked meals, relations, or spices are INVALID.
                    3. MOVIES/SONGS: Real cinema titles or track names are VALID.
                    
                    Analyze accurately and return JSON.`
                }
                ],
                temperature: 0.0,
                response_format: { type: "json_object" },
                max_tokens: 15
            });

            const jsonResult = JSON.parse(response.choices[0].message.content.trim());
            console.log(`📡 [TRUE CLOUD AI] Word: [${inputWord}] | Category: [${categoryName}] | Live Verdict:`, jsonResult.valid);
            return { valid: jsonResult.valid === true, unavailable: false };
        } catch (llmError) {
            console.error(`⚠️ Groq attempt ${attempt} failed: ${llmError.message}`);
            if (attempt === 2) return { valid: false, unavailable: true };
        }
    }
    return { valid: false, unavailable: true };
}

function chain_startNextPlayerTurnEngine(roomCode) {
    const room = chainRooms[roomCode];
    if (!room || room.matchEnded) return;
    if (room.turnTimeout) clearTimeout(room.turnTimeout);

    let alivePlayers = room.players.filter(p => p.isAlive && p.isActive);
    if (alivePlayers.length <= 1) {
        room.matchEnded = true;
        const ultimateWinner = alivePlayers.length === 1 ? alivePlayers[0] : { name: "None" };
        
        const dbUser = localUserDatabase[ultimateWinner.name.toLowerCase().trim()];
        if (dbUser) dbUser.matchWins += 1;
        commitActiveMemoryChangesToDiskStorage();
        recordPublicOutcome(room, 'game4', ultimateWinner.name === "None" ? [] : [ultimateWinner.name]);

        io.to(roomCode).emit('chain_gameOverEvent', { winnerName: ultimateWinner.name, players: room.players });
        return;
    }

    room.currentTurnIndex = (room.currentTurnIndex + 1) % alivePlayers.length;
    room.activeTurnPlayerId = alivePlayers[room.currentTurnIndex].id;

    io.to(roomCode).emit('chain_turnUpdatedEvent', {
        activePlayerId: room.activeTurnPlayerId,
        activePlayerName: alivePlayers[room.currentTurnIndex].name,
        lastLetter: room.lastRequiredLetter,
        secondsLeft: 30
    });

    room.turnTimeout = setTimeout(() => {
        const timedOutPlayer = room.players.find(p => p.id === room.activeTurnPlayerId);
        if (timedOutPlayer) {
            timedOutPlayer.isAlive = false;
            io.to(roomCode).emit('chain_playerEliminatedEvent', { playerName: timedOutPlayer.name, reason: "Time-out! ⏳⏱️❌" });
        }
        chain_startNextPlayerTurnEngine(roomCode);
    }, 30000);
}

// ================= MULTIPLAYER SOCKET NETWORK LOGIC MATRIX =================
io.engine.use(sessionMiddleware);

const publicQueues = new Map();

function generatePublicRoomCode() {
    let code;
    do {
        code = `P${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    } while (rooms[code] || takkunuRooms[code] || nyRooms[code] || chainRooms[code]);
    return code.toUpperCase();
}

function getSocketAccountName(socket, fallbackName) {
    const sessionAccount = socket.request.session?.account;
    if (pgPool) return sessionAccount?.username || null;
    return sessionAccount?.username || String(fallbackName || '').trim();
}

function normalizeRoomCode(value) {
    const code = String(value || '').trim().toUpperCase();
    return /^[A-Z0-9]{4,12}$/.test(code) ? code : null;
}

async function recordPublicOutcome(room, gameKey, winnerNames) {
    if (!pgPool || !room || room.mode !== 'public' || !room.matchId) return;
    const participantIds = [];
    const disconnectedIds = [];
    for (const player of room.players) {
        const user = await findUserByUsername(pgPool, player.name);
        if (!user) continue;
        participantIds.push({ userId: user.id });
        if (player.isActive === false) disconnectedIds.push(user.id);
    }
    const winners = [];
    for (const name of winnerNames) {
        const user = await findUserByUsername(pgPool, name);
        if (user) winners.push(user.id);
    }
    await completePublicMatch(pgPool, {
        matchId: room.matchId,
        gameKey,
        winners,
        disconnectedUserIds: disconnectedIds
    }).catch(error => console.error(`Public match completion failed: ${error.message}`));
    await updateGameProgress(pgPool, {
        matchId: room.matchId,
        gameKey,
        participants: participantIds,
        winners
    }).catch(error => console.error(`Rating update failed: ${error.message}`));
    const playDay = new Date().toISOString().slice(0, 10);
    await Promise.all(participantIds.map(participant =>
        updateDailyPlayStreak(pgPool, participant.userId, playDay)
            .catch(error => console.error(`Streak update failed: ${error.message}`))
    ));
}

io.on('connection', (socket) => {
    socket.on('public_joinQueue', async ({ gameKey }) => {
        const accountName = getSocketAccountName(socket, null);
        if (!accountName) return socket.emit('public_queueError', "Authentication required.");
        if (!['game1', 'game2', 'game3', 'game4'].includes(gameKey)) {
            return socket.emit('public_queueError', "Invalid public game.");
        }
        const accountId = socket.request.session?.account?.id;
        if (pgPool) {
            if (!accountId) return socket.emit('public_queueError', "Authentication required.");
            const balanceResult = await pgPool.query(
                'SELECT coin_balance FROM users WHERE id = $1',
                [accountId]
            );
            if ((balanceResult.rows[0]?.coin_balance ?? 0) < 10) {
                return socket.emit('public_queueError', "Insufficient coins for public play.");
            }
        }

        let cohortKey = 'open';
        if (pgPool && socket.request.session?.account?.id) {
            const pinResult = await pgPool.query(
                'SELECT postal_pin_hash, postal_pin_consent FROM users WHERE id = $1',
                [socket.request.session.account.id]
            );
            const pinRecord = pinResult.rows[0];
            if (pinRecord?.postal_pin_consent && pinRecord.postal_pin_hash) {
                cohortKey = `pin:${pinRecord.postal_pin_hash}`;
            }
        }

        const queueKey = `${gameKey}:${cohortKey}`;
        if (!publicQueues.has(queueKey)) publicQueues.set(queueKey, []);
        const queue = publicQueues.get(queueKey);
        if (queue.some(entry => entry.socketId === socket.id)) {
            return socket.emit('public_queueJoined', { gameKey, mode: 'public', state: 'waiting' });
        }

        const entry = { socketId: socket.id, accountName, userId: accountId || null, timeout: null };
        entry.timeout = setTimeout(() => {
            const current = publicQueues.get(queueKey) || [];
            const remaining = current.filter(item => item.socketId !== socket.id);
            if (remaining.length) publicQueues.set(queueKey, remaining);
            else publicQueues.delete(queueKey);
            const target = io.sockets.sockets.get(socket.id);
            if (target) target.emit('public_queueTimeout', { gameKey });
        }, 30000);
        queue.push(entry);
        socket.emit('public_queueJoined', { gameKey, mode: 'public', state: 'waiting' });

        const targetSize = gameKey === 'game1' ? 3 : 2;
        if (queue.length < targetSize) return;

        queue.forEach(item => { if (item.timeout) clearTimeout(item.timeout); });
        publicQueues.delete(queueKey);
        const roomCode = generatePublicRoomCode();
        const matched = queue.slice(0, targetSize);
        let matchId = null;
        if (pgPool) {
            try {
                matchId = await createPublicMatch(pgPool, {
                    gameKey,
                    roomCode,
                    participants: matched.map(item => ({ userId: item.userId }))
                });
            } catch (error) {
                matched.forEach(item => {
                    io.to(item.socketId).emit('public_queueError', error.message);
                });
                return;
            }
        }
        if (gameKey === 'game1') {
            rooms[roomCode] = { players: matched.map(item => ({ id: item.socketId, name: item.accountName, role: '', word: '', currentWins: 0, isActive: true })), gameStarted: false, adminId: matched[0].socketId, drawings: {}, votes: {}, mode: 'public', matchId };
        } else if (gameKey === 'game2') {
            const pool = [...connectWordsData.categories].sort(() => 0.5 - Math.random()).slice(0, 10);
            takkunuRooms[roomCode] = { players: matched.map(item => ({ id: item.socketId, name: item.accountName, score: 0, isActive: true })), currentRound: 0, maxRounds: 10, adminId: matched[0].socketId, buzzerLockedBy: null, currentWordPair: null, wordsPool: pool, roundTimeout: null, mode: 'public', matchId };
        } else if (gameKey === 'game3') {
            nyRooms[roomCode] = { players: matched.map(item => ({ id: item.socketId, name: item.accountName, scoreWins: 0, isActive: true })), gameStarted: false, adminId: matched[0].socketId, secretWordDisplay: '', secretWordValidList: [], questionsLog: [], revealedWinner: null, gameTimeout: null, usedSecretWordsHistory: [], mode: 'public', matchId };
        } else {
            const categories = ["SONGS", "MOVIES", "FRUITS", "FOODS"];
            chainRooms[roomCode] = { players: matched.map(item => ({ id: item.socketId, name: item.accountName, isAlive: true, isActive: true })), gameStarted: false, adminId: matched[0].socketId, selectedCategory: categories[Math.floor(Math.random() * categories.length)], usedWordsHistory: [], lastRequiredLetter: '', currentTurnIndex: -1, activeTurnPlayerId: null, matchEnded: false, turnTimeout: null, mode: 'public', matchId };
        }

        matched.forEach(item => {
            const targetSocket = io.sockets.sockets.get(item.socketId);
            if (!targetSocket) return;
            targetSocket.join(roomCode);
            targetSocket.emit('public_matchAssigned', {
                gameKey,
                roomCode,
                mode: 'public'
            });
        });
    });

    socket.on('public_cancelQueue', ({ gameKey }) => {
        for (const [queueKey, queue] of publicQueues.entries()) {
            if (!queueKey.startsWith(`${gameKey}:`)) continue;
            const remaining = queue.filter(entry => {
                if (entry.socketId !== socket.id) return true;
                if (entry.timeout) clearTimeout(entry.timeout);
                return false;
            });
            if (remaining.length) publicQueues.set(queueKey, remaining);
            else publicQueues.delete(queueKey);
        }
        socket.emit('public_queueCancelled', { gameKey });
    });

    socket.on('omnitrix_searchAndVerifyUserUid', (requestedUidKey) => {
        if (!requestedUidKey) return;
        const cleanTargetUid = requestedUidKey.toString().trim().toUpperCase();
        let foundRealUserMatch = null; const dbUserKeysCollection = Object.keys(localUserDatabase);
        for (let i = 0; i < dbUserKeysCollection.length; i++) {
            const structuralProfileRecordNode = localUserDatabase[dbUserKeysCollection[i]];
            if (structuralProfileRecordNode && structuralProfileRecordNode.userUID) {
                const checkedRecordUidString = structuralProfileRecordNode.userUID.toString().trim().toUpperCase();
                if (checkedRecordUidString === cleanTargetUid) { foundRealUserMatch = { name: structuralProfileRecordNode.rawUsername.toString().trim(), uid: checkedRecordUidString }; break; }
            }
        }
        if (foundRealUserMatch && foundRealUserMatch.name) { socket.emit('omnitrix_searchUidResultSuccess', foundRealUserMatch); } 
        else { socket.emit('omnitrix_searchUidResultFailure', `UID Key இல்லவே இல்லை மச்சா! 🔍❌`); }
    });

    // --- GAME 1 PORTS ---
    socket.on('createNewRoomAction', ({ roomCode, username }) => {
        const accountName = getSocketAccountName(socket, username);
        if (!accountName) return socket.emit('roomAccessError', "Authentication required.");
        const cleanCode = normalizeRoomCode(roomCode);
        if (!cleanCode) return socket.emit('roomAccessError', "Room code must be 4-12 letters or numbers.");
        if (rooms && rooms[cleanCode] && rooms[cleanCode].players && rooms[cleanCode].players.length > 0) { return socket.emit('roomAccessError', `ரூம் ஏற்கனவே ஆன்லைன்ல லைவா ஓடிக்கிட்டு இருக்குடா! ❌`); }
        rooms[cleanCode] = { players: [], gameStarted: false, adminId: socket.id, drawings: {}, votes: {} };
        rooms[cleanCode].players.push({ id: socket.id, name: accountName, role: '', word: '', currentWins: 0, isActive: true });
        socket.join(cleanCode); socket.emit('roomAccessSuccess');
        io.to(cleanCode).emit('roomData', { players: rooms[cleanCode].players, adminId: rooms[cleanCode].adminId });
    });
    socket.on('joinExistingRoomAction', ({ roomCode, username }) => {
        const accountName = getSocketAccountName(socket, username);
        if (!accountName) return socket.emit('roomAccessError', "Authentication required.");
        const cleanCode = normalizeRoomCode(roomCode);
        if (!cleanCode) return socket.emit('roomAccessError', "Invalid room code.");
        const room = rooms[cleanCode]; if (!room) return socket.emit('roomAccessError', `Active room edhuvum illai! 🛑`);
        if (room.players.length >= 8) return socket.emit('roomAccessError', "This room is full.");
        room.players = room.players.filter(p => p.name.toLowerCase() !== accountName.toLowerCase() || p.isActive === true);
        room.players.push({ id: socket.id, name: accountName, role: '', word: '', currentWins: 0, isActive: true });
        socket.join(cleanCode); socket.emit('roomAccessSuccess');
        io.to(cleanCode).emit('roomData', { players: room.players, adminId: room.adminId });
    });
    socket.on('startGame', (roomCode) => {
        const cleanCode = normalizeRoomCode(roomCode);
        const room = cleanCode ? rooms[cleanCode] : null;
        if (!room || room.adminId !== socket.id) return;
        if (room.players.filter(p => p.isActive !== false).length < 3) {
            return socket.emit('roomAccessError', "Game 1 requires at least 3 players.");
        }
        executeGameLogicEngine(cleanCode);
    });
    socket.on('triggerPlayAgainAction', (roomCode) => { const cleanCode = roomCode.toString().trim().toUpperCase(); const room = rooms[cleanCode]; if (!room) return; room.gameStarted = false; room.drawings = {}; room.votes = {}; io.to(cleanCode).emit('reMatchInitiatedByAdmin'); executeGameLogicEngine(cleanCode); });
    socket.on('g1_kickPlayerCommand', ({ roomCode, targetPlayerId }) => { const cleanCode = roomCode.toString().trim().toUpperCase(); const room = rooms[cleanCode]; if (!room || room.adminId !== socket.id) return; io.to(targetPlayerId).emit('roomAccessError', "அட்மின் உன்னை இந்த ரூமை விட்டு கிக் பண்ணிட்டான்டா! 🛑🚪"); const kickedSocket = io.sockets.sockets.get(targetPlayerId); if (kickedSocket) kickedSocket.leave(cleanCode); room.players = room.players.filter(p => p.id !== targetPlayerId); io.to(cleanCode).emit('roomData', { players: room.players, adminId: room.adminId }); });
    socket.on('submitDrawing', ({ roomCode, drawingData }) => { const cleanCode = roomCode.toString().trim().toUpperCase(); const room = rooms[cleanCode]; if (!room) return; const player = room.players.find(p => p.id === socket.id); if (player) room.drawings[player.id] = { name: player.name, data: drawingData, role: player.role }; const requiredDrawersLobbyLimit = room.players.filter(p => (p.role.includes("Team Member") || p.role.includes("Spy")) && p.isActive !== false).length; if (Object.keys(room.drawings).length >= requiredDrawersLobbyLimit) { io.to(cleanCode).emit('startVotingPhase', { drawings: room.drawings }); } });
    socket.on('castVote', ({ roomCode, targetPlayerId }) => {
        const cleanCode = normalizeRoomCode(roomCode);
        const room = cleanCode ? rooms[cleanCode] : null;
        if (!room) return;
        if (!targetPlayerId || targetPlayerId === "null") return;
        const voter = room.players.find(p => p.id === socket.id);
        if (!voter || !voter.role.includes("Detective")) return;

        room.votes[socket.id] = targetPlayerId;
        const detectivesActiveVotersCount = room.players.filter(p => p.role.includes("Detective") && p.isActive !== false).length;
        if (Object.keys(room.votes).length < detectivesActiveVotersCount) return;

        const spy = room.players.find(p => p.role.includes("Spy"));
        const detectivesSelectedSpy = Object.values(room.votes).every(vote => vote === spy?.id);
        const finalMatchVerdictText = detectivesSelectedSpy
            ? "Detectives Guess is Correct! Team Wins! 🏆🎉"
            : "Spy Escaped Detection Securely! The Spy Wins Solo! 🕵️‍♂️🔥";
        const winningGroupIdentifier = detectivesSelectedSpy ? "Team_Group" : "Spy_Solo";

        room.players.forEach(p => {
            const dbUser = localUserDatabase[p.name.toString().trim().toLowerCase()];
            const winsWithTeam = winningGroupIdentifier === "Team_Group" && !p.role.includes("Spy");
            const winsAsSpy = winningGroupIdentifier === "Spy_Solo" && p.role.includes("Spy");
            if (dbUser && (winsWithTeam || winsAsSpy)) dbUser.matchWins = (dbUser.matchWins || 0) + 1;
            p.currentWins = dbUser ? dbUser.matchWins : 0;
        });
        commitActiveMemoryChangesToDiskStorage();

        const publicWinners = room.players
            .filter(p => winningGroupIdentifier === "Team_Group" ? !p.role.includes("Spy") : p.role.includes("Spy"))
            .map(p => p.name);
        recordPublicOutcome(room, 'game1', publicWinners);

        io.to(cleanCode).emit('gameOver', {
            result: finalMatchVerdictText,
            spyName: spy ? spy.name : "Unknown",
            scores: room.players.map(p => ({ name: p.name, totalWins: p.currentWins || 0 })),
            adminId: room.adminId
        });
    });

    // --- GAME 2 PORTS ---
    socket.on('tp_createNewRoom', ({ roomCode, username }) => {
        const accountName = getSocketAccountName(socket, username);
        if (!accountName) return socket.emit('tp_roomError', "Authentication required.");
        const cleanCode = normalizeRoomCode(roomCode);
        if (!cleanCode) return socket.emit('tp_roomError', "Room code must be 4-12 letters or numbers.");
        if (takkunuRooms && takkunuRooms[cleanCode] && takkunuRooms[cleanCode].players && takkunuRooms[cleanCode].players.length > 0) { return socket.emit('tp_roomError', `பஸ்ஸர் ரூம் கோடு ஏற்கனவே ஆன்லைன்ல லைவா ஓடுதுடா! ❌`); }
        let pureFreshPool = [...connectWordsData.categories].sort(() => 0.5 - Math.random());
        takkunuRooms[cleanCode] = { players: [], currentRound: 0, maxRounds: 10, adminId: socket.id, buzzerLockedBy: null, currentWordPair: null, wordsPool: pureFreshPool.slice(0, 10), roundTimeout: null };
        takkunuRooms[cleanCode].players.push({ id: socket.id, name: accountName, score: 0, isActive: true });
        socket.join(cleanCode); socket.emit('tp_roomSuccess');
        io.to(cleanCode).emit('tp_roomData', { players: takkunuRooms[cleanCode].players, adminId: takkunuRooms[cleanCode].adminId });
    });
    socket.on('tp_joinExistingRoom', ({ roomCode, username }) => {
        const accountName = getSocketAccountName(socket, username);
        if (!accountName) return socket.emit('tp_roomError', "Authentication required.");
        const cleanCode = normalizeRoomCode(roomCode);
        if (!cleanCode) return socket.emit('tp_roomError', "Invalid room code.");
        const room = takkunuRooms[cleanCode]; if (!room) return socket.emit('tp_roomError', `Active buzzer room edhuvum illai! 🛑`);
        if (room.players.length >= 10) return socket.emit('tp_roomError', "This room is full.");
        room.players = room.players.filter(p => p.name.toLowerCase() !== accountName.toLowerCase() || p.isActive === true);
        room.players.push({ id: socket.id, name: accountName, score: 0, isActive: true });
        socket.join(cleanCode); socket.emit('tp_roomSuccess');
        io.to(cleanCode).emit('tp_roomData', { players: room.players, adminId: room.adminId });
    });
    socket.on('tp_kickPlayerCommand', ({ roomCode, targetPlayerId }) => { const cleanCode = roomCode.toString().trim().toUpperCase(); const room = takkunuRooms[cleanCode]; if (!room || room.adminId !== socket.id) return; io.to(targetPlayerId).emit('tp_roomError', "அட்மின் உன்னை இந்த பஸ்ஸர் ரூமை விட்டு கிக் பண்ணிட்டான்டா! 🛑🚪"); const kickedSocket = io.sockets.sockets.get(targetPlayerId); if (kickedSocket) kickedSocket.leave(cleanCode); room.players = room.players.filter(p => p.id !== targetPlayerId); io.to(cleanCode).emit('tp_roomData', { players: room.players, adminId: room.adminId }); });
    function tp_startNextRoundEngine(roomCode) {
        const room = takkunuRooms[roomCode];
        if (!room) return;
        room.buzzerLockedBy = null;
        room.currentRound += 1;
        if (room.roundTimeout) clearTimeout(room.roundTimeout);
        if (room.currentRound > room.maxRounds) {
            const leaderboard = room.players.filter(p => p.isActive !== false).sort((a, b) => b.score - a.score);
            recordPublicOutcome(room, 'game2', leaderboard.length ? [leaderboard[0].name] : []);
            io.to(roomCode).emit('tp_gameFinished', { leaderboard });
            return;
        }
        room.currentWordPair = room.wordsPool[room.currentRound - 1];
        io.to(roomCode).emit('tp_nextRoundStarted', { round: room.currentRound, clues: room.currentWordPair.clues, type: room.currentWordPair.type });
        room.roundTimeout = setTimeout(() => {
            if (!room.buzzerLockedBy) {
                io.to(roomCode).emit('tp_roundTimeoutExpired', { actualAnswer: room.currentWordPair.answer, players: room.players });
                setTimeout(() => tp_startNextRoundEngine(roomCode), 4000);
            }
        }, 15000);
    }
    socket.on('tp_startMatchTrigger', (roomCode) => {
        const cleanCode = normalizeRoomCode(roomCode);
        const room = cleanCode ? takkunuRooms[cleanCode] : null;
        if (!room || room.adminId !== socket.id) return;
        if (room.players.filter(p => p.isActive !== false).length < 2) {
            return socket.emit('tp_roomError', "Game 2 requires at least 2 players.");
        }
        tp_startNextRoundEngine(cleanCode);
    });
    socket.on('tp_buzzerPressed', (roomCode) => { const cleanCode = roomCode.toString().trim().toUpperCase(); const room = takkunuRooms[cleanCode]; if (!room || room.buzzerLockedBy) return; if (room.roundTimeout) clearTimeout(room.roundTimeout); const player = room.players.find(p => p.id === socket.id); if (!player) return; room.buzzerLockedBy = socket.id; io.to(cleanCode).emit('tp_buzzerLockedEvent', { winnerId: socket.id, winnerName: player.name }); });
    socket.on('tp_submitAnswer', ({ roomCode, submittedAnswer }) => { const cleanCode = roomCode.toString().trim().toUpperCase(); const room = takkunuRooms[cleanCode]; if (!room || room.buzzerLockedBy !== socket.id) return; const player = room.players.find(p => p.id === socket.id); if (!player) return; let isCorrect = (submittedAnswer.toString().trim().toLowerCase() === room.currentWordPair.answer.toString().trim().toLowerCase()); if (isCorrect) player.score += 1; else player.score -= 1; io.to(cleanCode).emit('tp_roundOutcome', { playerName: player.name, isCorrect, actualAnswer: room.currentWordPair.answer, players: room.players }); setTimeout(() => { tp_startNextRoundEngine(cleanCode); }, 4000); });
    socket.on('tp_playAgainAction', (roomCode) => { const cleanCode = roomCode.toString().trim().toUpperCase(); const room = takkunuRooms[cleanCode]; if (!room) return; if (room.roundTimeout) clearTimeout(room.roundTimeout); room.currentRound = 0; room.buzzerLockedBy = null; let pureFreshPool = [...connectWordsData.categories].sort(() => 0.5 - Math.random()); room.wordsPool = pureFreshPool.slice(0, 10); room.players.forEach(p => p.score = 0); io.to(cleanCode).emit('tp_roomData', { players: room.players, adminId: room.adminId }); tp_startNextRoundEngine(cleanCode); });

    // --- GAME 3 PORTS ---
    socket.on('ny_createNewRoom', ({ roomCode, username }) => {
        const accountName = getSocketAccountName(socket, username);
        if (!accountName) return socket.emit('ny_roomError', "Authentication required.");
        const cleanCode = normalizeRoomCode(roomCode);
        if (!cleanCode) return socket.emit('ny_roomError', "Room code must be 4-12 letters or numbers.");
        if (nyRooms && nyRooms[cleanCode] && nyRooms[cleanCode].players && nyRooms[cleanCode].players.length > 0) { return socket.emit('ny_roomError', `மாயாவி ரூம் ஏற்கனவே ஆன்லைன்ல லைவா ஓடுதுடா மச்சா! ❌`); }
        nyRooms[cleanCode] = { players: [], gameStarted: false, adminId: socket.id, secretWordDisplay: '', secretWordValidList: [], questionsLog: [], revealedWinner: null, gameTimeout: null, usedSecretWordsHistory: [] };
        nyRooms[cleanCode].players.push({ id: socket.id, name: accountName, scoreWins: 0, isActive: true });
        socket.join(cleanCode); socket.emit('ny_roomSuccess');
        io.to(cleanCode).emit('ny_roomData', { players: nyRooms[cleanCode].players, adminId: nyRooms[cleanCode].adminId });
    });

    socket.on('ny_joinExistingRoom', ({ roomCode, username }) => {
        const accountName = getSocketAccountName(socket, username);
        if (!accountName) return socket.emit('ny_roomError', "Authentication required.");
        const cleanCode = normalizeRoomCode(roomCode);
        if (!cleanCode) return socket.emit('ny_roomError', "Invalid room code.");
        const room = nyRooms[cleanCode]; if (!room) return socket.emit('ny_roomError', `இந்த கோடுல மாயாவி ரூம் எதுவும் இப்போதைக்கு இல்லை மச்சா! 🛑`);
        if (room.players.length >= 8) return socket.emit('ny_roomError', "This room is full.");
        room.players = room.players.filter(p => p.name.toLowerCase() !== accountName.toLowerCase() || p.isActive === true);
        room.players.push({ id: socket.id, name: accountName, scoreWins: 0, isActive: true });
        socket.join(cleanCode); socket.emit('ny_roomSuccess');
        io.to(cleanCode).emit('ny_roomData', { players: room.players, adminId: room.adminId });
    });

    socket.on('ny_kickPlayerCommand', ({ roomCode, targetPlayerId }) => {
        const cleanCode = roomCode.toString().trim().toUpperCase(); const room = nyRooms[cleanCode]; if (!room || room.adminId !== socket.id) return;
        io.to(targetPlayerId).emit('ny_roomError', "அட்மின் உன்னை மாயாவி ரூமிலிருந்து கிக் பண்ணிட்டான்டா! 🛑🚪");
        const kickedSocket = io.sockets.sockets.get(targetPlayerId); if (kickedSocket) kickedSocket.leave(cleanCode);
        room.players = room.players.filter(p => p.id !== targetPlayerId);
        io.to(cleanCode).emit('ny_roomData', { players: room.players, adminId: room.adminId });
    });

    socket.on('ny_startMatchTrigger', (roomCode) => {
        const cleanCode = normalizeRoomCode(roomCode);
        const room = cleanCode ? nyRooms[cleanCode] : null;
        if (!room || room.adminId !== socket.id) return;
        if (room.players.filter(p => p.isActive !== false).length < 2) {
            return socket.emit('ny_roomError', "Game 3 requires at least 2 players.");
        }
        ny_runEngineInit(cleanCode);
    });

    socket.on('ny_submitClueQuestion', ({ roomCode, clueText }) => {
        const cleanCode = roomCode.toString().trim().toUpperCase(); const room = nyRooms[cleanCode]; if (!room || !clueText) return;
        if (socket.id !== room.activeTurnPlayerId) return socket.emit('ny_wrongGuessNotification', "டேய் வெயிட் பண்ணு மச்சா, இன்னும் உன் டர்ன் வரலடா! ⏳🛑");

        const player = room.players.find(p => p.id === socket.id); if (!player) return;
        const structuralQnNode = { qnId: "QID-" + Math.floor(Math.random() * 10000), senderId: socket.id, senderName: player.name, text: clueText, status: "PENDING" };
        room.questionsLog.push(structuralQnNode);
        io.to(cleanCode).emit('ny_questionsLogUpdated', { log: room.questionsLog });

        ny_switchToNextActiveInvestigatorTurn(cleanCode);
    });

    socket.on('ny_tickMatchApproval', ({ roomCode, qnId, statusOverride }) => {
        const cleanCode = roomCode.toString().trim().toUpperCase(); 
        const room = nyRooms[cleanCode]; if (!room || room.revealedWinner) return;
        
        const targetedQn = room.questionsLog.find(q => q.qnId === qnId); 
        if (!targetedQn || targetedQn.status !== "PENDING") return;
        
        if (statusOverride === "REJECTED") {
            targetedQn.status = "REJECTED";
        } else {
            targetedQn.status = "MATCHED"; 
        }
        
        io.to(cleanCode).emit('ny_questionsLogUpdated', { log: room.questionsLog });
    });

    socket.on('ny_submitFinalGuess', ({ roomCode, guessedWord }) => {
        const cleanCode = roomCode.toString().trim().toUpperCase(); 
        const room = nyRooms[cleanCode]; 
        
        if (!room || room.revealedWinner) return;
        const player = room.players.find(p => p.id === socket.id); if (!player) return;

        let cleanGuess = guessedWord.toString().trim().toUpperCase().replace(/\s+/g, ""); 
        let isCorrectMatch = false;

        if (room.secretWordValidList && room.secretWordValidList.length > 0) {
            isCorrectMatch = room.secretWordValidList.some(ans => {
                let cleanTargetAns = ans.toString().trim().toUpperCase().replace(/\s+/g, "");
                return (cleanTargetAns === cleanGuess || cleanTargetAns.includes(cleanGuess) || cleanGuess.includes(cleanTargetAns));
            });
        }

        if (isCorrectMatch) {
            if(room.gameTimeout) clearTimeout(room.gameTimeout);
            if(room.turnTimeout) clearTimeout(room.turnTimeout);
            room.revealedWinner = player.name;
            
            room.players.forEach(p => {
                const dbUser = localUserDatabase[p.name.toLowerCase().trim()];
                if (dbUser && !p.role.includes("Secret Target")) dbUser.matchWins += 1;
                p.currentWins = dbUser ? dbUser.matchWins : 0;
            });
            commitActiveMemoryChangesToDiskStorage();
            recordPublicOutcome(
                room,
                'game3',
                room.players.filter(p => !p.role.includes("Secret Target")).map(p => p.name)
            );
            io.to(cleanCode).emit('ny_matchOverFinished', { winner: room.revealedWinner, secretWord: room.secretWordDisplay, players: room.players });
        } else {
            socket.emit('ny_wrongGuessNotification', "தப்பான வார்த்தை மச்சா! நல்லா யோசிச்சு கண்டுபிடி! ❌");
        }
    });

    socket.on('ny_playAgainAction', (roomCode) => { const cleanCode = roomCode.toString().trim().toUpperCase(); const room = nyRooms[cleanCode]; if (!room) return; ny_runEngineInit(cleanCode); });

    // ================= 🌟 GAME 4 SOCKET INTERFACES: WORD CHAIN (ANTAKSHARI) =================
    socket.on('chain_createNewRoom', ({ roomCode, username }) => {
        const accountName = getSocketAccountName(socket, username);
        if (!accountName) return socket.emit('chain_roomErrorEvent', "Authentication required.");
        const cleanCode = normalizeRoomCode(roomCode);
        if (!cleanCode) return socket.emit('chain_roomErrorEvent', "Room code must be 4-12 letters or numbers.");
        if (chainRooms && chainRooms[cleanCode] && chainRooms[cleanCode].players && chainRooms[cleanCode].players.length > 0) {
            return socket.emit('chain_roomErrorEvent', "இந்த கோடுல வேர்ட் செயின் ரூம் ஏற்கனவே லைவ்ல ஓடுது மச்சா! ❌");
        }
        
        const categoriesListPool = ["SONGS", "MOVIES", "FRUITS", "FOODS"];
        const autoSelectedCategory = categoriesListPool[Math.floor(Math.random() * categoriesListPool.length)];

        chainRooms[cleanCode] = {
            players: [],
            gameStarted: false,
            adminId: socket.id,
            selectedCategory: autoSelectedCategory,
            usedWordsHistory: [],
            lastRequiredLetter: "",
            currentTurnIndex: -1,
            activeTurnPlayerId: null,
            matchEnded: false,
            turnTimeout: null
        };

        chainRooms[cleanCode].players.push({ id: socket.id, name: accountName, isAlive: true, isActive: true });
        socket.join(cleanCode);
        socket.emit('chain_roomSuccessEvent');
        io.to(cleanCode).emit('chain_roomDataEvent', { players: chainRooms[cleanCode].players, adminId: chainRooms[cleanCode].adminId, category: autoSelectedCategory });
    });

    socket.on('chain_joinExistingRoom', ({ roomCode, username }) => {
        const accountName = getSocketAccountName(socket, username);
        if (!accountName) return socket.emit('chain_roomErrorEvent', "Authentication required.");
        const cleanCode = normalizeRoomCode(roomCode);
        if (!cleanCode) return socket.emit('chain_roomErrorEvent', "Invalid room code.");
        const room = chainRooms[cleanCode];
        if (!room) return socket.emit('chain_roomErrorEvent', "இந்த கோடுல வேர்ட் செயின் ரூம் எதுவும் இப்போதைக்கு இல்லை மச்சா! 🛑");
        if (room.gameStarted) return socket.emit('chain_roomErrorEvent', "கேம் ஏற்கனவே ஸ்டார்ட் ஆகிடுச்சுடா, அடுத்த மேட்ச் வெயிட் பண்ணு மச்சா! ⏳");
        if (room.players.length >= 8) return socket.emit('chain_roomErrorEvent', "This room is full.");

        room.players = room.players.filter(p => p.name.toLowerCase() !== accountName.toLowerCase());
        room.players.push({ id: socket.id, name: accountName, isAlive: true, isActive: true });
        
        socket.join(cleanCode);
        socket.emit('chain_roomSuccessEvent');
        io.to(cleanCode).emit('chain_roomDataEvent', { players: room.players, adminId: room.adminId, category: room.selectedCategory });
    });

    socket.on('chain_startMatchTrigger', (roomCode) => {
        const cleanCode = normalizeRoomCode(roomCode);
        const room = cleanCode ? chainRooms[cleanCode] : null;
        if (!room || room.adminId !== socket.id) return;
        if (room.players.filter(p => p.isActive).length < 2) {
            return socket.emit('chain_roomErrorEvent', "Game 4 requires at least 2 players.");
        }

        room.gameStarted = true;
        room.matchEnded = false;
        room.usedWordsHistory = [];
        room.lastRequiredLetter = "";

        let activePack = room.players.filter(p => p.isActive);
        room.players = activePack.map(p => ({ id: p.id, name: p.name, isAlive: true, isActive: true }));

        io.to(cleanCode).emit('chain_matchStartedBroadcast', { category: room.selectedCategory, players: room.players });
        chain_startNextPlayerTurnEngine(cleanCode);
    });

    socket.on('chain_submitWordPayload', async ({ roomCode, submittedWord }) => {
        const cleanCode = roomCode.toString().trim().toUpperCase();
        const room = chainRooms[cleanCode];
        if (!room || room.matchEnded) return;

        if (socket.id !== room.activeTurnPlayerId) {
            return socket.emit('chain_wrongNotification', "வெயிட் பண்ணு மச்சா, இன்னும் உன் டர்ன் வரலடா! ⏳🛑");
        }

        const inputWordClean = submittedWord.toString().trim().toUpperCase();
        const activePlayerNode = room.players.find(p => p.id === socket.id);

        if (!inputWordClean) return;

        // 1. Verify if word was already spoken previously
        if (room.usedWordsHistory.includes(inputWordClean)) {
            if (room.turnTimeout) clearTimeout(room.turnTimeout);
            activePlayerNode.isAlive = false;
            io.to(cleanCode).emit('chain_playerEliminatedEvent', { playerName: activePlayerNode.name, reason: `ஏற்கனவே சொன்ன வார்த்தை மச்சா! [${inputWordClean}] ❌` });
            chain_startNextPlayerTurnEngine(cleanCode);
            return;
        }

        // 2. Validate structural letter alignment rule mapping
        if (room.lastRequiredLetter && !inputWordClean.startsWith(room.lastRequiredLetter)) {
            if (room.turnTimeout) clearTimeout(room.turnTimeout);
            activePlayerNode.isAlive = false;
            io.to(cleanCode).emit('chain_playerEliminatedEvent', { playerName: activePlayerNode.name, reason: `'${room.lastRequiredLetter}' என்ற எழுத்தில் தொடங்கவில்லை மச்சா! ❌` });
            chain_startNextPlayerTurnEngine(cleanCode);
            return;
        }

        // 3. 📡 CALLING THE TRUE LIVE CLOUD GROQ LLM VALIDATION INTERCEPTOR 🧠 [cite: ]
        const aiVerification = await aiVerifyWordCategoryMatchMatrix(inputWordClean, room.selectedCategory);
        if (aiVerification.unavailable) {
            io.to(cleanCode).emit('chain_wordRejectedEvent', {
                playerName: activePlayerNode.name,
                reason: "AI validation is temporarily unavailable. The turn was not eliminated."
            });
            chain_startNextPlayerTurnEngine(cleanCode);
            return;
        }
        if (!aiVerification.valid) {
            if (room.turnTimeout) clearTimeout(room.turnTimeout);
            activePlayerNode.isAlive = false;
            io.to(cleanCode).emit('chain_playerEliminatedEvent', { playerName: activePlayerNode.name, reason: `இது தகுதியான [${room.selectedCategory}] வார்த்தை இல்லை என AI நிராகரித்துவிட்டது! 🤖❌` });
            chain_startNextPlayerTurnEngine(cleanCode);
            return;
        }

        if (room.turnTimeout) clearTimeout(room.turnTimeout);
        room.usedWordsHistory.push(inputWordClean);
        
        room.lastRequiredLetter = inputWordClean.charAt(inputWordClean.length - 1).toUpperCase();

        io.to(cleanCode).emit('chain_wordAcceptedBroadcast', {
            playerName: activePlayerNode.name,
            word: inputWordClean,
            nextLetter: room.lastRequiredLetter
        });

        chain_startNextPlayerTurnEngine(cleanCode);
    });

    socket.on('chain_playAgainAction', (roomCode) => {
        const cleanCode = roomCode.toString().trim().toUpperCase();
        const room = chainRooms[cleanCode];
        if (!room || room.adminId !== socket.id) return;

        const categoriesListPool = ["SONGS", "MOVIES", "FRUITS", "FOODS"];
        room.selectedCategory = categoriesListPool[Math.floor(Math.random() * categoriesListPool.length)];
        room.gameStarted = false;
        room.matchEnded = false;
        room.players.forEach(p => p.isAlive = true);

        io.to(cleanCode).emit('chain_roomDataEvent', { players: room.players, adminId: room.adminId, category: room.selectedCategory });
    });

    // ================= GLOBAL CONNECTION CLOSURE PIPELINES =================
    socket.on('disconnect', () => {
        for (const [queueKey, queue] of publicQueues.entries()) {
            const remaining = queue.filter(entry => {
                if (entry.socketId !== socket.id) return true;
                if (entry.timeout) clearTimeout(entry.timeout);
                return false;
            });
            if (remaining.length) publicQueues.set(queueKey, remaining);
            else publicQueues.delete(queueKey);
        }
        Object.keys(rooms).forEach(c => { const r = rooms[c]; if (r && r.players) { let p = r.players.find(pl => pl.id === socket.id); if (p) { p.isActive = false; setTimeout(() => { if (rooms && rooms[c] && rooms[c].players) { let freshCheckPlayer = rooms[c].players.find(pl => pl.id === socket.id); if (freshCheckPlayer && freshCheckPlayer.isActive === false) { rooms[c].players = rooms[c].players.filter(pl => pl.id !== socket.id); if (rooms[c].players.length === 0) delete rooms[c]; else io.to(c).emit('roomData', { players: rooms[c].players, adminId: rooms[c].adminId }); } } }, 15000); } } });
        Object.keys(takkunuRooms).forEach(code => { const r = takkunuRooms[code]; if (r && r.players) { r.players = r.players.filter(p => p.id !== socket.id); if (r.players.length === 0) { if (r.roundTimeout) clearTimeout(r.roundTimeout); delete takkunuRooms[code]; } else { if (r.adminId === socket.id) r.adminId = r.players[0].id; io.to(code).emit('tp_roomData', { players: r.players, adminId: r.adminId }); } } });
        Object.keys(nyRooms).forEach(c => { const r = nyRooms[c]; if (r && r.players) { r.players = r.players.filter(p => p.id !== socket.id); if (r.players.length === 0) { if(r.gameTimeout) clearTimeout(r.gameTimeout); if(r.turnTimeout) clearTimeout(r.turnTimeout); delete nyRooms[c]; } else { if (r.adminId === socket.id) r.adminId = r.players[0].id; io.to(c).emit('ny_roomData', { players: r.players, adminId: r.adminId }); } } });
        Object.keys(chainRooms).forEach(c => { const r = chainRooms[c]; if (r && r.players) { r.players = r.players.filter(p => p.id !== socket.id); if (r.players.length === 0) { if (r.turnTimeout) clearTimeout(r.turnTimeout); delete chainRooms[c]; } else { if (r.adminId === socket.id) r.adminId = r.players[0].id; io.to(c).emit('chain_roomDataEvent', { players: r.players, adminId: r.adminId, category: r.selectedCategory }); } } });
    });
});

async function startServer() {
    if (pgPool) {
        await ensureSchema(pgPool);
        console.log('PostgreSQL schema synchronized.');
    }
    server.listen(process.env.PORT || 3000, () => {
        console.log(`Secure Standalone Cloud Portal running on port ${process.env.PORT || 3000}! 🚀`);
    });
}

startServer().catch(error => {
    console.error(`Server startup failed: ${error.message}`);
    process.exit(1);
});