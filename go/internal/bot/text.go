package bot

import "fmt"

// Texts the bot sends; the same wording as apps/bot/src/bot.ts.
const (
	textWelcome         = "Привет! Я Recall, ваш второй мозг.\n\nПрисылайте статьи, видео, заметки, голосовые и посты. Из каждого я вытащу 1–3 главные мысли, а вы одним нажатием решите: «Беру» или «Мимо». Можно ответить своим мнением, текстом или голосом.\n\nЯ сам свяжу новые мысли со старыми, а по утрам буду возвращать то, что пора вспомнить.\n\nВеб-версия: войдите через кнопку «Войти через Telegram»."
	textHelp            = "Пришлите ссылку, текст, голосовое или перешлите пост, и я предложу из него мысли.\n\nПод каждой мыслью: «Беру», «Мимо» или «Моё мнение». Чтобы добавить мнение позже, ответьте на сообщение с мыслью.\n\nСпросите обычными словами, например: «Что я знаю про онбординг?» или «Кто знает PHP?» Вопрос не сохраняется, я отвечаю по вашей базе. То же делает /ask.\n\n/calendar — показывать встречи дня в утреннем брифинге.\n/mcp — подключить вашу базу к Claude или другому ИИ."
	textAskUsage        = "Напишите вопрос после команды, например: /ask что я сохранял про поиск?"
	textAskUnavailable  = "Вопросы к базе пока недоступны."
	textAskFailed       = "Не получилось ответить, попробуйте ещё раз через минуту."
	textUndoGone        = "Это уже отменено."
	textUndoChanged     = "Страница уже изменилась после этого, отменить нельзя."
	textLoginOK         = "Готово, вы вошли. Вернитесь в браузер, страница откроется сама."
	textLoginExpired    = "Ссылка для входа устарела. Обновите страницу входа и нажмите кнопку ещё раз."
	textUnsupported     = "Пока я умею сохранять текст, ссылки, голосовые и посты из каналов."
	textFailed          = "Не получилось сохранить, попробуйте ещё раз через минуту."
	textDuplicate       = "Это сообщение уже сохранено."
	textReminderDone    = "✅ Готово"
	textReminderHour    = "⏰ Напомню через час"
	textReminderDay     = "📅 Напомню завтра в это же время"
	textReminderGone    = "Это напоминание уже закрыто."
	textThoughtKept     = "✓ Взял"
	textThoughtSkipped  = "✕ Мимо"
	textThoughtAskTake  = "💬 Ответьте на это сообщение текстом или голосом, и я запишу ваше мнение."
	textThoughtWaitTake = "Жду ваше мнение"
	textThoughtGone     = "Эта мысль уже удалена."
	textTakeVoice       = "Расшифрую голосовое и добавлю к мысли как ваше мнение."
)

var savedText = map[string]string{
	"link":          "Ссылка сохранена. Скоро добавлю краткое содержание и теги.",
	"note":          "Заметка сохранена.",
	"voice":         "Голосовое сохранено. Расшифрую и разберу.",
	"telegram_post": "Пост сохранён.",
}

func titleOr(title string) string {
	if title == "" {
		return "без названия"
	}
	return title
}

func textDuplicateLink(title string) string {
	return fmt.Sprintf("Эта ссылка уже есть в базе: «%s».", titleOr(title))
}

func textLinks(saved, known int) string {
	out := ""
	if saved > 0 {
		out = fmt.Sprintf("Сохранил ссылки по отдельности: %d. Скоро добавлю к каждой краткое содержание и теги.", saved)
	}
	if known > 0 {
		if out != "" {
			out += "\n"
		}
		out += fmt.Sprintf("Уже были в базе: %d.", known)
	}
	return out
}

func textAmended(title string) string {
	return fmt.Sprintf("Дополнил запись «%s». Разберу её заново.", titleOr(title))
}

func textEdited(title string) string {
	return fmt.Sprintf("Обновил запись «%s». Разберу её заново.", titleOr(title))
}

func textTakeSaved(title string) string {
	return fmt.Sprintf("💬 Записал ваше мнение к мысли «%s».", title)
}

func textUndone(summary string) string { return "↩️ Отменил: " + summary }

const (
	textMCPUnavailable = "Подключение других ИИ пока не настроено."
	textMCPOff         = "Готово: доступ других ИИ к вашей базе выключен."
)

func textMCPToken(url, token string) string {
	return "Подключите Recall к Claude, ChatGPT или редактору как MCP-сервер (только чтение):\n\n" +
		"Адрес: " + url + "\nЗаголовок: Authorization: Bearer " + token + "\n\n" +
		"Это ключ к вашей базе: не пересылайте его. Новый /mcp заменяет старый ключ, /mcp off выключает доступ."
}

const (
	textCalendarUnavailable = "Подключение календаря пока не настроено."
	textCalendarUsage       = "Пришлите секретную ссылку на календарь после команды: /calendar https://…\n\nGoogle Календарь: Настройки → ваш календарь → «Закрытый адрес в формате iCal». iCloud: поделиться календарём → «Публичный календарь» → скопировать ссылку.\n\nУтром я покажу встречи дня и что знаю о людях на них. /calendar off отключит календарь."
	textCalendarOff         = "Календарь отключён."
	textCalendarBad         = "Не получилось прочитать календарь по этой ссылке. Проверьте, что это ссылка iCal (.ics), и пришлите ещё раз."
)

func textCalendarOn(today int) string {
	return fmt.Sprintf("Календарь подключён. Сегодня в нём встреч: %d. Утром покажу встречи дня в брифинге. Ссылку лучше удалить из чата: она даёт доступ к календарю.", today)
}
