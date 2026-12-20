PRAGMA foreign_keys = ON;

-- ================= Профили и комнаты =================
CREATE TABLE IF NOT EXISTS users (
    id            TEXT PRIMARY KEY,
    username      TEXT NOT NULL,
    password_hash TEXT,
    display_name  TEXT,
    role_hint     TEXT NOT NULL DEFAULT 'player',
    created_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS rooms (
    id            TEXT PRIMARY KEY,
    master_id     TEXT NOT NULL REFERENCES users(id),
    name          TEXT NOT NULL,
    mode          TEXT NOT NULL CHECK (mode IN ('campaign','oneshot')),
    invite_code   TEXT UNIQUE,
    game_day      INTEGER NOT NULL DEFAULT 1,
    settings_json TEXT NOT NULL DEFAULT '{}',
    system        TEXT NOT NULL DEFAULT 'D&D 2024',
    description   TEXT NOT NULL DEFAULT '',
    created_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS room_members (
    room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role    TEXT NOT NULL CHECK (role IN ('master','player')),
    PRIMARY KEY (room_id, user_id)
);

-- ================= Сессии и состояние комнаты (единое приложение) =================
CREATE TABLE IF NOT EXISTS auth_sessions (
    token        TEXT PRIMARY KEY,
    user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    room_id      TEXT REFERENCES rooms(id) ON DELETE SET NULL,
    character_id TEXT,
    role         TEXT,
    created_at   INTEGER NOT NULL,
    expires_at   INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS room_states (
    room_id    TEXT PRIMARY KEY REFERENCES rooms(id) ON DELETE CASCADE,
    data_json  TEXT NOT NULL,
    version    INTEGER NOT NULL DEFAULT 1,
    updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_room ON auth_sessions(room_id);

-- ================= Персонажи: PC / NPC / creature =================
CREATE TABLE IF NOT EXISTS characters (
    id             TEXT PRIMARY KEY,
    room_id        TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    owner_id       TEXT REFERENCES users(id),
    kind           TEXT NOT NULL CHECK (kind IN ('pc','npc','creature')),
    name           TEXT NOT NULL,
    image_path     TEXT,
    level          INTEGER NOT NULL DEFAULT 1,
    hp_current     INTEGER NOT NULL DEFAULT 0,
    hp_max         INTEGER NOT NULL DEFAULT 0,
    ac             INTEGER NOT NULL DEFAULT 10,
    speed          INTEGER NOT NULL DEFAULT 30,
    size           TEXT NOT NULL DEFAULT 'medium',
    money_json     TEXT NOT NULL DEFAULT '{"gp":0,"sp":0,"cp":0}',
    stats_json     TEXT NOT NULL DEFAULT '{}',
    combat_json    TEXT NOT NULL DEFAULT '{}',
    defenses_json  TEXT NOT NULL DEFAULT '{}',
    hit_dice_json  TEXT NOT NULL DEFAULT '{}',
    resources_json TEXT NOT NULL DEFAULT '[]',
    edit_locked    INTEGER NOT NULL DEFAULT 1,
    version        INTEGER NOT NULL DEFAULT 0,
    created_at     INTEGER NOT NULL,
    updated_at     INTEGER NOT NULL
);

-- ================= Предметы и инвентарь =================
CREATE TABLE IF NOT EXISTS items (
    id          TEXT PRIMARY KEY,
    room_id     TEXT REFERENCES rooms(id) ON DELETE CASCADE,
    name        TEXT NOT NULL,
    description TEXT,
    image_path  TEXT,
    kind        TEXT NOT NULL CHECK (kind IN ('weapon','armor','consumable','resource','misc')),
    props_json  TEXT NOT NULL DEFAULT '{}',
base_price  INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS inventory_items (
    id           TEXT PRIMARY KEY,
    character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
    item_id      TEXT NOT NULL REFERENCES items(id),
    qty          INTEGER NOT NULL DEFAULT 1,
    equipped     INTEGER NOT NULL DEFAULT 0,
    notes        TEXT
);

-- ================= Фракции =================
CREATE TABLE IF NOT EXISTS factions (
    id          TEXT PRIMARY KEY,
    room_id     TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    name        TEXT NOT NULL,
    description TEXT,
    goals       TEXT,
    country     TEXT,
    city        TEXT,
created_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS faction_members (
    faction_id   TEXT NOT NULL REFERENCES factions(id) ON DELETE CASCADE,
    character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
    PRIMARY KEY (faction_id, character_id)
);

-- ================= Видимость и отношения =================
CREATE TABLE IF NOT EXISTS npc_field_visibility (
    npc_id              TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
    viewer_character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
    field_key           TEXT NOT NULL,
    visible             INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (npc_id, viewer_character_id, field_key)
);

CREATE TABLE IF NOT EXISTS entity_visibility (
    entity_type         TEXT NOT NULL CHECK (entity_type IN ('faction','quest')),
    entity_id           TEXT NOT NULL,
    viewer_character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
    level               TEXT NOT NULL CHECK (level IN ('partial','full')),
    PRIMARY KEY (entity_type, entity_id, viewer_character_id)
);

CREATE TABLE IF NOT EXISTS npc_attitudes (
    npc_id       TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
    character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
    value        INTEGER NOT NULL DEFAULT 0,
    note         TEXT,
    PRIMARY KEY (npc_id, character_id)
);

-- ================= Пустота =================
CREATE TABLE IF NOT EXISTS void_state (
    character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
    body_part    TEXT NOT NULL,
    real_value   REAL NOT NULL DEFAULT 0,
    shown_value  REAL,
    PRIMARY KEY (character_id, body_part)
);

CREATE TABLE IF NOT EXISTS void_effects (
    id          TEXT PRIMARY KEY,
    room_id     TEXT REFERENCES rooms(id) ON DELETE CASCADE,
    name        TEXT NOT NULL,
    description TEXT,
    min_value   REAL NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS character_void_effects (
    character_id      TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
    effect_id         TEXT NOT NULL REFERENCES void_effects(id) ON DELETE CASCADE,
    active            INTEGER NOT NULL DEFAULT 1,
    visible_to_player INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (character_id, effect_id)
);

-- ================= Лавки и пуллы =================
CREATE TABLE IF NOT EXISTS shop_templates (
    id      TEXT PRIMARY KEY,
    room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    name    TEXT NOT NULL,
kind    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS template_pool (
    template_id TEXT NOT NULL REFERENCES shop_templates(id) ON DELETE CASCADE,
    item_id     TEXT NOT NULL REFERENCES items(id),
    weight      INTEGER NOT NULL DEFAULT 1,
    price       INTEGER NOT NULL,
    qty_min     INTEGER NOT NULL DEFAULT 1,
    qty_max     INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (template_id, item_id)
);

CREATE TABLE IF NOT EXISTS shops (
    id               TEXT PRIMARY KEY,
    room_id          TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    template_id      TEXT REFERENCES shop_templates(id),
    name             TEXT NOT NULL,
    description      TEXT,
    last_restock_day INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS shop_stock (
    shop_id TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    item_id TEXT NOT NULL REFERENCES items(id),
    price   INTEGER NOT NULL,
    qty     INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (shop_id, item_id)
);

CREATE TABLE IF NOT EXISTS loot_pools (
    id      TEXT PRIMARY KEY,
    room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    name    TEXT NOT NULL,
    kind    TEXT NOT NULL CHECK (kind IN ('chest','quest','event'))
);

CREATE TABLE IF NOT EXISTS loot_entries (
    id         TEXT PRIMARY KEY,
    pool_id    TEXT NOT NULL REFERENCES loot_pools(id) ON DELETE CASCADE,
    item_id    TEXT REFERENCES items(id),
    money_json TEXT,
    chance     REAL NOT NULL DEFAULT 1,
    qty_min    INTEGER NOT NULL DEFAULT 1,
    qty_max    INTEGER NOT NULL DEFAULT 1
);

-- ================= Ивенты =================
CREATE TABLE IF NOT EXISTS event_categories (
    id      TEXT PRIMARY KEY,
    room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
name    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS events (
    id           TEXT PRIMARY KEY,
    category_id  TEXT NOT NULL REFERENCES event_categories(id) ON DELETE CASCADE,
    title        TEXT NOT NULL,
    description  TEXT,
    payload_json TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS event_draws (
    id          TEXT PRIMARY KEY,
    room_id     TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    event_id    TEXT NOT NULL REFERENCES events(id),
    result_json TEXT NOT NULL DEFAULT '{}',
    created_at  INTEGER NOT NULL
);

-- ================= Квесты и заметки =================
CREATE TABLE IF NOT EXISTS quests (
    id                  TEXT PRIMARY KEY,
    room_id             TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    giver_npc_id        TEXT REFERENCES characters(id),
    title               TEXT NOT NULL,
    desc_public         TEXT,
    desc_hidden         TEXT,
    scope               TEXT NOT NULL CHECK (scope IN ('party','personal')),
    priority            TEXT NOT NULL CHECK (priority IN ('main','side')),
    target_character_id TEXT REFERENCES characters(id),
    country             TEXT,
    city                TEXT,
    status              TEXT NOT NULL DEFAULT 'active'
                        CHECK (status IN ('active','done','failed','cancelled')),
    reward_pool_id      TEXT REFERENCES loot_pools(id),
    created_at          INTEGER NOT NULL,
    updated_at          INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS quest_tasks (
    id       TEXT PRIMARY KEY,
    quest_id TEXT NOT NULL REFERENCES quests(id) ON DELETE CASCADE,
    ord      INTEGER NOT NULL DEFAULT 0,
    text     TEXT NOT NULL,
    status   TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','done','failed'))
);

CREATE TABLE IF NOT EXISTS quest_player_info (
    quest_id        TEXT NOT NULL REFERENCES quests(id) ON DELETE CASCADE,
    character_id    TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
    individual_text TEXT,
    PRIMARY KEY (quest_id, character_id)
);

CREATE TABLE IF NOT EXISTS notes (
    id           TEXT PRIMARY KEY,
    room_id      TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
    quest_id     TEXT REFERENCES quests(id) ON DELETE CASCADE,
    text         TEXT NOT NULL,
    updated_at   INTEGER NOT NULL
);

-- ================= Бой =================
CREATE TABLE IF NOT EXISTS battle_scenes (
    id         TEXT PRIMARY KEY,
    room_id    TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    name       TEXT NOT NULL,
    grid_json  TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS scene_placements (
    scene_id     TEXT NOT NULL REFERENCES battle_scenes(id) ON DELETE CASCADE,
    character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
    x            INTEGER NOT NULL,
    y            INTEGER NOT NULL,
    PRIMARY KEY (scene_id, character_id)
);

CREATE TABLE IF NOT EXISTS battles (
    id             TEXT PRIMARY KEY,
    scene_id       TEXT NOT NULL REFERENCES battle_scenes(id),
    status         TEXT NOT NULL DEFAULT 'prep' CHECK (status IN ('prep','active','finished')),
    round          INTEGER NOT NULL DEFAULT 1,
    turn_idx       INTEGER NOT NULL DEFAULT 0,
    map_state_json TEXT NOT NULL DEFAULT '{}',
    started_at     INTEGER,
finished_at    INTEGER
);

CREATE TABLE IF NOT EXISTS battle_participants (
    id               TEXT PRIMARY KEY,
    battle_id        TEXT NOT NULL REFERENCES battles(id) ON DELETE CASCADE,
    character_id     TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
    initiative       INTEGER NOT NULL DEFAULT 0,
    x                INTEGER NOT NULL DEFAULT 0,
    y                INTEGER NOT NULL DEFAULT 0,
    conditions_json  TEXT NOT NULL DEFAULT '[]',
    used_action      INTEGER NOT NULL DEFAULT 0,
    used_bonus       INTEGER NOT NULL DEFAULT 0,
    used_reaction    INTEGER NOT NULL DEFAULT 0,
    movement_left    INTEGER NOT NULL DEFAULT 0,
    concentration_on TEXT,
    UNIQUE (battle_id, character_id)
);

-- ================= Броски и урон =================
CREATE TABLE IF NOT EXISTS rolls (
    id             TEXT PRIMARY KEY,
    room_id        TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    author_id      TEXT REFERENCES users(id),
    character_id   TEXT REFERENCES characters(id),
    battle_id      TEXT REFERENCES battles(id),
    kind           TEXT NOT NULL CHECK (kind IN ('check','save','attack','damage','initiative','heal')),
    formula        TEXT,
    is_manual      INTEGER NOT NULL DEFAULT 0,
    input_json     TEXT NOT NULL DEFAULT '{}',
    dice_json      TEXT NOT NULL DEFAULT '[]',
    total          INTEGER NOT NULL DEFAULT 0,
    breakdown_json TEXT NOT NULL DEFAULT '{}',
    created_at     INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS damage_applications (
    id             TEXT PRIMARY KEY,
    roll_id        TEXT NOT NULL REFERENCES rolls(id) ON DELETE CASCADE,
    target_id      TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
    raw_json       TEXT NOT NULL,
    cut            INTEGER NOT NULL DEFAULT 0,
    after_cut_json TEXT NOT NULL,
    applied_json   TEXT NOT NULL,
    hp_before      INTEGER NOT NULL,
    hp_after       INTEGER NOT NULL,
    created_at     INTEGER NOT NULL
);

-- ================= Changelog =================
CREATE TABLE IF NOT EXISTS change_log (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,  -- он же seq
    room_id             TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    actor_id            TEXT REFERENCES users(id),
    entity_type         TEXT NOT NULL,
    entity_id           TEXT NOT NULL,
    entity_name         TEXT,
    text                TEXT,
    action              TEXT NOT NULL CHECK (action IN ('create','update','delete')),
    diff_json           TEXT NOT NULL DEFAULT '[]',
    visibility          TEXT NOT NULL DEFAULT 'master'
                        CHECK (visibility IN ('master','player','room')),
    target_character_id TEXT REFERENCES characters(id),
    created_at          INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS character_snapshots (
    character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
    version      INTEGER NOT NULL,
    data_json    TEXT NOT NULL,
    created_at   INTEGER NOT NULL,
    PRIMARY KEY (character_id, version)
);

-- ================= Индексы =================
CREATE INDEX IF NOT EXISTS idx_characters_room      ON characters(room_id);
CREATE INDEX IF NOT EXISTS idx_characters_owner     ON characters(owner_id);
CREATE INDEX IF NOT EXISTS idx_inventory_char       ON inventory_items(character_id);
CREATE INDEX IF NOT EXISTS idx_faction_members_char ON faction_members(character_id);
CREATE INDEX IF NOT EXISTS idx_npc_vis_viewer       ON npc_field_visibility(viewer_character_id);
CREATE INDEX IF NOT EXISTS idx_entity_vis_viewer    ON entity_visibility(viewer_character_id);
CREATE INDEX IF NOT EXISTS idx_quest_tasks_quest    ON quest_tasks(quest_id);
CREATE INDEX IF NOT EXISTS idx_notes_char           ON notes(character_id);
CREATE INDEX IF NOT EXISTS idx_participants_battle  ON battle_participants(battle_id);
CREATE INDEX IF NOT EXISTS idx_rolls_room_time      ON rolls(room_id, created_at);
CREATE INDEX IF NOT EXISTS idx_rolls_battle         ON rolls(battle_id);
CREATE INDEX IF NOT EXISTS idx_log_room_time        ON change_log(room_id, created_at);
CREATE INDEX IF NOT EXISTS idx_log_entity           ON change_log(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_log_target           ON change_log(target_character_id);
