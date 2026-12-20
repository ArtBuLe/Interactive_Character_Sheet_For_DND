# DndServerApp — контракт API (v1, единое приложение)

Сервер: ASP.NET Core Minimal API, `http://localhost:5080`, SQLite `data/app.db`.
Все запросы/ответы — JSON (UTF-8). Аутентификация — HttpOnly cookie `dnd_session`; также можно передавать `Authorization: Bearer <token>`.
Ошибки: HTTP 4xx/5xx + `{ "error": "текст" }`.

## Аутентификация

| Метод | Путь | Тело | Ответ |
|---|---|---|---|
| POST | `/api/auth/demo` | `{ "role": "master" \| "player" }` | `{ ok, token, user, session }` — вход демо-аккаунтом и сразу вход в демо-комнату |
| POST | `/api/auth/login` | `{ "username": "master" \| "player" \| ..., "password": "..." }` | `{ ok, token, user, session }` |
| POST | `/api/auth/register` | `{ "username", "password", "displayName" }` | `{ ok, token, user }` — регистрирует игрока |
| POST | `/api/auth/logout` | — | `{ ok: true }` |
| GET | `/api/auth/me` | — | `{ authenticated, user?, session?, rooms? }` |
| POST | `/api/rooms/join` | `{ "inviteCode": "DND2024" }` | `{ ok, room }` — игрок вступает в комнату по коду |
| POST | `/api/rooms` | `{ "name", "mode": "campaign"\|"oneshot", "system", "description" }` | `{ ok, room }` — только мастер; создаёт комнату и пустое состояние |
| POST | `/api/rooms/{roomId}/enter` | `{ "characterId"?: "..." }` | `{ ok, session }` — вход в комнату (мастер — свой; игрок — свой персонаж) |
| POST | `/api/rooms/{roomId}/characters` | `{ "name", "className"?, "race"?, "ownerId"? }` | `{ ok, character }` — игрок создаёт своего персонажа; мастер может создать PC |

`session = { roomId, role: "master"|"player", characterId, userId, username }`.
`user = { id, username, displayName, role: "master"|"player" }` (role — подсказка/основная роль; фактическая роль в комнате — `session.role`).
`room = { id, name, mode, system, description, gameDay, inviteCode (только мастеру), role, characters, charactersCount, masterName, online? }`.

Демо-аккаунты: `master / master123` (мастер кампании «Проклятие Чёрного Кургана»), `player / player123` (Эйра Лунная Пыль, c1), `torin / player123` (c2), `liel / player123` (c3), `osvald / player123` (c4). Код приглашения демо-комнаты — `DND2024`.

## Состояние комнаты

`state` — документ комнаты в таблице `room_states.data_json`. Мастер получает полный документ, игрок — отфильтрованный сервером (см. ниже).

| Метод | Путь | Описание |
|---|---|---|
| GET | `/api/rooms/{roomId}/state` | `{ ok, version, gameDay, role, charId, state }` |
| PUT | `/api/rooms/{roomId}/state` | тело `{ state, version? }`; ответ `{ ok, version, state }`. Для мастера — полная замена документа; для игрока — валидируемое слияние разрешённых частей. Конфликт версий: 409 + `{error:"conflict", version, state}`. |
| GET | `/api/rooms/{roomId}/changelog?limit=100` | `{ entries: [{ id, at, actorName, actorRole, entityType, entityId, entityName, action, text, changes:[{field,label,before,after}] }] }` |
| POST | `/api/rooms/{roomId}/dice/roll` | `{ formula?: "2d6+3", kind?: "check"\|"attack"\|"damage"\|"save"\|"initiative"\|"heal"\|"other", manual?: [{ "value": 10, "type": "огонь" }], label?, characterId? }` → `{ ok, roll, diceLog }` |
| POST | `/api/rooms/{roomId}/buy` | `{ shopId, itemId, qty }` → `{ ok, state, version }`; проверяет наличие, монеты; обновляет инвентарь/кошелёк/сток, пишет changelog. Только игрок/свой персонаж. |
| POST | `/api/rooms/{roomId}/next-day` | только мастер; `{ days?: 1 }` → `{ ok, state, version, gameDay }`; увеличивает день, восстанавливает стоки лавок, начисляет пассивную пустоту. |
| POST | `/api/rooms/{roomId}/randomize-shop` | только мастер; `{ shopId }` → `{ ok, state, version }`; случайно пересобирает наличие в пределах `total`. |
| POST | `/api/rooms/{roomId}/generate-npc` | только мастер; `{ kind?: "npc"\|"creature" }` → `{ ok, state, version, npc }`; генерирует НПС/монстра в бестиарий. |
| POST | `/api/rooms/{roomId}/event-draw` | только мастер; `{ categoryId?: "..." }` → `{ ok, state, version, event }`; случайное событие из пула, пишет `event_draws`. |
| POST | `/api/rooms/{roomId}/level-up` | только мастер; `{ characterId }` → `{ ok, state, version }`; повышает уровень, HP, бонус владения, кости хитов, пишет changelog. |
| GET | `/api/health` | `{ ok, now, rooms, db }` |

### Модель `state` (v13)

```
v, screen, playerScreen, session, activeRoom, rooms[1], activeScene, scenes[], combat=active scene,
chars[] (PC), bestiary[] (NPC/существа), factions[], quests[], shops[], events{cats[],list[],last},
void{pool[], ent{id:{pct,shownPct,quests[]}}, settings{perDay,castBase,escalation}, castLog[], processedCasts[]},
progress{main:{name,real,shown}}, lootPools[], loot{last}, shopClock{lastRestockAt,intervalHours,autoRestock},
diceLog[], gameDay
```

Ключевые расширения против прототипа мастера:
- `chars[].ownerId`, `chars[].editAllowed:boolean`, `chars[].defenses{resist[],immune[],vulnerable[],flat}`.
- `chars[].attacks[]`, `bestiary[].attacks[]` имеют `dmgType` (русское название типа урона).
- `bestiary[].attitude{charId:number}`, `bestiary[].defenses{...}`, `bestiary[].traits[]`.
- `factions[].visibleTo:string[]` (доп. известность отдельным игрокам), `factions[].members[{npc,open,players:[]}]` — `open=true` значит виден всем игрокам, иначе только `players`.
- `quests[].reward`, `quests[].charInfo{charId:text}`, `issued`, `secretHidden`, `charIds[]`, `scope`, `kind`.
- `void.ent[id].shownPct` — что видит игрок; `pct` — истинное значение.
- `lootPools[].entries[{id,name,icon,qty,chance,coins:{gp,sp,cp}|null}]`.

### Что сервер отдаёт игроку (санитизация)

- `session` и `rooms` — только собственная комната; роль `player`, `characterId` — свой PC.
- `chars`: свой персонаж полностью; остальные — только `id,name,race,cls,subclass,level,portrait,img,conditions,voidApprox/hpBand` (без точных характеристик, заметок, инвентаря, способностей). В `party`-экране используются `hpBand` (`цел`/`ранен`/`при смерти`) и `hpApproxPct`.
- `quests`: только `issued=true`, не `cancelled`; personal — только где `charIds` содержит свой PC; `secretDesc` включён только если `secretHidden=false`; `charInfo` — только своя запись; `reward` — можно; чужие `charInfo` удаляются.
- `factions`: только `known=true` либо `visibleTo` содержит свой PC; `members` — только `open=true` либо `players` содержит свой PC; у каждого видимого NPC — `attitude` только к своему PC и вычисленное `attitudeLabel` (`враждебен`/`насторожен`/`нейтрален`/`дружелюбен`/`предан`).
- `bestiary`: только НПС/существа, открытые игроку через фракции (плюс участники активного боя), и только публичные поля (`id,name,kind,type,cr,hpCur?,hpMax?,ac?,portrait,img,publicDesc,attitudeLabel`); без `fullDesc`, `traits`, `attacks` (кроме боевых токенов).
- `void.ent`: только свой PC; `pct` заменяется на `shownPct`; `quests` — только назначенные побочки. `progress.main.real` не отдаётся, `shown` остаётся.
- `scenes/combat`: полные боевые токены нужны для игры; `bestiary` для скрытых существ не раскрывается через `refOf` (фронт должен это учитывать).
- `shops`: все известные лавки, товары (цена, наличие) без служебных полей; `events`, `lootPools` — мастеру; игроку `events` не нужны (пустые), `lootPools` пустые.
- `diceLog`: общий журнал бросков комнаты (можно с именами авторов).

### Что сервер принимает от игрока при PUT state

Сервер загружает полный старый документ и применяет только разрешённое:
- свой `chars[own]` (если `editAllowed=true` — любые поля листа; если `false` — только `inventory`, `notes`, `img`, `hpCur`? нет: `notes`, `inventory`, `img`); чужие PC игнорируются;
- `quests`: для доступных игроку квестов — только `tasks[].state`, `notes` для себя; остальное игнорируется;
- `scenes`, `combat`, `activeScene`: принимаются для боевых действий игрока (перемещение своей фишки, атаки, конец хода);
- `void.castLog`: новые записи → сервер начисляет заражение и помечает обработанными;
- `diceLog`: не заменяется напрямую (используйте `/dice/roll`);
- всё остальное (bestiary, factions, shops, events, lootPools, progress, rooms, chars других) сохраняется из старого документа.
Мастер может менять всё, но сервер дополнительно: не даёт менять `room_id/owner` и служебные поля; чинит `combat`/`scenes`; ведёт changelog и версию.

### Changelog

Сервер сравнивает старый и новый state и пишет `change_log`: изменения персонажей (HP, AC, уровень, характеристики, инвентарь, заметки), квестов, фракций, бестиария, лавок, пустоты, боя (раунд/ход/ХП участников), выдача квестов, покупки, броски (опционально), смена дня. Для игрока отдаются записи с `visibility='player'` и `target_character_id` = его PC, а также `visibility='room'` без цели; мастеру — все.

### Автоматика на сервере

- При GET/PUT state: если `now - shopClock.lastRestockAt >= intervalHours*3600*1000`, сервер сам увеличивает `gameDay`, восстанавливает `avail=total` во всех лавках, начисляет пассивную пустоту всем PC (`perDay`), пишет changelog.
- При обработке `void.castLog` (повторные касты): базовый прирост `castBase`, за каждый предыдущий каст того же заклинания этим персонажем +`escalation`; увеличивает `pct` и `shownPct`, пишет changelog.
- Броски формул — на сервере (криптослучайные), с разбором `NdM±K` и сумм; ручные броски — числами с типами урона.
- Автоинициатива: мастер нажимает «Бросить инициативу» — сервер/клиент пересчитывает инициативу всех участников с учётом бонуса; все броски пишутся в журнал.
