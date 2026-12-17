package bot

import (
	"context"
	"errors"
	"log/slog"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/chollak/recall/go/internal/calendar"
	"github.com/chollak/recall/go/internal/logx"
	"github.com/chollak/recall/go/internal/store"
	"github.com/chollak/recall/go/internal/telegram"
	"github.com/jackc/pgx/v5/pgxpool"
)

// API is the part of the Telegram client the bot uses.
type API interface {
	Reply(ctx context.Context, chatID, replyTo int64, text string) (int64, error)
	Edit(ctx context.Context, chatID, messageID int64, text string) error
	EditButtons(ctx context.Context, chatID, messageID int64, text string, buttons [][]telegram.Button) error
	AnswerCallback(ctx context.Context, queryID, text string) error
	Typing(ctx context.Context, chatID int64) error
}

// Asker answers a question over the user's base, as ready-to-send text.
type Asker func(ctx context.Context, userID, question string) (string, error)

// Handler turns updates into records and answers. New records are saved with status new;
// the items job picks them up within seconds, so nothing is queued here.
type Handler struct {
	DB  *pgxpool.Pool
	API API
	Log *slog.Logger
	// Ask answers /ask; nil: /ask says it is unavailable.
	Ask Asker
	Now func() time.Time
	// MCPURL is the public address of the MCP server; "" turns /mcp off.
	MCPURL string
	// Calendar checks and seals a calendar link; nil turns /calendar off.
	Calendar *calendar.Source
}

const loginPrefix = "login_"

var errNoSender = errors.New("update without sender")

var (
	reminderAction = regexp.MustCompile(`^rem:(done|hour|day):([0-9a-f-]{36})$`)
	thoughtAction  = regexp.MustCompile(`^th:(keep|skip|take):([0-9a-f-]{36})$`)
	undoAction     = regexp.MustCompile(`^act:undo:([0-9a-f-]{36})$`)
	command        = regexp.MustCompile(`^/([a-z]+)(?:@\w+)?(?:\s+([\s\S]*))?$`)
)

func (h *Handler) now() time.Time {
	if h.Now != nil {
		return h.Now()
	}
	return time.Now()
}

// Handle processes one update. Only private chats are handled; groups are ignored. A
// failure is logged once here and the person is told to try again.
func (h *Handler) Handle(ctx context.Context, u Update) {
	ctx = logx.With(ctx, logx.Fields{RequestID: "tg-" + itoa(u.UpdateID)})
	var chat int64
	var err error
	switch {
	case u.Message != nil && u.Message.Chat.Type == "private":
		chat = u.Message.Chat.ID
		h.Log.InfoContext(ctx, "update received", "update_id", u.UpdateID, "kind", messageKind(u.Message))
		err = h.message(ctx, u.Message)
	case u.EditedMessage != nil && u.EditedMessage.Chat.Type == "private" && u.EditedMessage.Text != "":
		chat = u.EditedMessage.Chat.ID
		h.Log.InfoContext(ctx, "update received", "update_id", u.UpdateID, "kind", "edited_message")
		err = h.edited(ctx, u.EditedMessage)
	case u.CallbackQuery != nil && u.CallbackQuery.Message != nil && u.CallbackQuery.Message.Chat.Type == "private":
		chat = u.CallbackQuery.Message.Chat.ID
		h.Log.InfoContext(ctx, "update received", "update_id", u.UpdateID, "kind", "callback_query")
		err = h.callback(ctx, u.CallbackQuery)
	default:
		return
	}
	if err != nil {
		h.Log.ErrorContext(ctx, "bot update failed", "err", err)
		_, _ = h.API.Reply(ctx, chat, 0, textFailed)
	}
}

func messageKind(m *Message) string {
	switch {
	case m.Voice != nil || m.Audio != nil:
		return "voice"
	case m.ForwardOrigin != nil:
		return "forward"
	case m.Text != "":
		return "text"
	case m.Caption != "":
		return "caption"
	}
	return "other"
}

func (h *Handler) user(ctx context.Context, from *User) (string, context.Context, error) {
	if from == nil {
		return "", ctx, errNoSender
	}
	id, err := store.UpsertTelegramUser(ctx, h.DB, from.ID, from.Name())
	return id, logx.With(ctx, logx.Fields{UserID: id}), err
}

func (h *Handler) message(ctx context.Context, m *Message) error {
	userID, ctx, err := h.user(ctx, m.From)
	if err != nil {
		return err
	}
	if c := command.FindStringSubmatch(m.Text); c != nil {
		if done, err := h.command(ctx, userID, m, c[1], strings.TrimSpace(c[2])); done || err != nil {
			return err
		}
	}
	chat := m.Chat.ID
	var replyTo int64
	if m.ReplyTo != nil {
		replyTo = m.ReplyTo.MessageID
	}
	// A reply to a thought is the person's take on it.
	if replyTo != 0 {
		thought, title, err := store.ThoughtByMessage(ctx, h.DB, userID, replyTo)
		if err != nil {
			return err
		}
		if thought != "" {
			if take := strings.TrimSpace(m.Text); take != "" {
				if err := store.SetThoughtTake(ctx, h.DB, userID, thought, take); err != nil {
					return err
				}
				h.Log.InfoContext(ctx, "thought take saved", "thought_id", thought, "chars", len([]rune(take)))
				_, err = h.API.Reply(ctx, chat, m.MessageID, textTakeSaved(title))
				return err
			}
			if c, ok := Classify(m); ok && c.Type == "voice" {
				it, _, err := store.SaveBotItem(ctx, h.DB, userID, store.NewBotItem{Type: "voice", FileID: c.FileID, Duration: c.Duration, MessageID: m.MessageID})
				if err != nil {
					return err
				}
				if err := store.SetThoughtTakeItem(ctx, h.DB, userID, thought, it.ID); err != nil {
					return err
				}
				h.Log.InfoContext(ctx, "voice take queued", "thought_id", thought, "item_id", it.ID)
				_, err = h.API.Reply(ctx, chat, m.MessageID, textTakeVoice)
				return err
			}
		}
	}
	// A text reply to a saved message (or to the bot's "saved") adds to that record.
	if addition := strings.TrimSpace(m.Text); replyTo != 0 && addition != "" {
		target, ok, err := store.FindItemByTelegramMessage(ctx, h.DB, userID, replyTo)
		if err != nil {
			return err
		}
		if ok {
			base := target.RawText
			if base == "" {
				base = target.SourceURL
			}
			if base == "" {
				base = target.Title
			}
			if ok, err := store.AmendItem(ctx, h.DB, userID, target.ID, strings.TrimSpace(base+"\n\n"+addition)); err != nil || !ok {
				return err
			}
			h.Log.InfoContext(logx.With(ctx, logx.Fields{ItemID: target.ID}), "item amended", "added_chars", len([]rune(addition)))
			_, err = h.API.Reply(ctx, chat, m.MessageID, textAmended(target.Title))
			return err
		}
	}
	// A question in plain words is answered from the base, not saved.
	if h.Ask != nil && replyTo == 0 && IsQuestion(m) {
		return h.answer(ctx, userID, chat, m.MessageID, m.Text)
	}
	c, ok := Classify(m)
	if !ok {
		_, err := h.API.Reply(ctx, chat, 0, textUnsupported)
		return err
	}
	if c.Type == "link" {
		if urls := LinkURLs(m); len(urls) > 1 {
			return h.links(ctx, userID, m, c, urls)
		}
		earlier, ok, err := store.FindItemBySourceURL(ctx, h.DB, userID, c.SourceURL)
		if err != nil {
			return err
		}
		if ok && earlier.TelegramMessageID != m.MessageID {
			h.Log.InfoContext(ctx, "link already saved", "item_id", earlier.ID)
			_, err := h.API.Reply(ctx, chat, m.MessageID, textDuplicateLink(earlier.Title))
			return err
		}
	}
	it, created, err := store.SaveBotItem(ctx, h.DB, userID, store.NewBotItem{Type: c.Type, SourceURL: c.SourceURL, RawText: c.RawText,
		Title: c.Title, FileID: c.FileID, Duration: c.Duration, MessageID: m.MessageID})
	if err != nil {
		return err
	}
	ictx := logx.With(ctx, logx.Fields{ItemID: it.ID})
	h.Log.InfoContext(ictx, "item captured", "type", c.Type, "created", created)
	text := textDuplicate
	if created {
		text = savedText[c.Type]
	}
	reply, err := h.API.Reply(ictx, chat, m.MessageID, text)
	if err != nil || !created {
		return err
	}
	// Processing edits this reply into the title and tags once the record is ready.
	return store.SetBotReplyID(ictx, h.DB, userID, it.ID, reply)
}

// links saves every link of a message as its own record, sharing the comment.
func (h *Handler) links(ctx context.Context, userID string, m *Message, c Capture, urls []string) error {
	saved, known := 0, 0
	for i, u := range urls {
		if _, ok, err := store.FindItemBySourceURL(ctx, h.DB, userID, u); err != nil {
			return err
		} else if ok {
			known++
			continue
		}
		in := store.NewBotItem{Type: "link", SourceURL: u, RawText: c.RawText}
		// The first link keeps the message id (webhook retries hit it); the link check covers the rest.
		if i == 0 {
			in.MessageID = m.MessageID
		}
		_, created, err := store.SaveBotItem(ctx, h.DB, userID, in)
		if err != nil {
			return err
		}
		if !created {
			known++
			continue
		}
		saved++
	}
	h.Log.InfoContext(ctx, "links captured", "links", len(urls), "saved", saved, "known", known)
	_, err := h.API.Reply(ctx, m.Chat.ID, m.MessageID, textLinks(saved, known))
	return err
}

// command handles /start, /help and /ask; done is false for other commands, which are
// then saved like any text.
func (h *Handler) command(ctx context.Context, userID string, m *Message, name, arg string) (bool, error) {
	chat := m.Chat.ID
	switch name {
	case "start":
		if strings.HasPrefix(arg, loginPrefix) {
			ok, err := store.ConfirmLogin(ctx, h.DB, strings.TrimPrefix(arg, loginPrefix), userID, h.now())
			if err != nil {
				return true, err
			}
			h.Log.InfoContext(ctx, "web login confirmation", "ok", ok)
			text := textLoginExpired
			if ok {
				text = textLoginOK
			}
			_, err = h.API.Reply(ctx, chat, 0, text)
			return true, err
		}
		payload := "none"
		if arg != "" {
			payload = "unknown"
		}
		h.Log.InfoContext(ctx, "start command", "payload", payload)
		_, err := h.API.Reply(ctx, chat, 0, textWelcome)
		return true, err
	case "help":
		_, err := h.API.Reply(ctx, chat, 0, textHelp)
		return true, err
	case "calendar":
		return true, h.calendar(ctx, userID, chat, arg)
	case "mcp":
		return true, h.mcp(ctx, userID, chat, arg)
	case "ask":
		if arg == "" {
			_, err := h.API.Reply(ctx, chat, 0, textAskUsage)
			return true, err
		}
		if h.Ask == nil {
			_, err := h.API.Reply(ctx, chat, 0, textAskUnavailable)
			return true, err
		}
		return true, h.answer(ctx, userID, chat, 0, arg)
	}
	return false, nil
}

// mcp makes a personal token for the MCP server, replacing the previous one; «/mcp off»
// revokes it.
func (h *Handler) mcp(ctx context.Context, userID string, chat int64, arg string) error {
	if h.MCPURL == "" {
		_, err := h.API.Reply(ctx, chat, 0, textMCPUnavailable)
		return err
	}
	if strings.EqualFold(strings.TrimSpace(arg), "off") {
		n, err := store.RevokeAPITokens(ctx, h.DB, userID, "mcp")
		if err != nil {
			return err
		}
		h.Log.InfoContext(ctx, "mcp token revoked", "count", n)
		_, err = h.API.Reply(ctx, chat, 0, textMCPOff)
		return err
	}
	token, err := store.CreateAPIToken(ctx, h.DB, userID, "mcp")
	if err != nil {
		return err
	}
	h.Log.InfoContext(ctx, "mcp token created")
	_, err = h.API.Reply(ctx, chat, 0, textMCPToken(h.MCPURL, token))
	return err
}

// calendar connects the person's calendar by its secret iCal link, or «/calendar off».
func (h *Handler) calendar(ctx context.Context, userID string, chat int64, arg string) error {
	arg = strings.TrimSpace(arg)
	reply := func(text string) error {
		_, err := h.API.Reply(ctx, chat, 0, text)
		return err
	}
	switch {
	case h.Calendar == nil:
		return reply(textCalendarUnavailable)
	case arg == "":
		return reply(textCalendarUsage)
	case strings.EqualFold(arg, "off"):
		if err := store.SetCalendar(ctx, h.DB, userID, ""); err != nil {
			return err
		}
		h.Log.InfoContext(ctx, "calendar disconnected")
		return reply(textCalendarOff)
	}
	owner, err := store.GetOwner(ctx, h.DB, userID)
	if err != nil {
		return err
	}
	loc, err := time.LoadLocation(owner.Timezone)
	if err != nil {
		loc, _ = time.LoadLocation("Asia/Tashkent")
	}
	sealed, today, err := h.Calendar.Link(ctx, arg, h.now(), loc)
	if err != nil {
		// The link itself is a secret: never log it.
		h.Log.WarnContext(ctx, "calendar link refused", "bad_link", errors.Is(err, calendar.ErrBadLink))
		return reply(textCalendarBad)
	}
	if err := store.SetCalendar(ctx, h.DB, userID, sealed); err != nil {
		return err
	}
	h.Log.InfoContext(ctx, "calendar connected", "today", today)
	return reply(textCalendarOn(today))
}

// answer replies to a question from the base.
func (h *Handler) answer(ctx context.Context, userID string, chat, replyTo int64, q string) error {
	_ = h.API.Typing(ctx, chat)
	answer, err := h.Ask(ctx, userID, cutRunes(strings.TrimSpace(q), 500))
	if err != nil {
		h.Log.ErrorContext(ctx, "question failed", "err", err)
		_, err = h.API.Reply(ctx, chat, replyTo, textAskFailed)
		return err
	}
	h.Log.InfoContext(ctx, "question answered", "chars", len([]rune(q)))
	_, err = h.API.Reply(ctx, chat, replyTo, answer)
	return err
}

// edited: editing a saved text message in Telegram replaces the record's text.
func (h *Handler) edited(ctx context.Context, m *Message) error {
	userID, ctx, err := h.user(ctx, m.From)
	if err != nil {
		return err
	}
	target, ok, err := store.FindItemByTelegramMessage(ctx, h.DB, userID, m.MessageID)
	if err != nil || !ok {
		return err
	}
	text := m.Text
	if c, ok := Classify(m); ok && c.RawText != "" && c.Type != "voice" {
		text = c.RawText
	}
	if ok, err := store.AmendItem(ctx, h.DB, userID, target.ID, text); err != nil || !ok {
		return err
	}
	h.Log.InfoContext(logx.With(ctx, logx.Fields{ItemID: target.ID}), "item edited", "chars", len([]rune(text)))
	_, err = h.API.Reply(ctx, m.Chat.ID, m.MessageID, textEdited(target.Title))
	return err
}

// callback handles the buttons under reminders and proposed thoughts. The message is
// edited without buttons, so they can't be pressed twice.
func (h *Handler) callback(ctx context.Context, q *CallbackQuery) error {
	userID, ctx, err := h.user(ctx, &q.From)
	if err != nil {
		return err
	}
	if u := undoAction.FindStringSubmatch(q.Data); u != nil {
		return h.undo(ctx, userID, q, u[1])
	}
	var note, toast string
	if r := reminderAction.FindStringSubmatch(q.Data); r != nil {
		var ok bool
		switch r[1] {
		case "done":
			ok, err = store.CloseReminder(ctx, h.DB, userID, r[2])
			note = textReminderDone
		case "hour":
			ok, err = store.SnoozeReminder(ctx, h.DB, userID, r[2], h.now().Add(time.Hour))
			note = textReminderHour
		default:
			ok, err = store.SnoozeReminder(ctx, h.DB, userID, r[2], h.now().Add(24*time.Hour))
			note = textReminderDay
		}
		if err != nil {
			return err
		}
		h.Log.InfoContext(ctx, "reminder button", "reminder_id", r[2], "action", r[1], "ok", ok)
		if !ok {
			note = textReminderGone
		}
		toast = note
	} else if t := thoughtAction.FindStringSubmatch(q.Data); t != nil {
		title, err := store.DecideThought(ctx, h.DB, userID, t[2], t[1] != "skip")
		if err != nil {
			return err
		}
		h.Log.InfoContext(ctx, "thought button", "thought_id", t[2], "action", t[1], "ok", title != "")
		switch {
		case title == "":
			note = textThoughtGone
		case t[1] == "skip":
			note = textThoughtSkipped
		case t[1] == "keep":
			note = textThoughtKept
		default:
			note = textThoughtAskTake
		}
		toast = note
		if t[1] == "take" {
			toast = textThoughtWaitTake
		}
	} else {
		return h.API.AnswerCallback(ctx, q.ID, "")
	}
	if err := h.API.AnswerCallback(ctx, q.ID, toast); err != nil {
		h.Log.WarnContext(ctx, "callback not answered", "err", err)
	}
	if q.Message.Text == "" {
		return nil
	}
	return h.API.Edit(ctx, q.Message.Chat.ID, q.Message.MessageID, q.Message.Text+"\n\n"+note)
}

// undo reverts one automatic action from the "what I did" report; the other buttons stay.
func (h *Handler) undo(ctx context.Context, userID string, q *CallbackQuery, actionID string) error {
	summary, err := store.UndoAction(ctx, h.DB, userID, actionID)
	note := textUndone(summary)
	if errors.Is(err, store.ErrNothingToUndo) {
		note, err = textUndoGone, nil
	}
	if errors.Is(err, store.ErrChangedSince) {
		note, err = textUndoChanged, nil
	}
	if err != nil {
		return err
	}
	h.Log.InfoContext(ctx, "action undone", "action_id", actionID, "ok", summary != "")
	if err := h.API.AnswerCallback(ctx, q.ID, note); err != nil {
		h.Log.WarnContext(ctx, "callback not answered", "err", err)
	}
	if q.Message.Text == "" {
		return nil
	}
	var rest [][]telegram.Button
	if q.Message.ReplyMarkup != nil {
		for _, row := range q.Message.ReplyMarkup.InlineKeyboard {
			var keep []telegram.Button
			for _, b := range row {
				if b.CallbackData != q.Data {
					keep = append(keep, telegram.Button{Text: b.Text, Data: b.CallbackData})
				}
			}
			if len(keep) > 0 {
				rest = append(rest, keep)
			}
		}
	}
	return h.API.EditButtons(ctx, q.Message.Chat.ID, q.Message.MessageID, q.Message.Text+"\n"+note, rest)
}

func cutRunes(s string, max int) string {
	if r := []rune(s); len(r) > max {
		return string(r[:max])
	}
	return s
}

func itoa(n int64) string { return strconv.FormatInt(n, 10) }
