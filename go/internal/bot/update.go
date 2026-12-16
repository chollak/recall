// Package bot is the Telegram bot on Go: it turns updates into records, thought and
// reminder decisions, and answers. It mirrors apps/bot.
package bot

// Update is the part of a Telegram update the bot handles.
type Update struct {
	UpdateID      int64          `json:"update_id"`
	Message       *Message       `json:"message,omitempty"`
	EditedMessage *Message       `json:"edited_message,omitempty"`
	CallbackQuery *CallbackQuery `json:"callback_query,omitempty"`
}

// Message is a Telegram message, reduced to the fields Recall reads.
type Message struct {
	MessageID       int64         `json:"message_id"`
	Chat            Chat          `json:"chat"`
	From            *User         `json:"from,omitempty"`
	Text            string        `json:"text,omitempty"`
	Caption         string        `json:"caption,omitempty"`
	Entities        []Entity      `json:"entities,omitempty"`
	CaptionEntities []Entity      `json:"caption_entities,omitempty"`
	Voice           *Media        `json:"voice,omitempty"`
	Audio           *Media        `json:"audio,omitempty"`
	ForwardOrigin   *Origin       `json:"forward_origin,omitempty"`
	ReplyTo         *ReplyMessage `json:"reply_to_message,omitempty"`
	ReplyMarkup     *Markup       `json:"reply_markup,omitempty"`
}

// Markup is the inline keyboard under a bot message.
type Markup struct {
	InlineKeyboard [][]struct {
		Text         string `json:"text"`
		CallbackData string `json:"callback_data"`
	} `json:"inline_keyboard"`
}

// ReplyMessage is the message being replied to; only its id matters.
type ReplyMessage struct {
	MessageID int64 `json:"message_id"`
}

// Chat is where a message was sent.
type Chat struct {
	ID       int64  `json:"id"`
	Type     string `json:"type"`
	Title    string `json:"title,omitempty"`
	Username string `json:"username,omitempty"`
}

// User is a Telegram account.
type User struct {
	ID        int64  `json:"id"`
	IsBot     bool   `json:"is_bot"`
	FirstName string `json:"first_name"`
	LastName  string `json:"last_name,omitempty"`
}

// Name is "First Last" without empty parts.
func (u User) Name() string {
	if u.LastName == "" {
		return u.FirstName
	}
	if u.FirstName == "" {
		return u.LastName
	}
	return u.FirstName + " " + u.LastName
}

// Entity marks a part of the text; offsets and lengths are in UTF-16 code units.
type Entity struct {
	Type   string `json:"type"`
	Offset int    `json:"offset"`
	Length int    `json:"length"`
	URL    string `json:"url,omitempty"`
}

// Media is a voice message or an audio file.
type Media struct {
	FileID   string `json:"file_id"`
	Duration int    `json:"duration"`
}

// Origin says where a forwarded message came from.
type Origin struct {
	Type           string `json:"type"` // user, hidden_user, chat, channel
	SenderUser     *User  `json:"sender_user,omitempty"`
	SenderUserName string `json:"sender_user_name,omitempty"`
	SenderChat     *Chat  `json:"sender_chat,omitempty"`
	Chat           *Chat  `json:"chat,omitempty"`
	MessageID      int64  `json:"message_id,omitempty"`
}

// CallbackQuery is a press on an inline button.
type CallbackQuery struct {
	ID      string   `json:"id"`
	From    User     `json:"from"`
	Message *Message `json:"message,omitempty"`
	Data    string   `json:"data,omitempty"`
}
