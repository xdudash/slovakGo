# Типы заданий: 25

Каждый пример рабочий: проверен настоящим импортом и проверкой ответов приложения. Поля другие использовать нельзя.

Общие поля любого задания: `type`, `instruction` (украинский), `why` (украинский, 10-160 знаков, как сказал бы друг).

`right` это верный ответ (строка, а для `multiple_select` список), `wrong` это 2-3 неверных. Порядок вариантов перемешивает сборка, буквы a/b/c не писать и в `why` на них не ссылаться.

## Узнавание

### 1. `single_choice` (с A0)

Один верный ответ. Значение слова, форма, вывод.

```json
{"type": "single_choice", "instruction": "Що означає слово «sleva»?", "right": "знижка", "wrong": ["сливи", "злива"], "why": "Sleva — це знижка: у магазині бачиш «Sleva 30 %». Злива чеською — liják."}
```

### 2. `multiple_select` (с A0)

Несколько верных. Количество верных сборка дописывает сама.

```json
{"type": "multiple_select", "instruction": "Обери все, що можна купити в «lékárna».", "right": ["náplast", "teploměr"], "wrong": ["jízdenka", "známka", "chleba"], "why": "У lékárna (аптеці) продають náplast (пластир) і teploměr (термометр)."}
```

### 3. `true_false` (с A0)

Одно утверждение, при желании с коротким текстом.

```json
{"type": "true_false", "instruction": "Прочитай і виріши: правда чи неправда.", "text": "Obchod má otevřeno od 8 do 20 hodin. V neděli má zavřeno.", "statement": "У неділю магазин відчинений.", "answer": false, "why": "V neděli má zavřeno: у неділю зачинено."}
```

### 4. `true_false_list` (с A1)

3-5 утверждений к одному тексту.

```json
{"type": "true_false_list", "instruction": "Прочитай текст і оціни кожне твердження.", "text": "Olena bydlí v Brně. Pracuje v kavárně. Ráno jezdí do práce tramvají.", "true": ["Олена живе в Брно.", "Вона їздить трамваєм."], "false": ["Вона працює в лікарні."], "why": "Kavárna — це кав’ярня, а лікарня чеською nemocnice."}
```

### 5. `matching` (с A0)

4-6 пар. Не только перевод: начало и конец фразы, вопрос и ответ, сочетания слов.

```json
{"type": "matching", "instruction": "З’єднай початок фрази з кінцем.", "pairs": [["Dám si", "kávu"], ["Jedu", "autobusem"], ["Čekám na", "zastávce"], ["Platím", "kartou"]], "why": "Так кажуть разом: dát si kávu, jet autobusem, čekat na zastávce, platit kartou."}
```

### 6. `drag_to_category` (с A0)

2-3 группы, 5-9 карточек. Ключ в `groups` ученик видит на экране.

```json
{"type": "drag_to_category", "instruction": "Що до чого?", "groups": {"Їжа": ["chléb", "sýr", "jablko"], "Напої": ["káva", "voda", "čaj"]}, "why": "Káva, voda, čaj: це п’ють. Решту їдять."}
```

## Форма и ввод

### 7. `dropdown_blank` (с A0)

`[верно|неверно|неверно]`: первым всегда верный, сборка перемешает.

```json
{"type": "dropdown_blank", "instruction": "Обери правильну форму.", "sentence": "Každý den [jezdím|jezdí|jezdíš] do práce [tramvají|tramvaj].", "why": "Про себе: jezdím. На чому: tramvají."}
```

### 8. `fill_blank` (с A0)

Один пропуск `___`. Инструкция обязана однозначно называть, что вписать.

```json
{"type": "fill_blank", "instruction": "Напиши чеською слово «завтра».", "sentence": "Přijdu ___ v osm.", "answers": ["zítra"], "hint": "П’ять літер, починається на z.", "why": "Завтра чеською — zítra, з довгим í."}
```

### 9. `cloze_text` (с A1)

2-4 пропуска `{ответ}` или `{ответ|вариант}`. Подсказку приложение здесь не показывает, поэтому всё нужное пиши в инструкции.

```json
{"type": "cloze_text", "instruction": "Заповни пропуски короткими словами.", "text": "Jmenuju {se} Petro. Jsem {z} Ukrajiny a bydlím {v} Praze.", "why": "Jmenuju se — мене звати; z Ukrajiny — звідки; v Praze — де."}
```

### 10. `word_bank` (с A0)

3-5 предложений с `{ответ}` и 1-3 лишних слова. Каждое слово подходит только в одно место.

```json
{"type": "word_bank", "instruction": "Встав слова з банку. Одне слово зайве.", "sentences": ["Mám {hlad}, chci oběd.", "Mám {žízeň}, chci vodu.", "Je mi {zima}, zavři okno."], "extra": ["teplo"], "why": "Hlad — голод, žízeň — спрага, zima — холодно. Teplo означало б, що тепло."}
```

### 11. `sentence_builder` (с A0)

Слова в предложение. `context` называет первое слово, потому что порядок в чешском свободный.

```json
{"type": "sentence_builder", "instruction": "Склади речення.", "context": "Скажи, що завтра працюєш до п’ятої. Почни зі слова «Zítra».", "sentence": "Zítra pracuju do pěti.", "why": "Після Zítra одразу кажемо, що робимо, а час у кінці: do pěti."}
```

### 12. `find_error` (с A1)

`[ошибка>верно]`, ровно одно слово, не перед запятой.

```json
{"type": "find_error", "instruction": "Знайди слово з помилкою.", "sentence": "Můj bratr [pracuju>pracuje] v Praze.", "why": "Bratr — це він, тому pracuje. Форма pracuju — тільки для «я»."}
```

### 13. `correct_error` (с A2)

Переписать предложение целиком. Инструкция говорит, какого рода ошибка.

```json
{"type": "correct_error", "instruction": "Одне слово має не ту форму. Напиши речення правильно.", "sentence": "Jdu do škola.", "answers": ["Jdu do školy."], "why": "Іду куди: do školy."}
```

### 14. `transformation` (с A1)

Изменить фразу по точному указанию: лицо, время, число, вежливость.

```json
{"type": "transformation", "instruction": "Зміни «я» на «ми».", "source": "Mám nový byt.", "answers": ["Máme nový byt."], "why": "Про себе: mám. Про нас: máme."}
```

## Разговор

### 15. `dialogue_choose_reply` (с A0)

Ответить на реплику.

```json
{"type": "dialogue_choose_reply", "instruction": "Обери природну відповідь.", "dialogue": [["Pokladní", "Máte naši kartu?"]], "right": "Ne, nemám.", "wrong": ["Ano, jsem.", "Není zač."], "why": "Питають Máte...? Відповідаємо mám або nemám."}
```

### 16. `dialogue_order` (с A0)

3-5 реплик. Порядок должен быть единственно возможным.

```json
{"type": "dialogue_order", "instruction": "Віднови порядок реплік.", "lines": ["Prodavačka: Dobrý den, co si dáte?", "Zákazník: Jednu kávu, prosím.", "Prodavačka: Ještě něco?", "Zákazník: Ne, to je všechno."], "why": "Спочатку питають, що ти візьмеш, потім — чи ще щось, а «to je všechno» закриває замовлення."}
```

### 17. `branching_dialogue` (с A1)

3-5 шагов живого разговора: врач, начальник, хозяин квартиры.

```json
{"type": "branching_dialogue", "instruction": "Запишися до лікаря телефоном.", "steps": [{"speaker": "Sestra", "cs": "Ordinace, dobrý den.", "right": "Dobrý den, chci se objednat.", "wrong": ["Ahoj, co děláš?", "Na shledanou."]}, {"speaker": "Sestra", "cs": "Hodí se vám pondělí v devět?", "right": "Ano, to se mi hodí.", "wrong": ["Mám devět roků.", "Včera jsem byl v Brně."]}, {"speaker": "Sestra", "cs": "Jak se jmenujete?", "right": "Petro Bondar.", "wrong": ["Jsem z Ukrajiny.", "Bolí mě hlava."]}], "success": "Тебе записано на понеділок, 9:00.", "why": "Objednat se — записатися на прийом. Hodí se vám? — вам підходить?"}
```

### 18. `natural_phrase` (с A0)

Самая естественная фраза для ситуации. Сюда же переезжает вежливость и стиль.

```json
{"type": "natural_phrase", "instruction": "Яка фраза звучить найприродніше?", "situation": "У трамваї ти випадково наступив комусь на ногу.", "right": "Promiňte!", "wrong": ["Není zač!", "Na zdraví!"], "why": "Promiňte — вибачте. Není zač кажуть у відповідь на подяку."}
```

### 19. `hidden_meaning` (с A2)

Что человек имеет в виду. Сюда же переезжает тон.

```json
{"type": "hidden_meaning", "instruction": "Що людина насправді має на увазі?", "context": "Ти говориш телефоном у потязі. Сусід каже: «Tohle je tichý oddíl.»", "right": "Просить припинити розмову", "wrong": ["Хвалить тихий потяг", "Питає, чи вільне місце"], "why": "Tichý oddíl — тихе купе, де не розмовляють. Це ввічливе прохання."}
```

## Чтение и жизнь

### 20. `reading_comprehension` (с A1)

Связный текст и 2-4 вопроса.

```json
{"type": "reading_comprehension", "instruction": "Прочитай оголошення й дай відповіді.", "text": "Pronajmu byt 2+kk v Plzni, 45 m². Nájem 13 000 Kč, poplatky 3 000 Kč. Volný od 1. března.", "questions": [{"q": "Скільки платити щомісяця разом?", "right": "16 000 Kč", "wrong": ["13 000 Kč", "3 000 Kč"]}, {"q": "Коли можна заселитися?", "right": "1 березня", "wrong": ["1 травня", "1 лютого"]}], "why": "Nájem — оренда, poplatky — комунальні. Разом 16 000. Březen — березень."}
```

### 21. `meaning_in_context` (с A1)

Значение выделенной фразы. `target` дословно стоит в `context`.

```json
{"type": "meaning_in_context", "instruction": "Що означає виділена фраза?", "context": "Dneska nemůžu, mám toho moc.", "target": "mám toho moc", "right": "маю багато справ", "wrong": ["маю багато грошей", "мені дуже боляче"], "why": "Mít toho moc — бути дуже зайнятим."}
```

### 22. `real_document` (с A0)

Договор, анкета, выписка, квитанция.

```json
{"type": "real_document", "instruction": "Прочитай виписку з договору.", "title": "Pracovní smlouva", "fields": [["Pracovní pozice", "skladník"], ["Nástup", "1. 2. 2027"], ["Zkušební doba", "3 měsíce"], ["Mzda", "165 Kč za hodinu"]], "question": "Скільки триває випробувальний термін?", "right": "3 місяці", "wrong": ["1 місяць", "2 місяці"], "why": "Zkušební doba — випробувальний термін: 3 měsíce."}
```

### 23. `real_message` (с A0)

SMS, e-mail, объявление.

```json
{"type": "real_message", "instruction": "Прочитай повідомлення й обери правильний висновок.", "sender": "Balíkovna", "body": "Vaše zásilka je připravena k vyzvednutí. Kód: 4821. Uložena do 14. 1.", "question": "Що треба зробити?", "right": "забрати посилку до 14 січня", "wrong": ["чекати на кур’єра вдома", "оплатити 4821 крону"], "why": "Připravena k vyzvednutí — готова до видачі. 4821 — це код, а не ціна."}
```

### 24. `real_schedule` (с A0)

Часы работы, расписание.

```json
{"type": "real_schedule", "instruction": "Подивись на години прийому.", "title": "Úřad: úřední hodiny", "rows": [["Pondělí", "8:00 - 17:00"], ["Úterý", "zavřeno"], ["Středa", "8:00 - 17:00"], ["Čtvrtek", "8:00 - 12:00"]], "question": "Ти вільний лише після 14:00. Коли йти?", "right": "у понеділок або середу", "wrong": ["у вівторок", "у четвер"], "why": "Після 14:00 установа працює в pondělí та středa. Úterý — зачинено, čtvrtek — до 12:00."}
```

### 25. `real_menu` (с A0)

Меню, ценник, прайс.

```json
{"type": "real_menu", "instruction": "Подивись на меню й дай відповіді.", "items": [["Polévky", "česnečka", "55 Kč"], ["Hlavní jídla", "svíčková", "189 Kč"], ["Hlavní jídla", "smažený sýr", "165 Kč"], ["Nápoje", "kofola 0,3 l", "42 Kč"]], "questions": [{"q": "Ти не їси м’яса. Яку основну страву обрати?", "right": "smažený sýr", "wrong": ["svíčková", "kofola"]}, {"q": "Скільки коштують суп і напій разом?", "right": "97 Kč", "wrong": ["87 Kč", "107 Kč"]}], "why": "Svíčková — яловичина з соусом. Česnečka 55 + kofola 42 = 97 Kč."}
```

## Новые форматы на этих же типах

Новых типов в приложении они не требуют. Используй их, чтобы уроки не были одинаковыми.

| Формат | Тип | Что делает ученик |
|---|---|---|
| Ложные друзья | `single_choice`, `matching` | úžasný это «чудовий», а не «жахливий» |
| Знак меняет смысл | `dropdown_blank`, `drag_to_category` | byt или být, pas или pás |
| Ошибка украинца | `find_error`, `correct_error` | находит кальку: «Já jsem Petro jmenuju» |
| Вопрос и ответ | `matching` | соединяет вопрос с ответом, а не слово с переводом |
| Что сделать дальше | `real_message`, `real_document` | решает: прийти, доплатить, позвонить, подождать |
| Посчитай | `real_menu`, `real_schedule` | складывает цены, выбирает подходящее время |
| Заполни анкету | `cloze_text` | вписывает данные вымышленного человека, указанные в инструкции |
| Ответь на SMS | `dialogue_choose_reply`, `transformation` | выбирает или пишет короткий ответ |

## Что убрано и почему

| Тип | Причина | Чем заменить |
|---|---|---|
| `register` | граница «нейтральный или формальный» размыта | `natural_phrase` с конкретной ситуацией |
| `tone` | без звука тон угадывают | `hidden_meaning` |
| `sentence_order` | дубль `sentence_builder`, но отвергает верный другой порядок и отдельно требует нажать точку | `sentence_builder` |
| `drag_to_blank` | дубль `dropdown_blank` | `dropdown_blank` |
| `collocation` | на экране то же самое, что `matching` | `matching` |
| `image_match` | нет картинок | позже |
| `listen_choice`, `listen_true_false`, `listen_fill`, `dictation` | нет аудио | второй этап, когда будет озвучка |
| 10 старых типов (`typing`, `match_pairs`, `choose_response` и другие) | старый формат | новые типы выше |
