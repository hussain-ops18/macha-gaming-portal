const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const fs = require('fs');
const bcrypt = require('bcryptjs');

const app = express(); 
const server = http.createServer(app);

const io = new Server(server, {
    pingTimeout: 30000,   
    pingInterval: 10000,  
    cors: { origin: "*" }
});

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static('public'));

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

// ================= AUTHENTICATION APIS =================
app.post('/api/signup', async (req, res) => {
    try {
        const { username, password } = req.body;
        const normalizedUser = username.trim().toLowerCase();
        if (localUserDatabase[normalizedUser]) return res.status(400).json({ error: "Intha peerla aal ikukaanga macha!" });
        const hashedPassword = await bcrypt.hash(password, 10);
        const generatedUid = "UID-" + Math.floor(1000 + Math.random() * 9000);
        
        localUserDatabase[normalizedUser] = { rawUsername: username.trim(), passwordHash: hashedPassword, matchWins: 0, userUID: generatedUid };
        commitActiveMemoryChangesToDiskStorage();
        res.json({ success: true, username: localUserDatabase[normalizedUser].rawUsername, wins: 0, uid: generatedUid });
    } catch (err) { res.status(500).json({ error: "Signup error!" }); }
});

app.post('/api/login', async (req, res) => {
    try {
        const { username, password } = req.body;
        const normalizedUser = username.trim().toLowerCase();
        const userRecord = localUserDatabase[normalizedUser];
        if (!userRecord) return res.status(400).json({ error: "Intha user-e illaye macha!" });
        const isMatch = await bcrypt.compare(password, userRecord.passwordHash);
        if (!isMatch) return res.status(400).json({ error: "Password thappu! ❌" });
        res.json({ success: true, username: userRecord.rawUsername, wins: userRecord.matchWins, uid: userRecord.userUID });
    } catch (err) { res.status(500).json({ error: "Login error!" }); }
});

function shuffleArray(arr) {
    let cloned = [...arr];
    for (let i = cloned.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [cloned[i], cloned[j]] = [cloned[j], cloned[i]];
    }
    return cloned;
}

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

    // ⚡ FIXED TRAIT MAP LOCK
    const globalFixedQuestionsPool = [
        "இது உயிருள்ள ஒன்றா? ❓",
        "இதால தானா ஓடவோ அல்லது நடந்து போகவோ முடியுமா? ❓",
        "இது நிஜ உலகத்துல தினமும் சாப்பாடு அல்லது தண்ணி சாப்பிடுமா? ❓",
        "இது நிலத்தில் வாழுமா அல்லது நிலத்தில் நிலையா இருக்குற ஒரு பொருளா? ❓"
    ];

    // ⚡ 80+ SPECIFIC CATEGORY MASTER DICTIONARY
    const secretNyBank = [
        // 🎬 ACTORS
        { answerDisplay: "VIRAT KOHLI (விராட் கோலி)", validAnswers: ["VIRAT KOHLI", "VIRAT", "KOHLI", "விராட் கோலி", "கோலி", "விராட்", "VIRATKOHLI", "VIRAAT"] },
        { answerDisplay: "VIJAY (தளபதி விஜய்)", validAnswers: ["VIJAY", "THALAPATHY", "தளபதி", "விஜய்", "JOSEPH VIJAY", "VIJAI", "THALAPATHI"] },
        { answerDisplay: "AJITH KUMAR (தல அஜித்குமார்)", validAnswers: ["AJITH", "AK", "AJITH KUMAR", "தல", "அஜித்", "THALA", "AJEETH"] },
        { answerDisplay: "RAJNIKANTH (சூப்பர்ஸ்டார் ரஜினி)", validAnswers: ["RAJNIKANTH", "SUPERSTAR", "ரஜினி", "ரஜினிகாந்த்", "THALAIVAR", "RAJSINI", "RAJNIKANT"] },
        { answerDisplay: "KAMAL HAASAN (உலகநாயகன் கமல்)", validAnswers: ["KAMAL", "KAMAL HAASAN", "கமல்", "கமல்ஹாசன்", "ULAGANAYAGAN", "KAMALHASAN", "KH"] },
        { answerDisplay: "SURIYA (நடிகர் சூர்யா)", validAnswers: ["SURIYA", "SURYA", "சூர்யா", "ரோலக்ஸ்", "ROLEX", "SOORIYA", "SOORYA"] },
        { answerDisplay: "DHANUSH (நடிகர் தனுஷ்)", validAnswers: ["DHANUSH", "தனுஷ்", "D", "ASURAN", "DANUSH"] },
        
        // 🎮 GAMES
        { answerDisplay: "FREE FIRE (ஃப்ரீ ஃபையர்)", validAnswers: ["FREE FIRE", "FF", "FREEFIRE", "ஃப்ரீ ஃபையர்", "பிரீ பயர்", "FREE FIRE MAX", "FREEFIREMAX", "PIRI PYAR"] },
        { answerDisplay: "BGMI (பப்ஜி / பிஜிஎம்ஐ)", validAnswers: ["BGMI", "PUBG", "BATTLEGROUNDS", "பப்ஜி", "பிஜிஎம்ஐ", "PABJI", "PUBG MOBILE"] },
        { answerDisplay: "CHESS (சதுரங்கம்)", validAnswers: ["CHESS", "சதுரங்கம்", "செஸ்", "செஸ் விளையாட்டு", "CHESS BOARD", "SATHURANGAM", "SEZ"] },
        { answerDisplay: "FOOTBALL (கால்பந்து)", validAnswers: ["FOOTBALL", "SOCCER", "கால்பந்து", "RONALDO", "MESSI", "FOOT BAL", "KAALPANTHU"] },
        { answerDisplay: "CRICKET (கிரிக்கெட்)", validAnswers: ["CRICKET", "கிரிக்கெட்", "DHONI", "KIRIKET", "CRICKT"] },
        { answerDisplay: "LUDO (லுடோ விளையாட்டு)", validAnswers: ["LUDO", "லுடோ", "தாயக்கட்டம்", "THAYAKATTAM", "LOODO"] },
        { answerDisplay: "CARROM (கேரம் போர்டு)", validAnswers: ["CARROM", "கேரம்", "CARROM BOARD", "KERAM", "CAEROM"] },
        
        // 🎬 MOVIES
        { answerDisplay: "GHILLI (கில்லி படம்)", validAnswers: ["GHILLI", "GILLI", "கில்லி", "GHILI", "GILI"] },
        { answerDisplay: "BAAHUBALI (பாகுபலி)", validAnswers: ["BAAHUBALI", "BAHUBALI", "பாகுபலி", "BAAHUBALEE", "BAGUBALI"] },
        { answerDisplay: "VIKRAM (விக்ரம் படம்)", validAnswers: ["VIKRAM", "விக்ரம்", "WIKRAM", "VIKRAM MOVIE"] },
        { answerDisplay: "LEO (லியோ படம்)", validAnswers: ["LEO", "லியோ", "LEYO", "LEO MOVIE"] },
        { answerDisplay: "JAILER (ஜெயிலர் படம்)", validAnswers: ["JAILER", "ஜெயிலர்", "JAILOR", "JAYLER"] },
        { answerDisplay: "MANJUMMEL BOYS (மஞ்சும்மல் பாய்ஸ்)", validAnswers: ["MANJUMMEL BOYS", "MANJUMMEL", "மஞ்சும்மல் பாய்ஸ்", "MANJUMAL BOYS", "MANJUMMELBOYS"] },
        
        // 🍔 FOODS & DRINKS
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
        
        // 🍎 FRUITS
        { answerDisplay: "APPLE (ஆப்பிள் பழம்)", validAnswers: ["APPLE", "ஆப்பிள்", "AAPLE", "AUPLE", "AAPPIL"] },
        { answerDisplay: "BANANA (வாழைப்பழம்)", validAnswers: ["BANANA", "வாழைப்பழம்", "வாழை", "VALAIPAZHAM", "VALAPALAM", "VALAI"] },
        { answerDisplay: "MANGO (மாம்பழம்)", validAnswers: ["MANGO", "மாம்பழம்", "மாங்காய்", "MAAMPAZHAM", "MAMPALAM", "MAANGAI"] },
        { answerDisplay: "ORANGE (ஆரஞ்சு பழம்)", validAnswers: ["ORANGE", "ஆரஞ்சு", "ORANJU", "AARANJU"] },
        { answerDisplay: "WATERMELON (தர்பூசணி)", validAnswers: ["WATERMELON", "தர்பூசணி", "தர்பூசனி", "THARPOOSANI", "DARPOOSANI", "WATER MELON"] },
        { answerDisplay: "JACKFRUIT (பலாப்பழம்)", validAnswers: ["JACKFRUIT", "பலாப்பழம்", "பலா", "PALAAPAZHAM", "PALAPALAM", "PALAA"] },
        
        // 📱 PRODUCTS & GADGETS
        { answerDisplay: "ROYAL ENFIELD (புலெட் / ராயல் என்பீல்ட்)", validAnswers: ["ROYAL ENFIELD", "BULLET", "RE", "புலெட்", "ராயல் என்பீல்ட்", "பைக்", "ROYALENFIELD", "BIKE", "ROIYAL", "POLET"] },
        { answerDisplay: "OPPO (ஒப்போ மொபைல்)", validAnswers: ["OPPO", "ஒப்போ", "OPPO PHONE", "OPO"] },
        { answerDisplay: "VIVO (விவோ மொபைல்)", validAnswers: ["VIVO", "விவோ", "VIVO PHONE", "WIWO"] },
        { answerDisplay: "IPHONE (ஐபோன் / ஆப்பிள் போன்)", validAnswers: ["IPHONE", "APPLE PHONE", "ஐபோன்", "AIPL PHONE", "EYEPHONE"] },
        { answerDisplay: "CAR (கார் / மகிழுந்து)", validAnswers: ["CAR", "கார்", "VEHICLE", "KAAR"] },
        { answerDisplay: "BICYCLE (சைக்கிள் / மிதிவண்டி)", validAnswers: ["BICYCLE", "CYCLE", "சைக்கிள்", "மிதிவண்டி", "SAIKIL", "MITHIVANDI"] },
        { answerDisplay: "GOLD (தங்கம்)", validAnswers: ["GOLD", "தங்கம்", "JEWELRY", "THANGAM", "GOLDU"] },
        { answerDisplay: "WATCH (கடிகாரம் / வாட்ச்)", validAnswers: ["WATCH", "SMARTWATCH", "கடிகாரம்", "வாட்ச்", "TIME", "VAATCH", "KADIGARAM"] },
        { answerDisplay: "PEN (பேனா)", validAnswers: ["PEN", "பேனா", "PENCIL", "பெンசில்", "PAENA", "PAENAA", "PENSIL"] },
        { answerDisplay: "SHOES (காலணி / ஷூ)", validAnswers: ["SHOES", "SHOE", "ஷூ", "காலணி", "SNEAKERS", "SHOO", "KAALANI"] },
        
        // 📺 APPLIANCES
        { answerDisplay: "LAPTOP (கணினி / லேப்டாப்)", validAnswers: ["LAPTOP", "COMPUTER", "லேப்டாப்", "கணினி", "TUF", "ASUS", "PC", "KANINI", "LABTOP"] },
        { answerDisplay: "TELEVISION (டிவி / தொலைக்காட்சி)", validAnswers: ["TELEVISION", "TV", "டிவி", "தொலைக்காட்சி", "TEEVI", "THOLAIKAATCHI"] },
        { answerDisplay: "FAN (மின்விசிறி / ஃபேன்)", validAnswers: ["FAN", "மின்விசிறி", "ஃபேன்", "PAEN", "MINVISIRI"] },
        { answerDisplay: "REFRIGERATOR (ஃப்ர்ட்ஜ்)", validAnswers: ["FRIDGE", "REFRIGERATOR", "ஃப்ர்ட்ஜ்", "PIRIDGE", "FIRIDGE", "FIRIJ"] },
        { answerDisplay: "WASHING MACHINE (வாஷிங் மெஷின்)", validAnswers: ["WASHING MACHINE", "வாஷிங் மெஷின்", "WASHING", "VAASHING MECHINE"] },
        { answerDisplay: "AIR CONDITIONER (ஏசி)", validAnswers: ["AC", "AIR CONDITIONER", "ஏசி", "AYSEE", "AIRCONDITIONER"] },
        
        // 🦁 ANIMALS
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
        
        // 🛋️ THINGS (General Objects)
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

    // 🧼 NEW PURE DEEP-MEMORY OBJECT BREAK DESTRUCTURING
    let activePack = room.players.filter(p => p.isActive !== false);
    
    // 🧬 THE FIX: Break references completely to ensure 100% dynamic randomization!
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
            io.to(cleanCode).emit('ny_matchOverExpired', { winner: room.revealedWinner, secretWord: room.secretWordDisplay, players: room.players });
        }
    }, 240000);
}

// ================= MULTIPLAYER SOCKET NETWORK LOGIC MATRIX =================
io.on('connection', (socket) => {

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
        const cleanCode = roomCode.toString().trim().toUpperCase();
        if (rooms && rooms[cleanCode] && rooms[cleanCode].players && rooms[cleanCode].players.length > 0) { return socket.emit('roomAccessError', `ரூம் ஏற்கனவே ஆன்லைன்ல லைவா ஓடிக்கிட்டு இருக்குடா! ❌`); }
        rooms[cleanCode] = { players: [], gameStarted: false, adminId: socket.id, drawings: {}, votes: {} };
        rooms[cleanCode].players.push({ id: socket.id, name: username, role: '', word: '', currentWins: 0, isActive: true });
        socket.join(cleanCode); socket.emit('roomAccessSuccess');
        io.to(cleanCode).emit('roomData', { players: rooms[cleanCode].players, adminId: rooms[cleanCode].adminId });
    });
    socket.on('joinExistingRoomAction', ({ roomCode, username }) => {
        const cleanCode = roomCode.toString().trim().toUpperCase();
        const room = rooms[cleanCode]; if (!room) return socket.emit('roomAccessError', `Active room edhuvum illai! 🛑`);
        room.players = room.players.filter(p => p.name.toLowerCase() !== username.toLowerCase() || p.isActive === true);
        room.players.push({ id: socket.id, name: username, role: '', word: '', currentWins: 0, isActive: true });
        socket.join(cleanCode); socket.emit('roomAccessSuccess');
        io.to(cleanCode).emit('roomData', { players: room.players, adminId: room.adminId });
    });
    socket.on('startGame', (roomCode) => { const cleanCode = roomCode.toString().trim().toUpperCase(); const room = rooms[cleanCode]; if (!room) return; executeGameLogicEngine(cleanCode); });
    socket.on('triggerPlayAgainAction', (roomCode) => { const cleanCode = roomCode.toString().trim().toUpperCase(); const room = rooms[cleanCode]; if (!room) return; room.gameStarted = false; room.drawings = {}; room.votes = {}; io.to(cleanCode).emit('reMatchInitiatedByAdmin'); executeGameLogicEngine(cleanCode); });
    socket.on('g1_kickPlayerCommand', ({ roomCode, targetPlayerId }) => { const cleanCode = roomCode.toString().trim().toUpperCase(); const room = rooms[cleanCode]; if (!room || room.adminId !== socket.id) return; io.to(targetPlayerId).emit('roomAccessError', "அட்மின் உன்னை இந்த ரூமை விட்டு கிக் பண்ணிட்டான்டா! 🛑🚪"); const kickedSocket = io.sockets.sockets.get(targetPlayerId); if (kickedSocket) kickedSocket.leave(cleanCode); room.players = room.players.filter(p => p.id !== targetPlayerId); io.to(cleanCode).emit('roomData', { players: room.players, adminId: room.adminId }); });
    socket.on('submitDrawing', ({ roomCode, drawingData }) => { const cleanCode = roomCode.toString().trim().toUpperCase(); const room = rooms[cleanCode]; if (!room) return; const player = room.players.find(p => p.id === socket.id); if (player) room.drawings[player.id] = { name: player.name, data: drawingData, role: player.role }; const requiredDrawersLobbyLimit = room.players.filter(p => (p.role.includes("Team Member") || p.role.includes("Spy")) && p.isActive !== false).length; if (Object.keys(room.drawings).length >= requiredDrawersLobbyLimit) { io.to(cleanCode).emit('startVotingPhase', { drawings: room.drawings }); } });
    socket.on('castVote', ({ roomCode, targetPlayerId }) => { const cleanCode = roomCode.toString().trim().toUpperCase(); const room = rooms[cleanCode]; if (!room) return; if (!targetPlayerId || targetPlayerId === "null" || targetPlayerId === undefined) return; room.votes[socket.id] = targetPlayerId; const detectivesActiveVotersCount = room.players.filter(p => p.role.includes("Detective") && p.isActive !== false).length; if (Object.keys(room.votes).length >= detectivesActiveVotersCount) { const spyObjectTargetProfileNode = room.players.find(p => p.role.includes("Spy")); let isSpyIdentifiedAndBlocked = true; const detectiveVotesValuesCollection = Object.values(room.votes); for (let v = 0; v < detectiveVotesValuesCollection.length; v++) { if (spyObjectTargetProfileNode && detectiveVotesValuesCollection[v] !== spyObjectTargetProfileNode.id) { isSpyIdentifiedAndBlocked = false; break; } } let finalMatchVerdictText = isSpyIdentifiedAndBlocked ? "Detectives Guess is Correct! Team Wins! 🏆🎉" : "Spy Escaped Detection Securely! The Spy Wins Solo! 🕵️‍♂️🔥"; let winningGroupIdentifier = isSpyIdentifiedAndBlocked ? "Team_Group" : "Spy_Solo"; room.players.forEach(p => { const searchStringKey = p.name.toString().trim().toLowerCase(); const dbUser = localUserDatabase[searchStringKey]; if (dbUser) { if (winningGroupIdentifier === "Team_Group" && !p.role.includes("Spy")) { dbUser.matchWins = (dbUser.matchWins || 0) + 1; } else if (winningGroupIdentifier === "Spy_Solo" && p.role.includes("Spy")) { dbUser.matchWins = (dbUser.matchWins || 0) + 1; } p.currentWins = dbUser.matchWins; } else { p.currentWins = 0; } }); commitActiveMemoryChangesToDiskStorage(); io.to(cleanCode).emit('gameOver', { result: finalMatchVerdictText, spyName: spyObjectTargetProfileNode ? spyObjectTargetProfileNode.name : "Unknown", scores: room.players.map(p => ({ name: p.name, totalWins: p.currentWins || 0 })), adminId: room.adminId }); } });

    // --- GAME 2 PORTS ---
    socket.on('tp_createNewRoom', ({ roomCode, username }) => {
        const cleanCode = roomCode.toString().trim().toUpperCase();
        if (takkunuRooms && takkunuRooms[cleanCode] && takkunuRooms[cleanCode].players && takkunuRooms[cleanCode].players.length > 0) { return socket.emit('tp_roomError', `பஸ்ஸர் ரூம் கோடு ஏற்கனவே ஆன்லைன்ல லைவா ஓடுதுடா! ❌`); }
        let pureFreshPool = [...connectWordsData.categories].sort(() => 0.5 - Math.random());
        takkunuRooms[cleanCode] = { players: [], currentRound: 0, maxRounds: 10, adminId: socket.id, buzzerLockedBy: null, currentWordPair: null, wordsPool: pureFreshPool.slice(0, 10), roundTimeout: null };
        takkunuRooms[cleanCode].players.push({ id: socket.id, name: username, score: 0, isActive: true });
        socket.join(cleanCode); socket.emit('tp_roomSuccess');
        io.to(cleanCode).emit('tp_roomData', { players: takkunuRooms[cleanCode].players, adminId: takkunuRooms[cleanCode].adminId });
    });
    socket.on('tp_joinExistingRoom', ({ roomCode, username }) => {
        const cleanCode = roomCode.toString().trim().toUpperCase();
        const room = takkunuRooms[cleanCode]; if (!room) return socket.emit('tp_roomError', `Active buzzer room edhuvum illai! 🛑`);
        room.players = room.players.filter(p => p.name.toLowerCase() !== username.toLowerCase() || p.isActive === true);
        room.players.push({ id: socket.id, name: username, score: 0, isActive: true });
        socket.join(cleanCode); socket.emit('tp_roomSuccess');
        io.to(cleanCode).emit('tp_roomData', { players: room.players, adminId: room.adminId });
    });
    socket.on('tp_kickPlayerCommand', ({ roomCode, targetPlayerId }) => { const cleanCode = roomCode.toString().trim().toUpperCase(); const room = takkunuRooms[cleanCode]; if (!room || room.adminId !== socket.id) return; io.to(targetPlayerId).emit('tp_roomError', "அட்மின் உன்னை இந்த பஸ்ஸர் ரூமை விட்டு கிக் பண்ணிட்டான்டா! 🛑🚪"); const kickedSocket = io.sockets.sockets.get(targetPlayerId); if (kickedSocket) kickedSocket.leave(cleanCode); room.players = room.players.filter(p => p.id !== targetPlayerId); io.to(cleanCode).emit('tp_roomData', { players: room.players, adminId: room.adminId }); });
    function tp_startNextRoundEngine(roomCode) { const room = takkunuRooms[cleanCode]; if (!room) return; room.buzzerLockedBy = null; room.currentRound += 1; if (room.roundTimeout) clearTimeout(room.roundTimeout); if (room.currentRound > room.maxRounds) { io.to(roomCode).emit('tp_gameFinished', { leaderboard: room.players.filter(p => p.isActive !== false).sort((a,b) => b.score - a.score) }); return; } room.currentWordPair = room.wordsPool[room.currentRound - 1]; io.to(roomCode).emit('tp_nextRoundStarted', { round: room.currentRound, clues: room.currentWordPair.clues, type: room.currentWordPair.type }); room.roundTimeout = setTimeout(() => { if (!room.buzzerLockedBy) { io.to(roomCode).emit('tp_roundTimeoutExpired', { actualAnswer: room.currentWordPair.answer, players: room.players }); setTimeout(() => { tp_startNextRoundEngine(cleanCode); }, 4000); } }, 15000); }
    socket.on('tp_startMatchTrigger', (roomCode) => { const cleanCode = roomCode.toString().trim().toUpperCase(); const room = takkunuRooms[cleanCode]; if (!room) return; tp_startNextRoundEngine(cleanCode); });
    socket.on('tp_buzzerPressed', (roomCode) => { const cleanCode = roomCode.toString().trim().toUpperCase(); const room = takkunuRooms[cleanCode]; if (!room || r.buzzerLockedBy) return; if (room.roundTimeout) clearTimeout(room.roundTimeout); const player = room.players.find(p => p.id === socket.id); if (!player) return; room.buzzerLockedBy = socket.id; io.to(cleanCode).emit('tp_buzzerLockedEvent', { winnerId: socket.id, winnerName: player.name }); });
    socket.on('tp_submitAnswer', ({ roomCode, submittedAnswer }) => { const cleanCode = roomCode.toString().trim().toUpperCase(); const room = takkunuRooms[cleanCode]; if (!room || room.buzzerLockedBy !== socket.id) return; const player = room.players.find(p => p.id === socket.id); if (!player) return; let isCorrect = (submittedAnswer.toString().trim().toLowerCase() === room.currentWordPair.answer.toString().trim().toLowerCase()); if (isCorrect) player.score += 1; else player.score -= 1; io.to(cleanCode).emit('tp_roundOutcome', { playerName: player.name, isCorrect, actualAnswer: room.currentWordPair.answer, players: room.players }); setTimeout(() => { tp_startNextRoundEngine(cleanCode); }, 4000); });
    socket.on('tp_playAgainAction', (roomCode) => { const cleanCode = roomCode.toString().trim().toUpperCase(); const room = takkunuRooms[cleanCode]; if (!room) return; if (room.roundTimeout) clearTimeout(room.roundTimeout); room.currentRound = 0; room.buzzerLockedBy = null; let pureFreshPool = [...connectWordsData.categories].sort(() => 0.5 - Math.random()); room.wordsPool = pureFreshPool.slice(0, 10); room.players.forEach(p => p.score = 0); io.to(cleanCode).emit('tp_roomData', { players: room.players, adminId: room.adminId }); tp_startNextRoundEngine(cleanCode); });

    // ================= GAME 3 SOCKET PORTS (NAAN YAARUNU KANDU PUDI) =================
    socket.on('ny_createNewRoom', ({ roomCode, username }) => {
        const cleanCode = roomCode.toString().trim().toUpperCase(); 
        if (nyRooms && nyRooms[cleanCode] && nyRooms[cleanCode].players && nyRooms[cleanCode].players.length > 0) { return socket.emit('ny_roomError', `மாயாவி ரூம் ஏற்கனவே ஆன்லைன்ல லைவா ஓடுதுடா மச்சா! ❌`); }
        nyRooms[cleanCode] = { players: [], gameStarted: false, adminId: socket.id, secretWordDisplay: '', secretWordValidList: [], questionsLog: [], revealedWinner: null, gameTimeout: null, usedSecretWordsHistory: [] };
        nyRooms[cleanCode].players.push({ id: socket.id, name: username, scoreWins: 0, isActive: true });
        socket.join(cleanCode); socket.emit('ny_roomSuccess');
        io.to(cleanCode).emit('ny_roomData', { players: nyRooms[cleanCode].players, adminId: nyRooms[cleanCode].adminId });
    });

    socket.on('ny_joinExistingRoom', ({ roomCode, username }) => {
        const cleanCode = roomCode.toString().trim().toUpperCase(); 
        const room = nyRooms[cleanCode]; if (!room) return socket.emit('ny_roomError', `இந்த கோடுல மாயாவி ரூம் எதுவும் இப்போதைக்கு இல்லை மச்சா! 🛑`);
        room.players = room.players.filter(p => p.name.toLowerCase() !== username.toLowerCase() || p.isActive === true);
        room.players.push({ id: socket.id, name: username, scoreWins: 0, isActive: true });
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

    socket.on('ny_startMatchTrigger', (roomCode) => { const cleanCode = roomCode.toString().trim().toUpperCase(); const room = nyRooms[cleanCode]; if (!room) return; ny_runEngineInit(cleanCode); });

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
            io.to(cleanCode).emit('ny_matchOverFinished', { winner: room.revealedWinner, secretWord: room.secretWordDisplay, players: room.players });
        } else {
            socket.emit('ny_wrongGuessNotification', "தப்பான வார்த்தை மச்சா! நல்லா யோசிச்சு கண்டுபிடி! ❌");
        }
    });

    socket.on('ny_playAgainAction', (roomCode) => { const cleanCode = roomCode.toString().trim().toUpperCase(); const room = nyRooms[cleanCode]; if (!room) return; ny_runEngineInit(cleanCode); });

    socket.on('disconnect', () => {
        Object.keys(rooms).forEach(c => { const r = rooms[c]; if (r && r.players) { let p = r.players.find(pl => pl.id === socket.id); if (p) { p.isActive = false; setTimeout(() => { if (rooms && rooms[c] && rooms[c].players) { let freshCheckPlayer = rooms[c].players.find(pl => pl.id === socket.id); if (freshCheckPlayer && freshCheckPlayer.isActive === false) { rooms[c].players = rooms[c].players.filter(pl => pl.id !== socket.id); if (rooms[c].players.length === 0) delete rooms[c]; else io.to(c).emit('roomData', { players: rooms[c].players, adminId: rooms[c].adminId }); } } }, 15000); } } });
        Object.keys(takkunuRooms).forEach(code => { const r = takkunuRooms[code]; if (r && r.players) { r.players = r.players.filter(p => p.id !== socket.id); if (r.players.length === 0) { if (r.roundTimeout) clearTimeout(r.roundTimeout); delete takkunuRooms[code]; } else { if (r.adminId === socket.id) r.adminId = r.players[0].id; io.to(code).emit('tp_roomData', { players: r.players, adminId: r.adminId }); } } });
        Object.keys(nyRooms).forEach(c => { const r = nyRooms[c]; if (r && r.players) { r.players = r.players.filter(p => p.id !== socket.id); if (r.players.length === 0) { if(r.gameTimeout) clearTimeout(r.gameTimeout); if(r.turnTimeout) clearTimeout(r.turnTimeout); delete nyRooms[c]; } else { if (r.adminId === socket.id) r.adminId = r.players[0].id; io.to(c).emit('ny_roomData', { players: r.players, adminId: r.adminId }); } } });
    });
});

server.listen(3000, () => console.log('Secure Standalone Cloud Portal running on port 3000! 🚀'));