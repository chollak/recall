package ai

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"time"
)

// TranscriptionModel turns voice messages into text.
const TranscriptionModel = "gpt-4o-mini-transcribe"

// perMinute is USD per audio minute; keep in step with packages/ai/src/pricing.ts.
var perMinute = map[string]float64{"gpt-4o-mini-transcribe": 0.003, "gpt-4o-transcribe": 0.006}

// Audio is one voice message to transcribe.
type Audio struct {
	Data        []byte
	Filename    string
	MimeType    string
	DurationSec int
}

// Transcribe sends the audio to the speech-to-text API; cost is by audio minute.
func (o *OpenAI) Transcribe(ctx context.Context, call Call, audio Audio) (string, error) {
	started := time.Now()
	var body bytes.Buffer
	form := multipart.NewWriter(&body)
	_ = form.WriteField("model", TranscriptionModel)
	part, err := form.CreatePart(map[string][]string{
		"Content-Disposition": {fmt.Sprintf(`form-data; name="file"; filename=%q`, audio.Filename)},
		"Content-Type":        {audio.MimeType},
	})
	if err != nil {
		return "", err
	}
	if _, err := part.Write(audio.Data); err != nil {
		return "", err
	}
	if err := form.Close(); err != nil {
		return "", err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, o.BaseURL+"/audio/transcriptions", &body)
	if err != nil {
		return "", err
	}
	req.Header.Set("Authorization", "Bearer "+o.Key)
	req.Header.Set("Content-Type", form.FormDataContentType())
	res, err := o.HTTP.Do(req)
	if err != nil {
		return "", fmt.Errorf("openai transcribe: %w", err)
	}
	defer res.Body.Close()
	data, err := io.ReadAll(io.LimitReader(res.Body, 4<<20))
	if err != nil {
		return "", fmt.Errorf("openai transcribe: read body: %w", err)
	}
	if res.StatusCode >= 300 {
		return "", fmt.Errorf("openai transcribe: HTTP %d: %.300s", res.StatusCode, data)
	}
	var out struct {
		Text string `json:"text"`
	}
	if err := json.Unmarshal(data, &out); err != nil {
		return "", fmt.Errorf("openai transcribe: decode: %w", err)
	}
	if o.Record != nil {
		err := o.Record(ctx, Usage{UserID: call.UserID, Purpose: call.Purpose, Model: TranscriptionModel,
			CostUSD: float64(audio.DurationSec) / 60 * perMinute[TranscriptionModel], LatencyMs: int(time.Since(started).Milliseconds())})
		if err != nil && o.OnRecord != nil {
			o.OnRecord(err)
		}
	}
	return out.Text, nil
}
