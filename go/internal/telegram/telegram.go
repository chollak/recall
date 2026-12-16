// Package telegram sends messages through the Bot API. Errors carry Telegram's description,
// never the token-bearing URL.
package telegram

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"
)

// Button is one inline button; Data comes back to the bot as callback data (max 64 bytes).
type Button struct {
	Text string
	Data string
}

// Client calls the Bot API.
type Client struct {
	Token   string
	BaseURL string // https://api.telegram.org unless a test server is used
	HTTP    *http.Client
}

// New returns a client with a 15 s timeout per request.
func New(token string) *Client {
	return &Client{Token: token, BaseURL: "https://api.telegram.org", HTTP: &http.Client{Timeout: 15 * time.Second}}
}

// MaxText is Telegram's limit for one message.
const MaxText = 4096

// Send posts a plain-text message with optional rows of buttons and returns its message id.
func (c *Client) Send(ctx context.Context, chatID int64, text string, buttons [][]Button) (int64, error) {
	payload := map[string]any{"chat_id": chatID, "text": truncate(text, MaxText)}
	if len(buttons) > 0 {
		payload["reply_markup"] = keyboard(buttons)
	}
	var result struct {
		MessageID int64 `json:"message_id"`
	}
	if err := c.call(ctx, "sendMessage", payload, &result); err != nil {
		return 0, err
	}
	return result.MessageID, nil
}

func (c *Client) call(ctx context.Context, method string, payload, result any) error {
	body, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.BaseURL+"/bot"+c.Token+"/"+method, bytes.NewReader(body))
	if err != nil {
		return fmt.Errorf("telegram %s: build request", method)
	}
	req.Header.Set("Content-Type", "application/json")
	res, err := c.HTTP.Do(req)
	if err != nil {
		// The URL holds the token: report only the method and a token-free reason.
		return fmt.Errorf("telegram %s failed: %s", method, strings.ReplaceAll(err.Error(), c.Token, "<token>"))
	}
	defer res.Body.Close()
	var reply struct {
		OK          bool            `json:"ok"`
		Description string          `json:"description"`
		Result      json.RawMessage `json:"result"`
	}
	_ = json.NewDecoder(res.Body).Decode(&reply)
	if res.StatusCode >= 300 || !reply.OK {
		desc := reply.Description
		if desc == "" {
			desc = fmt.Sprintf("http %d", res.StatusCode)
		}
		return fmt.Errorf("telegram %s failed: %s", method, desc)
	}
	if result != nil && len(reply.Result) > 0 {
		_ = json.Unmarshal(reply.Result, result)
	}
	return nil
}

func truncate(s string, max int) string {
	if utf8.RuneCountInString(s) <= max {
		return s
	}
	r := []rune(s)
	return string(r[:max])
}

func keyboard(buttons [][]Button) map[string]any {
	rows := make([][]map[string]string, 0, len(buttons))
	for _, row := range buttons {
		var r []map[string]string
		for _, b := range row {
			r = append(r, map[string]string{"text": b.Text, "callback_data": b.Data})
		}
		rows = append(rows, r)
	}
	return map[string]any{"inline_keyboard": rows}
}

// EditButtons replaces a message's text and its buttons; no buttons removes them.
func (c *Client) EditButtons(ctx context.Context, chatID, messageID int64, text string, buttons [][]Button) error {
	return c.call(ctx, "editMessageText", map[string]any{
		"chat_id": chatID, "message_id": messageID, "text": truncate(text, MaxText), "reply_markup": keyboard(buttons),
	}, nil)
}
