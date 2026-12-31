# Выпуск языкового приложения в App Store

На примере чешского (`cs`). Для другого языка замени `cs` на его код. SlovakGO собирается как раньше, без `APP`.

## Где что лежит

| Что | Где |
| --- | --- |
| Имя, цвета, буква на иконке, языки, версия и номер сборки | `apps/brands.json` |
| Bundle ID, подписки, Apple ID, число бесплатных уроков | `shared/apps.ts` |
| Тексты, где назван язык или страна | `src/brand.ts` |
| Иконка, заставка, персонажи | `apps/cs/`, рисует `python3 scripts/brand-assets.py cs` |
| Проект Xcode | `ios-cs/`, делается из `ios/` при сборке, в git его нет |
| Уроки | `courses/cs/` |
| Тексты для App Store | `courses/cs/store/LISTING.md` |

Править Swift-код и настройки Xcode нужно в `ios/`: `ios-cs/` каждый раз создаётся заново. Если `ios/` изменилось так, что скрипт не может подставить имя или Bundle ID, сборка остановится с ошибкой.

## 1. Сервер, один раз

1. Влить PR по порядку, сделать резервную копию Turso и проверить SlovakGO (`docs/MULTI-APP.md`, «Выкатка»).
2. Админка → «Чеська з нуля» → «Масовий імпорт». Должно быть 3500 уроков. Если 0, сервер не видит файлы `courses/cs/dist`.
3. «Розгорнути курс» → «Завантажити й відкрити учням». Перед первым курсом кнопка сама сохранит копию пользователей и подготовит базу.

## 2. Apple Developer и App Store Connect

1. App ID `sk.slovakgo.cs` в той же команде, что SlovakGO. Включить Sign in with Apple и Push Notifications.
2. Профиль App Store с именем `Czech from Zero App Store` (это имя записано в `apps/brands.json`).
3. Новое приложение, основной язык украинский. Названия и описания: `courses/cs/store/LISTING.md`.
4. Группа подписок и две подписки: `sk.slovakgo.cs.plus.monthly` и `sk.slovakgo.cs.plus.yearly`. Цены ниже, в разделе «Цены».
5. Скопировать Apple ID приложения (App Information) в `shared/apps.ts` → `cs.apple.appId` и выкатить сервер. Без него настоящие покупки не подтвердятся.
6. App Store Server Notifications (Production и Sandbox): `https://app.slovakgo.sk/api/billing/apple/notifications`.

## 3. Сборка

```sh
npm ci
APP=cs IOS_PUSH_ENABLED=1 IOS_PUSH_ENVIRONMENT=production npm run ios:sync
open ios-cs/App/App.xcodeproj
```

Флаги push такие же, как для SlovakGO: см. `docs/IOS-EXPERIENCE.md`. Дальше архив, подпись с entitlements и загрузка — как в `docs/APP-STORE-HANDOFF.md`, но с путями `ios-cs/`:

```sh
xcodebuild -project ios-cs/App/App.xcodeproj -scheme App -configuration Release \
  -destination 'generic/platform=iOS' -archivePath ios-build/Czech.xcarchive \
  DEVELOPMENT_TEAM=6TU82NKL53 CODE_SIGNING_ALLOWED=NO archive
codesign --force --sign - --entitlements ios-cs/App/App/Release.entitlements \
  ios-build/Czech.xcarchive/Products/Applications/App.app
```

Перед каждой следующей загрузкой увеличить `ios.build` в `apps/brands.json`.

## 4. Проверить на iPhone через TestFlight

- [ ] Имя под иконкой помещается. Если обрезано, укоротить имя в `apps/brands.json`.
- [ ] Регистрация по email и через Apple. Тот же email, что в SlovakGO, создаёт отдельный аккаунт.
- [ ] Первый урок на украинском, русском, английском и вьетнамском.
- [ ] Покупка и восстановление через Sandbox. В админке у пользователя метка «Чеська».
- [ ] Напоминание и push.

## 5. Перед отправкой на ревью, решает владелец

- [ ] Политика конфиденциальности дополнена новыми приложениями: `https://www.slovakgo.sk/privacy` и `/privacy-en`. Владелец должен прочитать и одобрить текст. В App Store Connect указать `/privacy` для украинской и русской страниц, `/privacy-en` для остальных.
- [ ] App Privacy. Meta SDK в новых приложениях выключен, запроса на отслеживание нет, поэтому ответ о рекламном отслеживании отличается от SlovakGO.
- [ ] Скриншоты на каждом языке, демо-аккаунт для ревью.
- [ ] Для ревью стоит написать, что это отдельный курс другого языка со своими уроками: Apple не любит одинаковые приложения.

## Цены

Месячную цену назначил владелец 31.12.2026. Годовая рассчитана с той же скидкой, что в SlovakGO (около 40%).

| | Цена | Пробный период |
| --- | --- | --- |
| Месяц | €6.99 | 3 дня |
| Год | €49.99 | 3 дня |

Базовую страну выбрать ту же, что у SlovakGO (Словакия), остальные цены Apple пересчитает сам. Приложение берёт цены из App Store, в коде их менять не нужно. Без подписки открыты 20 уроков (`freeLessons` в `shared/apps.ts`).

## Отличия польского и немецкого

| | Чешский | Польский | Немецкий |
| --- | --- | --- | --- |
| Bundle ID | `sk.slovakgo.cs` | `sk.slovakgo.pl` | `sk.slovakgo.de` |
| Профиль | Czech from Zero App Store | Polish from Zero App Store | German from Zero App Store |
| Уровни | A0–C2, 3500 уроков | A0–C2, 3500 уроков | A0–B2, 2880 уроков |
| Интерфейс | uk, ru, en, vi | uk, ru, en | uk, ru, en |
| Проверка уроков | владелец, 31.12.2026 | владелец, 31.12.2026 | владелец, 31.12.2026 |

В немецком курсе нет C1 и C2 и ещё 12 юнитов: A0 u015; B1 u049–051; B2 u009–012 и u047–050. Приложение показывает уровни до B2 (`topLevel` в `src/brand.ts`). Когда появятся C1 и C2, поменять там же.

Озвучки нет ни в одном из трёх новых курсов, и заданий на слух тоже: уроки рассчитаны на текст. Поэтому в описаниях и на скриншотах звук не обещать.

## Добавить ещё язык

1. Курс в `courses/<код>/` по `courses/README.md`, запись в `courses/*/course.json`.
2. Код в `APP_IDS` и блок в `APPS` (`shared/apps.ts`).
3. Блок в `apps/brands.json`, затем `python3 scripts/brand-assets.py <код>`.
4. Блок в `src/brand.ts`: приветствие и формы слов.
5. `npm test`: тест проверит, что ученик нигде не увидит словацкого и что проект Xcode собирается целиком.
6. `APP=<код> npm run ios:sync`.
