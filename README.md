# VLM API (Deno Deploy)

Edge-прокси для Vision Language Models (VLM/VLMM) с поддержкой ZAI,
BigModel, OpenRouter и специализированного Mistral OCR. Проект рассчитан на
работу в Deno Deploy (edge-runtime) и использует Deno KV для хранения и
управления промптами.

## Возможности

- **Vision API**: анализ изображений в формате JSON или потоково через SSE.
- **Провайдеры**: ZAI (по умолчанию), BigModel и OpenRouter (опционально).
- **Специализированный OCR**: Mistral OCR 3/4 и GLM-OCR.
- **Prompts API**: хранение промптов в Deno KV, CRUD, список с фильтрами/сортировкой/пагинацией, поддержка default‑промпта.
- **Edge‑runtime**: быстрый холодный старт, стриминг без таймаутов.
- **CORS**: настройка разрешённых origins через переменные окружения.

## Стек и архитектура

- **Runtime**: Deno Deploy (edge).
- **Хранилище**: Deno KV.
- **Кэш**: горячий in‑memory кэш (в планах — расширение).
- **Структура**:
  - `main.ts` — точка входа и маршрутизация.
  - `lib/providers/*` — клиенты провайдеров и сборка OpenAI‑совместимого payload.
  - `lib/storage/*` — слой Prompts на Deno KV.
  - `lib/streaming/sse.ts` — SSE‑прокси и утилиты стриминга.
  - `lib/utils/*` — CORS, ошибки, логирование.

## API

Базовый URL зависит от окружения. Локально по умолчанию `http://localhost:8000`.

### Health

- `GET /healthz` — проверка healthz.

### Vision

- `POST /v1/vision/analyze` — анализ изображения, ответ JSON.
- `POST /v1/vision/stream` — анализ со стримингом SSE.

Reasoning по умолчанию отключён. Для ZAI/BigModel отправляется
`thinking: {"type":"disabled"}`, для OpenRouter —
`reasoning: {"effort":"none"}`. Включать его нужно только явным
`thinking: "enabled"`.

Для мебельных рукописных списков текущий production-лидер —
`google/gemini-3-flash-preview` через OpenRouter с промптом
`promt_task/prompt_for_task/p_handwriten_17_EN_csv.txt`. Модель OpenRouter можно
переопределить через `OPENROUTER_DEFAULT_MODEL`. Полные результаты A/B-теста:
[`docs/VLM_OCR_BENCHMARK_2026-07-19.md`](docs/VLM_OCR_BENCHMARK_2026-07-19.md).

### Mistral OCR

- `POST /v1/ocr` — специализированный Mistral OCR endpoint.
- Требует JWT с `read:vision` либо `X-Admin-Token` при включённом legacy-режиме.
- `mode: "raw"` — обычный OCR без промпта, наиболее дешёвый режим.
- `mode: "annotation"` — применяет `prompt` и строгую JSON-схему мебельных
  деталей; тарифицируется Mistral как OCR с annotation.

Минимальный запрос:

```json
{
  "model": "mistral-ocr-2512",
  "mode": "raw",
  "image_base64": "<JPEG_BASE64>",
  "image_mime_type": "image/jpeg"
}
```

Ответ содержит нормализованный CSV в `content`, исходный Markdown в
`raw_content`, массив `rows`, `usage_info` и:

```json
{
  "metrics": {
    "total_ms": 1289,
    "provider_ms": 1210,
    "ttfb_ms": 900,
    "parse_ms": 0.1,
    "retries": 0,
    "rate_limit_count": 0
  }
}
```

Поддерживаемые входные форматы:

- `application/json`
  - `provider`: `zai | bigmodel | openrouter` (опционально, по умолчанию `zai`)
  - `model`: строка (если не задана - используется `DEFAULT_MODEL`, иначе провайдерный дефолт)
  - `prompt`: строка (если не задана и нет `prompt_kv`, используется default?промпт из KV)
  - `prompt_id`: строковый ID промпта (взаимоисключает `prompt_kv`)
  - `prompt_kv`: объект критериев для выбора промпта из KV (используется, если `prompt` не задан)
    - `namespace`, `name`, `version`, `lang`, `tags`, `priority`
  - `image_url`: URL изображения или data‑URL
  - `image_base64`: base64 без `data:` префикса (будет обёрнут в data‑URL)
  - `images`: массив дополнительных URL/data‑URL (опционально)
  - `detail`: `low | high | auto` (опционально)
  - `stream`: boolean (для SSE используйте `/v1/vision/stream`)
- `multipart/form-data`
  - `file` (image/*), `prompt`, опционально `provider`, `model`, `detail`, `images`
  - `prompt_id` (строка)
  - `prompt_kv` (JSON?строка) или поля: `prompt_kv_namespace`, `prompt_kv_name`, `prompt_kv_version`, `prompt_kv_lang`, `prompt_kv_tags`, `prompt_kv_priority`

Если `prompt` и `prompt_kv` не заданы, используется default?промпт из KV с критериями: `namespace=default`, `priority=1`, `isDefault=true`, `isActive=true`. При равенстве выбирается наибольшая `version`.
Если `prompt` задан и не пустой, он имеет приоритет над `prompt_kv` и `prompt_id`.
`prompt_kv` и `prompt_id` взаимоисключают друг друга.

Пример JSON‑запроса:

```bash
curl -X POST http://localhost:8000/v1/vision/analyze \
  -H "Content-Type: application/json" \
  -d '{
    "provider": "zai",
    "model": "glm-4.6v-flash",
    "prompt": "Что на фото?",
    "image_url": "https://example.com/image.jpg",
    "stream": false
  }'
```

Пример payload с `prompt_kv`:

```json
{
  "provider": "zai",
  "model": "glm-4.6v-flash",
  "prompt_kv": {
    "namespace": "default",
    "name": "order_parser",
    "version": 2,
    "lang": "ru",
    "tags": ["parser", "orders"],
    "priority": 10
  },
  "image_url": "https://example.com/image.jpg",
  "stream": false
}
```

Пример payload с `prompt_id`:

```json
{
  "provider": "zai",
  "model": "glm-4.6v-flash",
  "prompt_id": "XXXXXXXXXXXXXXX",
  "image_url": "https://example.com/image.jpg",
  "stream": false
}
```

Пример payload без ключей `prompt`, `prompt_kv`, `prompt_id`:

```json
{
  "provider": "zai",
  "model": "glm-4.6v-flash",
  "image_url": "https://example.com/image.jpg",
  "thinking": "enabled",
  "stream": false
}
```

Пример SSE‑стрима:

```bash
curl -N -X POST http://localhost:8000/v1/vision/stream \
  -H "Content-Type: application/json" \
  -d '{
    "provider": "zai",
    "prompt": "Опиши подробно",
    "image_url": "https://example.com/image.jpg",
    "stream": true
  }'
```

### Prompts

Модель промпта хранится в KV. Записывающие операции требуют админ‑токен.

- `GET /v1/prompts` — список промптов.
  - Query‑параметры (все опциональны):  
    `namespace`, `name`, `isActive=true|false`, `tag`, `limit` (1–200), `cursor`,  
    `sortBy=priority|createdAt|updatedAt`, `sortOrder=asc|desc`
  - Ответ: `{ items: Prompt[], cursor?: string }`
- `POST /v1/prompts` — создать промпт (**требует** `X-Admin-Token`).
- `GET /v1/prompts/:id` — получить промпт по ID.
- `PUT /v1/prompts/:id` — обновить (**требует** `X-Admin-Token`).
- `DELETE /v1/prompts/:id` — удалить (**требует** `X-Admin-Token`).
- `GET /v1/prompts/default` — получить default‑промпт (опц. `?namespace=...`).
- `PUT /v1/prompts/:id/default` — установить default (**требует** `X-Admin-Token`, опц. `?namespace=...`).
- `POST /admin/prompts/defaults/sync` — синхронизировать default‑mapping (**требует** `X-Admin-Token`, опц. `?namespace=...`).

Пример создания промпта:

```bash
curl -X POST http://localhost:8000/v1/prompts \
  -H "X-Admin-Token: YOUR_ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "namespace": "default",
    "name": "order_parser",
    "version": 1,
    "lang": "ru",
    "text": "Извлеки информацию о заказе из изображения...",
    "tags": ["parser", "orders"],
    "priority": 10,
    "isActive": true
  }'
```

## Переменные окружения

См. `.env.example` для полного списка и шаблона.

Обязательные:

- `OPENROUTER_API_KEY` - ключ OpenRouter (провайдер по умолчанию).
- `MISTRAL_API_KEY` - ключ специализированного Mistral OCR.
- `MISTRAL_OCR_MODEL` - модель OCR по умолчанию (`mistral-ocr-2512`).
- `OPENROUTER_DEFAULT_MODEL` - модель OpenRouter по умолчанию
  (`google/gemini-3-flash-preview`).
- `DEFAULT_MODEL` - модель по умолчанию (например, `glm-4.6v-flash`).
- `ADMIN_TOKEN` - токен для админ-операций (legacy, см. Auth0).

Auth0 (Resource Server):

- `AUTH0_ISSUER_BASE_URL` - URL Auth0 tenant (например, `https://tenant.auth0.com/`).
- `AUTH0_AUDIENCE` - API Identifier из Auth0 Dashboard.
- `AUTH_REQUIRED` - `1` для включения auth (по умолчанию), `0` для dev-режима.
- `ALLOW_LEGACY_TOKENS` - `1` для поддержки X-Admin-Token (переходный период).

Опциональные:

- `ZAI_API_KEY` - ключ ZAI (если используется).
- `BIGMODEL_API_KEY` - ключ BigModel (если используется).
- `APP_URL`, `APP_TITLE` — метаданные приложения.
- `ALLOWED_ORIGINS` — CORS origins через запятую.
- Безопасность (включение/настройка по необходимости):
  `WRITE_RL_LIMIT`, `WRITE_RL_WINDOW_SEC`, `ENABLE_NONCE`, `NONCE_TTL_SEC`
- Supabase для бэкапов (опционально):
  `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`

## Authentication

API защищён JWT-авторизацией через Auth0. Токен передаётся в заголовке `Authorization: Bearer <token>`.

### Permissions (RBAC)

| Endpoint | Method | Permission | Описание |
|----------|--------|------------|----------|
| `/healthz`, `/readyz` | GET | — | Публичные |
| `/v1/vision/analyze` | POST | `read:vision` | Анализ изображения |
| `/v1/vision/stream` | POST | — | SSE-стрим (временно открыт) |
| `/v1/ocr` | POST | `read:vision` | Mistral OCR, также legacy admin token |
| `/v1/images/upload` | POST | `write:images` | Загрузка в R2 |
| `/v1/prompts`, `/v1/prompts/:id`, `/v1/prompts/default` | GET | `read:prompts` | Чтение промптов |
| `/v1/prompts` | POST | `write:prompts` | Создание промпта |
| `/v1/prompts/:id` | PUT, DELETE | `write:prompts` | Обновление/удаление |
| `/v1/prompts/:id/default` | PUT | `write:prompts` | Установка default |
| `/admin/prompts/defaults/sync` | POST | `write:prompts` | Синхронизация defaults |

### Auth0 Setup

1. Создайте API в Auth0 Dashboard → APIs
2. Скопируйте Identifier как `AUTH0_AUDIENCE`
3. Включите RBAC: Settings → Enable RBAC ✅, Add Permissions in Access Token ✅
4. Добавьте permissions: `read:vision`, `read:prompts`, `write:prompts`, `write:images`
5. Создайте роли и назначьте permissions
6. Назначьте роли пользователям

### Legacy X-Admin-Token

Для обратной совместимости при `ALLOW_LEGACY_TOKENS=1` эндпоинты `write:prompts` принимают заголовок `X-Admin-Token`. Планируется к удалению.

### Примеры запросов

```bash
# С JWT токеном
curl -X GET http://localhost:8000/v1/prompts \
  -H "Authorization: Bearer eyJhbGc..."

# С legacy токеном (если ALLOW_LEGACY_TOKENS=1)
curl -X POST http://localhost:8000/v1/prompts \
  -H "X-Admin-Token: your-admin-token" \
  -H "Content-Type: application/json" \
  -d '{"namespace": "default", "name": "test", "text": "..."}'
```

## Локальная разработка

1) Установите Deno (см. документацию Deno).
2) Создайте файл окружения:

```bash
cp .env.example .env
```

3) Запустите dev‑сервер:

```bash
deno task dev
```

Сервер стартует с hot‑reload и слушает порт `8000`, если не задано иначе.

## Деплой в Deno Deploy

Приложение новой платформы Deno Deploy связано с GitHub-репозиторием.
Коммиты в основную ветку разворачиваются автоматически. Для ручного деплоя
используется встроенная команда Deno CLI (не устаревший `deployctl`):

```bash
# Preview деплой
deno task deploy

# Production деплой
deno task deploy:prod
```

Перед первым запуском в Deno Deploy:

1. Создайте Deno KV в организации.
2. Подключите KV к приложению на странице `Databases`.
3. Задайте секреты и переменные окружения в настройках приложения.

При вызове `Deno.openKv()` без пути приложение автоматически получает KV,
подключённый к текущему timeline.

## Хранилище на VPS / Docker

Для текущего объёма (до примерно 100 промптов) PostgreSQL не нужен. При
развёртывании в отдельном Docker-сервисе используйте локальный файловый Deno KV:

```env
KV_PATH=/data/vlm.sqlite3
```

Каталог `/data` должен быть подключён как постоянный Docker volume. Без
`KV_PATH` используется облачный Deno KV, назначенный приложению.

Готовая конфигурация находится в `Dockerfile` и `compose.yaml`. По умолчанию
Compose читает отдельный игнорируемый Git файл `.env.docker`, публикует API на
порту `8000` и хранит KV в named volume `vlm_api_data`:

```bash
cp .env.example .env.docker
# заполните .env.docker, не добавляя его в Git
docker compose up -d --build
docker compose ps
```

Для VPS рекомендуется отдельный env-файл вне Git:

```bash
VLM_ENV_FILE=/opt/vlm-api/.env VLM_API_PORT=8000 docker compose up -d --build
```

В env-файле должны быть provider keys, параметры Auth0/admin и CORS. Значения
секретов не копируются в Docker image.

## Тестирование

```bash
deno task test
```

## Статус и планы

Реализовано:
- Vision API (JSON + SSE) и провайдеры BigModel/OpenRouter.
- Prompts API на Deno KV: CRUD, list, default‑промпт, синхронизация default‑mapping.

В планах:
- Расширение кэширования (in‑memory + KV).
- Rate‑limit и nonce для write‑операций.
- Служебные эндпоинты и автоматические бэкапы.
- Интеграционные тесты и расширение документации.

## Лицензия

MIT.

## Images (R2 upload)

Use this endpoint to upload a local image (multipart/form-data) to Cloudflare R2 and get an `image_url` for ZAI.

- `POST /v1/images/upload`
  - `multipart/form-data`: `file` (image/jpeg|image/png)
  - Limits (ZAI): size <= 5MB, pixels <= 6000x6000
  - Response: `{ key, url, expiresInSec?, etag?, contentType, size, width, height }`

