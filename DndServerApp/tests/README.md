# tests/ — QA-харнесс и автопроверки DndServerApp

Всё в этой папке — зона QA. Исходники приложения не редактируются.

## Требования

- Node.js 20+ (проверено на v25.7.0), npm.
- Установленный Google Chrome: `C:\Program Files\Google\Chrome\Application\chrome.exe` (проверено на 159.0.8154.59).
  Путь можно переопределить `QA_CHROME_PATH`. Полный `playwright` и скачанные браузеры **не используются** — только `playwright-core` + Chrome.
- Запущенный сервер приложения на `http://localhost:5080` (для `smoke`, `api`, `full`). `harness-check` сервер не требует.

## Установка и запуск

```powershell
cd "C:\Users\ROMA\Desktop\Проект Dnd\DndServerApp\tests"
npm install                  # один раз; ставит playwright-core
npm run test:harness         # самопроверка: Chrome, рендер, скриншот, перехват console.error
npm run test:preflight       # проверка чистоты демо-сида (нет QA-следов/лишних QA-комнат); exit 1 если грязно
npm run test:smoke           # smoke: готовность :5080, /api/health, главная, демо/форма-вход, роли, reload, консоль
npm run test:api             # API-проверки: права, видимость, лавка, броски, бой, пустота, changelog, уровни, NPC, события, restock
npm run test:full            # сквозные UI-сценарии обеих ролей (Playwright)
npm run test:all             # ФИНАЛЬНЫЙ ПРОГОН: preflight → smoke → api → e2e + сводка artifacts/final-*.md
npm test                     # алиас smoke
```

Финальный прогон после сброса БД к чистому сиду: `npm run test:all` (если preflight не прошёл — остановится до мутаций;
`--force` — продолжить вопреки грязному сиду, `--skip-preflight` — пропустить проверку).

Скрипты сами ждут готовности `GET /api/health` (до 180 с, настраивается `QA_WAIT_MS`), затем запускают headless Chrome.
Если сервер не поднят — скрипт завершится с понятной ошибкой и `exit code 1`.

### Переменные окружения

| Переменная | Назначение | Default |
|---|---|---|
| `QA_BASE_URL` | адрес приложения | `http://localhost:5080` |
| `QA_CHROME_PATH` | путь к chrome.exe | `C:\Program Files\Google\Chrome\Application\chrome.exe` |
| `QA_WAIT_MS` | ожидание готовности сервера, мс | `180000` |
| `QA_CHECK_TIMEOUT_MS` | таймаут одного кейса, мс | `90000` |
| `QA_HEADED=1` | показать окно Chrome | headless |
| `QA_RUN_ID` | фиксированное имя каталога артефактов | `<suite>-<timestamp>` |

## Артефакты

Каждый прогон пишет в `tests/artifacts/<suite>-<YYYYMMDD-HHmmss>/`:

- `report.md` — человекочитаемый отчёт: таблица кейсов, ошибки, скриншоты, консольная диагностика;
- `report.json` — то же машинночитаемо;
- `screenshots/` — скриншоты шагов; `*-FAIL-*.png` — состояние страницы на падении;
- `logs/` — по каждой странице: `consoleErrors`, `pageErrors`, `failedRequests`, `badResponses`, `consoleWarnings` (`.json` + `.log`);
- `failures/` — HTML DOM на момент падения.

Указатель на последний прогон: `tests/artifacts/latest-<suite>.json`.

## Файлы

| Файл | Что делает |
|---|---|
| `TEST_PLAN.md` | план тестирования, тест-кейсы, матрица покрытия, формат дефектов |
| `harness-check.mjs` | самопроверка харнесса (Chrome + рендер + скриншот + перехват ошибок), сервер не нужен |
| `preflight.mjs` | проверка чистоты демо-сида перед финальным прогоном (сидовые значения, отсутствие QA-следов и QA-комнат) |
| `smoke.mjs` | быстрый smoke: health, главная, вход демо-мастером/игроком, форма, reload, роли, отсутствие console errors, скриншоты |
| `api.mjs` | прямые API-проверки: права/запреты, санитизация/видимость, покупка, броски, бой, пустота, changelog, уровни, NPC, события, restock/randomize |
| `e2e.mjs` | сквозные UI-сценарии обеих ролей: обход экранов, заметки мастера/игрока + reload, покупка, кубы, бой игрока (движение/атака/конец хода), ручной урон с защитами, инициатива, генерация НПС, уровни, next-day/randomize, сокровищницы (бросок/выдача), per-player reveal (секрет квеста + фракция), отметка задания, changelog |
| `run-all.mjs` | финальный прогон: preflight → smoke → api → e2e; сводка `artifacts/final-*.md` |
| `debug-turn3.mjs` | служебная диагностика боевого guard'а (не входит в npm test) |
| `lib/harness.mjs` | запуск Chrome, ожидание сервера, диагностика страниц, ассерты, раннер кейсов и отчёты |
| `lib/api.mjs` | HTTP-клиент с bearer/cookie для API-тестов |
| `lib/ui.mjs` | семантические UI-хелперы (вход, навигация, ожидания, скриншоты, проверка «чистой» консоли) |

## Важно про общее демо-состояние

Демо-комната `demo-campaign` — общая. API-кейсы, меняющие state, оборачиваются в snapshot/restore (мастер читает state до, после теста возвращает снимок). Если тест упал посреди мутации и состояние выглядит изменённым — перезапустите сервер (сид пересоздастся) или сообщите QA. UI-тесты `e2e.mjs` по возможности работают на свежесозданной комнате.
