package bot

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestWebhook(t *testing.T) {
	_, h, api, _ := setup(t)
	srv := httptest.NewServer(Webhook(h, "s3cret"))
	defer srv.Close()
	body, _ := json.Marshal(dm("/help"))
	post := func(secret string) int {
		req, _ := http.NewRequest(http.MethodPost, srv.URL, bytes.NewReader(body))
		req.Header.Set("X-Telegram-Bot-Api-Secret-Token", secret)
		res, err := srv.Client().Do(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		return res.StatusCode
	}
	if code := post("wrong"); code != http.StatusForbidden || len(api.replies) != 0 {
		t.Errorf("wrong secret: %d", code)
	}
	if code := post("s3cret"); code != http.StatusOK || api.last() != textHelp {
		t.Errorf("update: %d %q", code, api.last())
	}
}
