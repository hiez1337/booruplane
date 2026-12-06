# BooruPlane

<div align="center">
  <img src="src-tauri/icons/128x128.png" width="72" height="72" alt="Иконка BooruPlane" />

  <p><strong>Быстрый нативный десктопный клиент для booru-имиджбордов на Rust + Tauri v2 с изоляцией рекламы, шифрованием DPAPI и локальным медиа-прокси.</strong></p>

  <img src="docs/screenshots/workspace.png" width="100%" alt="Обзор рабочей области BooruPlane (тёмная тема Flat Obsidian Dark, 6 колонок, сортировка по рейтингу, 82 поста)" />

  <br />
  <br />

  [![Скачать](https://img.shields.io/badge/Скачать-Windows_x64_ZIP-1b4ed8?logo=windows11&logoColor=white)](https://github.com/hiez1337/booruplane/releases/latest)
  [![Релиз](https://img.shields.io/github/v/release/hiez1337/booruplane?label=Release&color=346bf1)](https://github.com/hiez1337/booruplane/releases/latest)
  [![Tauri](https://img.shields.io/badge/Tauri-2-24C8DB?logo=tauri&logoColor=white)](https://v2.tauri.app/)
  [![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
  [![Rust](https://img.shields.io/badge/Rust-Edition_2024-DEA584?logo=rust&logoColor=black)](https://www.rust-lang.org/)
  [![Windows CI](https://github.com/hiez1337/booruplane/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/hiez1337/booruplane/actions/workflows/ci.yml)
  [![Лицензия](https://img.shields.io/badge/License-MIT-555.svg)](LICENSE)

  <br />

  **Русский** · [English](README.en.md) · [История изменений](CHANGELOG.md) · [Безопасность](SECURITY.md) · [Последний релиз](https://github.com/hiez1337/booruplane/releases/latest)
</div>

---

## Обзор проекта

**BooruPlane** — минималистичное настольное приложение для Windows 10 и Windows 11, заменяющее перегруженные рекламой браузерные вкладки на быструю виртуализированную ленту с предсказуемой безопасностью и локальной базой в SQLite.

> [!NOTE]
> Скриншоты сняты напрямую из работающего приложения без размытия основного контента: скрыты и замаскированы только личный идентификатор аккаунта (`ID ••••••`), API-ключи и имя пользователя Windows; выборочное размытие применено исключительно к отдельным карточкам в галерее (`favorites.png` и `feed-newest.png`).

- **Мультисайтовое ядро (`BooruAdapter`)**: полная интеграция с **Rule34.xxx** (поиск, автодополнение тегов с количеством постов, рейтинги, сортировка, заметки на изображениях, комментарии и избранное пользователя) плюс архитектурные модули под **Gelbooru** и **Danbooru**.
- **Живая виртуализированная лента (`Masonry` и `Grid`)**: аппаратно-ускоренная прокрутка длинных вертикальных стрипов при наведении курсора без потери чёткости (`strip=360`), встроенный hover-предпросмотр видео и анти-промо / анти-ИИ фильтры без загрузки лишнего HTML/JS.
- **Прокси `booru-media://`, LRU-кэш и выбор CDN**: потоковая передача видео через ограниченный HTTP `Range`, маршрутизация по **Preferred CDN Location** (`Default`, `Central USA`, `East USA`, `West USA`, `EU`, `API-CDN`) с автоматическим фоллбэком, строгим allowlist хостов и сохранением query-параметров `?<id>`.
- **Отдельное меню «Чёрный список тегов»**: управление одиночными тегами, рейтингами (`rating:*`) и связками (`AND`) до лимита в 100 правил, быстрый поиск по списку, счётчик заполненности, двусторонняя синхронизация с аккаунтом Rule34.xxx и корректный локальный фоллбэк.
- **Безбордерный Lightbox и Reader Mode**: минималистичный встроенный **VideoPlayer** (покадровая навигация, A-B петля, регулировка скорости и громкости), режим вертикального чтения комиксов/стрипов (**Reader Mode**) с масштабированием по ширине и компактная боковая панель метаданных.
- **Изолированный вход и DPAPI-хранилище**: встроенное окно WebView2 с трёхуровневой блокировкой рекламы, всплывающих окон и сторонних доменов автоматически захватывает `api_key`, `user_id` и cookies, сохраняя их в `%APPDATA%\booruplane\secrets.json` под защитой **Windows DPAPI** и строгого **NTFS DACL**.
- **Коллекции, загрузки и прокси**: многопоточный менеджер загрузок с дедупликацией по MD5, локальные коллекции и история просмотров в SQLite (WAL), поддержка HTTP / HTTPS / SOCKS5 прокси, мастер первого запуска (4 шага), локализация **RU / EN**, темы **Flat Obsidian Dark / Light / System** и командная палитра `Ctrl+K`.

---

<details>
<summary>Галерея основных разделов и живых скриншотов приложения</summary>

<br />

Живая лента Masonry (6 колонок, сортировка «Новые», фильтр «Quest.», 87 постов; выборочное размытие карточки во 2-й колонке, 1-й ряд; ID скрыт)
![Лента Masonry в BooruPlane с сортировкой Новые](docs/screenshots/feed-newest.png)

Плавный hover-скролл длинных вертикальных стрипов (`tall_image`, 5 колонок, 120 постов, индикатор `СТРИП`, ID скрыт)
![Плавная прокрутка длинных стрипов в BooruPlane](docs/screenshots/tall-strips.png)

Управление чёрным списком тегов, связками AND (лимит 100 правил) и синхронизацией профиля
![Раздел Чёрный список тегов в BooruPlane](docs/screenshots/blacklist.png)

Настройки интерфейса, выбор узла CDN (Preferred CDN Location), прокси и LRU-кэша на диске
![Настройки BooruPlane и выбор Preferred CDN Location](docs/screenshots/settings-cdn.png)

Встроенный безбордерный VideoPlayer в Lightbox со шлейфом навигации по кадрам и тегами
![Безбордерный видеоплеер и панель тегов в Lightbox](docs/screenshots/lightbox-video.png)

Lightbox и структурированная боковая панель метаданных, художников, персонажей, коллекций и комментариев
![Боковая панель метаданных и тегов в Lightbox](docs/screenshots/lightbox-tags.png)

Избранное аккаунта и панель пакетного выделения (скачать выбранные / добавить в коллекцию; выборочное размытие трёх правых карточек, ID скрыт)
![Избранное сайта и пакетные действия в BooruPlane](docs/screenshots/favorites.png)

Многопоточный менеджер загрузок с контролем прогресса и дедупликацией по MD5
![Менеджер загрузок BooruPlane](docs/screenshots/downloads.png)

</details>

<details>
<summary>Скриншоты архитектуры безопасности, авторизации WebView2, DPAPI, онбординга и тем</summary>

<br />

Трёхуровневая архитектура защиты API, прокси booru-media:// и изоляции ключей
![Схема трёхуровневой защиты BooruPlane](docs/screenshots/security-architecture.png)

Изолированное окно авторизации WebView2 без рекламы с автозахватом API-ключа и cookies *(с маскировкой API-ключа)*
![Изолированное окно авторизации WebView2 в BooruPlane](docs/screenshots/auth-webview.png)

Локальное шифрование API-ключа, User ID и cookies через Windows DPAPI + строгий DACL *(с маскировкой ключа, ID и пути)*
![Окно статуса шифрования Windows DPAPI в BooruPlane](docs/screenshots/auth-dpapi.png)

Интерактивный мастер первого запуска (4 шага, опция «Больше не показывать» и повторный вызов из настроек)
![Окно обучения при первом запуске BooruPlane](docs/screenshots/onboarding.png)

Нативная командная палитра (Ctrl+K) для мгновенного перехода к разделам, тегам и действиям
![Командная палитра BooruPlane](docs/screenshots/command-palette.png)

Светлая тема интерфейса (Flat Obsidian Light)
![Светлая тема Flat Obsidian Light в BooruPlane](docs/screenshots/light-theme.png)

</details>

---

## Горячие клавиши

| Контекст | Клавиши | Действие |
| :--- | :--- | :--- |
| **Глобально** | `Ctrl+K` | Открыть / закрыть палитру команд (`CommandPalette`) |
| **Навигация** | `Alt+←` / `Alt+→`, `Mouse4` / `Mouse5` | История переходов назад и вперёд |
| **Интерфейс** | `[` | Свернуть / развернуть боковую панель |
| **Лента и списки** | `Ctrl+Клик`, `Shift+Клик` | Выбрать карточку или диапазон постов для пакетных действий |
| **Lightbox** | `←` / `→` или `A` / `D` *(и `Ctrl+←`/`Ctrl+→` в видео)* | Предыдущий / следующий пост |
| **Lightbox** | `I` / `R` / `F` / `S` / `Esc` | Инфо-панель · Reader Mode · Избранное · Скачать · Закрыть |
| **VideoPlayer** | `Пробел` · `J` / `L` (`←` / `→`) · `↑` / `↓` · `M` | Пауза · Перемотка · Громкость · Выкл. звук |
| **VideoPlayer** | `,` / `.` · `B` | Шаг на 1 кадр назад/вперёд · Цикл A–B |

---

## Архитектура проекта

```text
booruplane/
├── crates/
│   └── booru-core/                 # Чистое доменное ядро на Rust
│       ├── src/adapters/           # Трейт BooruAdapter, Rule34.xxx и заделы Gelbooru/Danbooru
│       ├── src/cache.rs            # Локальный дисковый LRU-кэш превью и видеофрагментов
│       ├── src/db.rs               # Хранилище SQLite (rusqlite bundled, WAL) и история
│       ├── src/download.rs         # Асинхронный менеджер загрузок и дедупликация MD5
│       ├── src/models.rs           # Общие модели, фильтры и enum-типы (паритет с TS)
│       ├── src/secrets.rs          # Windows DPAPI (CryptProtectData) + строгий NTFS DACL
│       ├── src/security.rs         # Allowlist CDN/WebView2 и маршрутизация Preferred CDN
│       └── src/util.rs             # Лёгкие парсеры HTML/XML, SHA-256 и UTC без лишних крейтов
├── src-tauri/                      # Хост Tauri v2 для Windows
│   ├── capabilities/default.json   # Ограничение прав строго окном ["main"]
│   ├── src/login_window.rs         # Изолированное WebView2-окно входа без рекламы
│   ├── src/media_proxy.rs          # Кастомный протокол booru-media:// с Range и strip=360
│   └── tauri.conf.json             # Конфигурация окна, CSP и ресурсов
├── ui/                             # Фронтенд React 19 + TypeScript + Tailwind CSS v4
│   └── src/
│       ├── components/             # MasonryFeed, LightboxModal, VideoPlayer, BlacklistView, ...
│       ├── lib/                    # Виртуализатор masonry, парсер blacklist, темы, URL
│       ├── i18n.ts                 # Полная локализация RU / EN
│       └── store.ts                # Zustand-стор и оркестрация IPC
├── scripts/
│   └── check_invariants.mjs        # Проверка паритета Rust <-> TS, CSP и секретов
└── docs/screenshots/               # Скриншоты интерфейса (ID, ключи и пути скрыты)
```

---

## Быстрый старт и сборка

### Портативный запуск (Windows x64)
1. Скачайте архив `windows-x64` со страницы [последнего релиза](https://github.com/hiez1337/booruplane/releases/latest) и распакуйте `booruplane.exe` в удобную папку.
2. Запустите `booruplane.exe` и пройдите 4 шага знакомства (при желании их можно скрыть или снова открыть в разделе *Настройки*).
3. Для доступа к приватному поиску, избранному и синхронизации чёрного списка откройте окно входа Rule34.xxx — встроенный WebView2 заблокирует рекламу и сам сохранит ключ в зашифрованное хранилище DPAPI.

### Сборка и проверка из исходников
Требования для Windows: **Rust** (stable MSVC + Windows 10/11 SDK), **Node.js 22+**, **pnpm 10+** и **Microsoft Edge WebView2**.

```powershell
# 1. Установка зависимостей фронтенда
pnpm install --frozen-lockfile
pnpm --prefix ui install --frozen-lockfile

# 2. Полная проверка: инварианты Rust<->TS, TypeScript, Clippy (-D warnings), тесты и сборка UI
pnpm verify

# 3. Сборка автономного release-бинарника Windows (target\release\booruplane.exe)
cargo build --release --locked --manifest-path src-tauri/Cargo.toml --features custom-protocol
```

---

## Безопасность и приватность

- **Zero Telemetry**: BooruPlane не отправляет телеметрию, аналитику или отчёты о сбоях; все настройки, история, коллекции и кэш хранятся исключительно локально.
- **DPAPI + DACL**: API-ключи, `user_id` и cookies шифруются средствами текущей учётной записи Windows (`%APPDATA%\booruplane\secrets.json`) с принудительным владением и ограничением прав доступа.
- **Строгие списки разрешённых доменов**: `booru-media://` проверяет целевой хост по allowlist перед запросом в сеть и сохраняет параметры `?<id>`, а встроенное окно авторизации блокирует сторонние всплывающие окна и скрипты. Подробная модель угроз описана в [SECURITY.md](SECURITY.md).

---

<div align="center">
  <sub>Распространяется под лицензией <a href="LICENSE">MIT</a> · Создано для Windows 10 и 11</sub>
</div>
