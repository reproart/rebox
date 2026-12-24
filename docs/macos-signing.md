# Подпись и заверение Rebox для macOS

_24 декабря 2026. Шаги Apple и electron-builder сверены с их документацией (ссылки в конце). Сборка Rebox с настоящим
сертификатом ещё ни разу не запускалась, поэтому первую подписанную сборку проверяйте по шагу 9._

## Что это даёт

- Приложение открывается без «повреждено» / «не удаётся проверить», команда `xattr -cr` больше не нужна.
- macOS надёжно узнаёт Rebox от версии к версии: разрешения (локальная сеть, микрофон, связка ключей) не слетают
  после обновления, и работают системные уведомления.

**Подпись** (code signing) говорит, кто собрал приложение. **Заверение** (notarization) — это проверка собранного
приложения на серверах Apple; без него Gatekeeper всё равно не пустит программу, скачанную из интернета.

## Что понадобится

- Платное участие в **Apple Developer Program** и роль **Account Holder** (только она может выпустить сертификат
  Developer ID; у личной учётной записи это вы сами).
- Включённая **двухфакторная аутентификация** Apple ID.
- Любой Mac: на нём создаётся закрытый ключ.
- Права администратора в репозитории `reproart/rebox`.
- Около получаса работы, плюс время заверения в сборке (обычно меньше часа, у новых учётных записей первый раз
  бывает дольше).

> **Важная дата.** Прежний промежуточный центр «Developer ID Certification Authority» истекает **1 февраля 2027**:
> его сертификатами после этого нельзя подписывать. Новый сертификат выпускайте в цепочке **G2** (шаг 3).

## Шаг 0. Проверьте, нет ли уже подходящего сертификата

В Терминале:

```bash
security find-identity -v -p codesigning
```

Нужна строка вида `Developer ID Application: Имя (XXXXXXXXXX)`. Сертификаты «Apple Development», «Apple
Distribution», «Mac Developer» не подходят.

Если такая строка есть, откройте **Связку ключей** (Spotlight → «Keychain Access»), выберите этот сертификат, раскройте
**Issuer Name** и посмотрите **Organizational Unit**:

- `G2` — сертификат годен, переходите к шагу 5;
- `Apple Certification Authority` — это старая цепочка, выпустите новый (шаги 1–4).

## Шаг 1. Создайте запрос на сертификат (CSR)

1. Откройте **Связку ключей**.
2. Меню **Keychain Access → Certificate Assistant → Request a Certificate from a Certificate Authority**
   («Ассистент сертификации → Запросить сертификат у бюро сертификации»).
3. **User Email Address** — ваш email.
4. **Common Name** — любое понятное имя ключа, например `Rebox Developer ID`.
5. **CA Email Address** — оставьте пустым.
6. Выберите **Saved to disk** («Сохранён на диске») и **Continue**.

Получится файл `CertificateSigningRequest.certSigningRequest`. Закрытый ключ при этом остаётся в связке ключей этого
Mac — экспортировать сертификат (шаг 5) можно только отсюда.

## Шаг 2. Откройте раздел сертификатов

[developer.apple.com/account/resources](https://developer.apple.com/account/resources) → **Certificates** → кнопка
**+**.

## Шаг 3. Выпустите сертификат Developer ID Application

1. В разделе **Software** выберите **Developer ID** → **Continue**.
2. Тип: **Developer ID Application** (Installer нужен только для `.pkg`, у нас `.dmg`).
3. Промежуточный центр (Intermediary): **G2 Sub-CA (Xcode 11.4.1 or later)**. Другой вариант может выдать сертификат
   от истекающего центра.
4. **Choose File** → ваш `.certSigningRequest` → **Continue** → **Download**.

Одновременно можно держать не больше пяти таких сертификатов.

## Шаг 4. Установите его

Дважды щёлкните скачанный `.cer`. Он появится в связке ключей в разделе **My Certificates** («Мои сертификаты») вместе
с закрытым ключом. Проверьте той же командой из шага 0.

Если сертификат помечен как недоверенный, установите промежуточный **Developer ID - G2** со страницы
[apple.com/certificateauthority](https://www.apple.com/certificateauthority/).

## Шаг 5. Экспортируйте сертификат с ключом в `.p12`

1. Связка ключей → связка **login** → вкладка **My Certificates**.
2. Правый клик по `Developer ID Application: …` → **Export**.
3. Формат **Personal Information Exchange (.p12)**. Если он недоступен, вы выбрали сертификат без ключа — берите из
   «My Certificates».
4. Задайте надёжный пароль (он понадобится в шаге 8).

Сохраните файл **вне папки репозитория**. Это ваша подпись: кто получил файл и пароль, может подписывать программы от
вашего имени.

## Шаг 6. Узнайте Team ID

[developer.apple.com/account](https://developer.apple.com/account) → **Membership details** → **Team ID** (10 знаков).
Он же стоит в скобках в названии сертификата.

## Шаг 7. Создайте пароль для приложений

Обычный пароль Apple ID не подойдёт.

1. [account.apple.com](https://account.apple.com) → **Sign-In and Security** → **App-Specific Passwords**.
2. **Generate an app-specific password**, название, например `rebox-notary`.
3. Сохраните пароль вида `xxxx-xxxx-xxxx-xxxx`: второй раз его не покажут.

Если сменить основной пароль Apple ID, все пароли для приложений отзываются — тогда создайте новый и обновите секрет.

## Шаг 8. Добавьте пять секретов в GitHub

Репозиторий → **Settings → Secrets and variables → Actions → New repository secret**. Названия должны совпадать точно.

| Секрет | Значение |
|---|---|
| `CSC_LINK` | файл `.p12` в виде base64, одной строкой |
| `CSC_KEY_PASSWORD` | пароль от `.p12` (шаг 5) |
| `APPLE_ID` | email вашего Apple ID |
| `APPLE_ID_PASS` | пароль для приложений (шаг 7) |
| `APPLE_TEAM_ID` | Team ID (шаг 6) |

Base64 сразу в буфер обмена (подставьте путь к своему файлу):

```bash
base64 -i ~/Desktop/developer-id.p12 | pbcopy
```

Если установлен [GitHub CLI](https://cli.github.com) и вы в нём авторизованы, можно без буфера обмена:

```bash
base64 -i ~/Desktop/developer-id.p12 | gh secret set CSC_LINK -R reproart/rebox
```

```bash
gh secret set CSC_KEY_PASSWORD -R reproart/rebox
```

Вторая команда спросит значение сама; так же задаются остальные три.

Значения секретов не присылайте в чаты и не пишите в файлы репозитория. После добавления удалите `.p12` с рабочего
стола или уберите в надёжное место (менеджер паролей).

В коде ничего менять не нужно: когда есть `CSC_LINK`, сборка подписывает приложение вашим сертификатом с hardened
runtime и отправляет на заверение (`.erb/scripts/notarize.js`). Без секретов всё работает как раньше.

## Шаг 9. Пробная сборка без релиза

1. GitHub → **Actions → Build → Run workflow** → ветка `main` → **Run workflow**. Такой запуск ничего не публикует.
2. В задаче **macos**, шаг **Package dmg**, должны быть:
   - строка `signing` с `identityName=Developer ID Application: …` (не `-`);
   - `[Notarize] start macOS notarization` — дважды, для arm64 и x64;
   - **не должно быть** `Skipping notarizing step`.
3. Скачайте артефакт **rebox-macos**, установите нужный `.dmg` (arm64 для Apple Silicon) и перетащите Rebox в
   «Программы».
4. Проверьте:

```bash
spctl -a -vv /Applications/Rebox.app
```

Ожидается `accepted` и `source=Notarized Developer ID`.

```bash
codesign --verify --deep --strict --verbose=2 /Applications/Rebox.app
```

```bash
xcrun stapler validate /Applications/Rebox.app
```

(`xcrun` есть после установки инструментов командной строки: `xcode-select --install`.)

## Шаг 10. Первый запуск и проверка

Что macOS может спросить:

- доступ к **«rebox Safe Storage»** в связке ключей — нажмите **Always Allow**, иначе сохранённые ключи API не
  прочитаются;
- доступ к **локальной сети** — разрешите;
- **микрофон** — при первом голосовом вводе.

Подписанная сборка работает с hardened runtime, которого у прежних не было, поэтому пройдите по тому, что грузит
нативный код:

- чат с облачным провайдером и с сервером в локальной сети;
- база знаний: добавить файл и задать вопрос;
- голосовой ввод;
- открыть EPUB и PDF;
- инструменты Files и, если пользуетесь, свои MCP-серверы и команды shell. Команды, управляющие другими программами
  через AppleScript (`osascript`), под hardened runtime могут получить отказ — напишите, если это нужно.

## Шаг 11. Релиз

Если всё в порядке, поставьте тег как обычно — релиз соберётся уже подписанным. После этого напишите мне: в README и в
заметках к выпускам сейчас сказано, что сборки macOS не подписаны, это надо поправить.

## Если что-то не получилось

| Что видно | Что сделать |
|---|---|
| `Skipping notarizing step` | не задан один из `APPLE_ID`, `APPLE_ID_PASS`, `APPLE_TEAM_ID`, или опечатка в названии секрета |
| сборка пишет `-c.mac.identity=-` | секрет `CSC_LINK` пуст или назван иначе |
| ошибка чтения `CSC_LINK` | base64 обрезан или с лишними символами — повторите команду из шага 8 |
| `MAC verification failed` | неверный `CSC_KEY_PASSWORD` |
| `unable to build chain to self-signed root` | не хватает промежуточного Developer ID G2 (шаг 4) |
| notarytool: `401` / `Invalid credentials` | нужен пароль для приложений, а не обычный; проверьте `APPLE_ID` и Team ID |
| notarytool: `403` / про соглашения | примите новые соглашения на developer.apple.com/account |
| статус `Invalid` | Apple отклонила сборку; причины — в журнале заверения (команда ниже) |

Журнал заверения (идентификатор отправки есть в логе сборки):

```bash
xcrun notarytool log <submission-id> --apple-id <email> --team-id <TEAMID>
```

Пароль для приложений команда спросит сама.

## Срок действия и безопасность

- Apple пишет, что сертификаты цепочки G2 **действуют год** и продлеваются ежегодно. Уже выпущенные подписанные
  версии продолжают запускаться после истечения; новый сертификат нужен, чтобы подписывать следующие. Обновление —
  это шаги 1–5 и замена `CSC_LINK` / `CSC_KEY_PASSWORD`. Поставьте себе напоминание.
- Если `.p12` или пароль утекли, отзовите сертификат на сайте Apple. Учтите: подписанные отозванным сертификатом
  версии перестанут запускаться.
- Репозиторий публичный: секреты в нём не видны, но **имя или организация из сертификата** будут видны всем, кто
  скачает приложение.
- Для Outbox (`reproart/outbox`) секреты задаются отдельно, в его репозитории.

## Подписать на своём Mac, без GitHub (по желанию)

Если сертификат уже в связке ключей, electron-builder найдёт его сам:

```bash
pnpm install --frozen-lockfile
```

```bash
pnpm run build
```

```bash
export APPLE_ID="you@example.com" APPLE_TEAM_ID="XXXXXXXXXX"
```

```bash
read -s "APPLE_ID_PASS?App-specific password: " && export APPLE_ID_PASS
```

```bash
npx electron-builder --publish never --mac dmg --arm64
```

`read -s` (синтаксис zsh) не оставляет пароль в истории команд.

## Источники

- [Create Developer ID certificates](https://developer.apple.com/help/account/certificates/create-developer-id-certificates/)
- [Replace Developer ID certificates (про G2 и 1 февраля 2027)](https://developer.apple.com/help/account/certificates/replace-developer-id-certificates/)
- [Create a certificate signing request](https://developer.apple.com/help/account/certificates/create-a-certificate-signing-request/)
- [App-specific passwords](https://support.apple.com/en-us/102654)
- [Notarizing macOS software before distribution](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution)
- [electron-builder: code signing macOS](https://www.electron.build/docs/features/code-signing/code-signing-mac/)
