package telegram

import "context"

// Reply posts a plain-text message as a reply to replyTo (0: not a reply), with link
// previews off, and returns its id.
func (c *Client) Reply(ctx context.Context, chatID, replyTo int64, text string) (int64, error) {
	payload := map[string]any{"chat_id": chatID, "text": truncate(text, MaxText),
		"link_preview_options": map[string]bool{"is_disabled": true}}
	if replyTo != 0 {
		// A deleted original must not fail the reply.
		payload["reply_parameters"] = map[string]any{"message_id": replyTo, "allow_sending_without_reply": true}
	}
	var result struct {
		MessageID int64 `json:"message_id"`
	}
	if err := c.call(ctx, "sendMessage", payload, &result); err != nil {
		return 0, err
	}
	return result.MessageID, nil
}

// AnswerCallback acknowledges a button press with a short toast.
func (c *Client) AnswerCallback(ctx context.Context, queryID, text string) error {
	return c.call(ctx, "answerCallbackQuery", map[string]any{"callback_query_id": queryID, "text": text}, nil)
}

// Typing shows "typing…" in the chat while a slow answer is prepared.
func (c *Client) Typing(ctx context.Context, chatID int64) error {
	return c.call(ctx, "sendChatAction", map[string]any{"chat_id": chatID, "action": "typing"}, nil)
}

// SetWebhook points Telegram at url; updates carry secret in X-Telegram-Bot-Api-Secret-Token.
func (c *Client) SetWebhook(ctx context.Context, url, secret string, allowed []string) error {
	return c.call(ctx, "setWebhook", map[string]any{"url": url, "secret_token": secret, "allowed_updates": allowed}, nil)
}
