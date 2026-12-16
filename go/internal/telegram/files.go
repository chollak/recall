package telegram

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"path"
	"strings"
	"time"
)

// MaxDownload is the Bot API's download limit: about 40 minutes of voice.
const MaxDownload = 20 << 20

// ErrTooLarge means the file is over MaxDownload.
var ErrTooLarge = errors.New("telegram file too large")

// Edit replaces the text of a message the bot sent earlier.
func (c *Client) Edit(ctx context.Context, chatID, messageID int64, text string) error {
	return c.call(ctx, "editMessageText", map[string]any{"chat_id": chatID, "message_id": messageID, "text": truncate(text, MaxText)}, nil)
}

// Download fetches a file by its file_id and returns its bytes and file name.
func (c *Client) Download(ctx context.Context, fileID string) ([]byte, string, error) {
	var meta struct {
		FilePath string `json:"file_path"`
		FileSize int64  `json:"file_size"`
	}
	if err := c.call(ctx, "getFile", map[string]string{"file_id": fileID}, &meta); err != nil {
		return nil, "", err
	}
	if meta.FilePath == "" {
		return nil, "", errors.New("telegram getFile: no file path")
	}
	if meta.FileSize > MaxDownload {
		return nil, "", ErrTooLarge
	}
	ctx, cancel := context.WithTimeout(ctx, 60*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.BaseURL+"/file/bot"+c.Token+"/"+meta.FilePath, nil)
	if err != nil {
		return nil, "", errors.New("telegram download: build request")
	}
	res, err := (&http.Client{}).Do(req)
	if err != nil {
		return nil, "", fmt.Errorf("telegram download failed: %s", strings.ReplaceAll(err.Error(), c.Token, "<token>"))
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return nil, "", fmt.Errorf("telegram download failed: http %d", res.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(res.Body, MaxDownload+1))
	if err != nil {
		return nil, "", fmt.Errorf("telegram download failed: %s", strings.ReplaceAll(err.Error(), c.Token, "<token>"))
	}
	if len(data) > MaxDownload {
		return nil, "", ErrTooLarge
	}
	name := path.Base(meta.FilePath)
	if name == "" || name == "." || name == "/" {
		name = "voice.ogg"
	}
	return data, name, nil
}
