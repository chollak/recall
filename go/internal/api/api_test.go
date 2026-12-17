package api

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/chollak/recall/go/internal/ai"
	"github.com/chollak/recall/go/internal/logx"
	"github.com/chollak/recall/go/internal/store"
)

func TestInternalAPI(t *testing.T) {
	db := store.TestPool(t)
	ctx := context.Background()
	var user string
	if err := db.QueryRow(ctx, `insert into users (telegram_id) values (888030) on conflict (telegram_id) do update set telegram_id = excluded.telegram_id returning id`).Scan(&user); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(ctx, `delete from ai_calls where user_id = $1`, user); err != nil {
		t.Fatal(err)
	}
	f := ai.NewFake()
	f.ScriptSteps("chat_agent", ai.StepReply{Text: "Ничего не нашёл."})
	now := time.Date(2026, 12, 16, 10, 0, 0, 0, time.UTC)
	token := Token("key")
	srv := httptest.NewServer((&Server{DB: db, AI: f, Log: logx.New(io.Discard, "error", "t"), Token: token, Now: func() time.Time { return now }}).Handler())
	defer srv.Close()
	call := func(path, auth, body string) (int, map[string]any) {
		t.Helper()
		req, _ := http.NewRequest(http.MethodPost, srv.URL+path, strings.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+auth)
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		var out map[string]any
		_ = json.NewDecoder(res.Body).Decode(&out)
		return res.StatusCode, out
	}

	if code, _ := call("/internal/ask", "wrong", `{}`); code != http.StatusUnauthorized {
		t.Errorf("no token: %d", code)
	}
	if Token("other") == token || len(token) != 64 {
		t.Error("token must depend on the key")
	}
	if code, _ := call("/internal/ask", token, `{"userId":"x","question":"q"}`); code != http.StatusBadRequest {
		t.Errorf("bad user: %d", code)
	}
	if code, _ := call("/internal/ask", token, `{"userId":"`+user+`","question":"  ","extra":1}`); code != http.StatusBadRequest {
		t.Errorf("bad body: %d", code)
	}
	code, out := call("/internal/ask", token, `{"userId":"`+user+`","question":"что у меня по планам?"}`)
	if code != http.StatusOK || out["answer"] != "Ничего не нашёл." {
		t.Errorf("ask: %d %v", code, out)
	}
	if _, ok := out["citations"].([]any); !ok {
		t.Errorf("citations must be a list: %v", out)
	}

	code, out = call("/internal/embed", token, `{"userId":"`+user+`","purpose":"search_query","texts":["онбординг"]}`)
	if vecs, _ := out["embeddings"].([]any); code != http.StatusOK || len(vecs) != 1 {
		t.Errorf("embed: %d %v", code, out)
	}
	if code, _ := call("/internal/embed", token, `{"userId":"`+user+`","purpose":"write_topic","texts":["x"]}`); code != http.StatusBadRequest {
		t.Errorf("unknown purpose: %d", code)
	}

	// Undo from the web: 200 once, then 409; 409 when the page changed; 404 when unknown.
	_, _ = db.Exec(ctx, `delete from topics where user_id = $1`, user)
	_, _ = db.Exec(ctx, `delete from ai_actions where user_id = $1`, user)
	page, err := store.WriteTopic(ctx, db, user, store.TopicWrite{Title: "Тема", Summary: "s", Body: "Было."}, now)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.WriteTopic(ctx, db, user, store.TopicWrite{ID: page.ID, Revision: page.Revision, Title: "Тема", Summary: "s", Body: "Стало."}, now); err != nil {
		t.Fatal(err)
	}
	var action string
	_ = db.QueryRow(ctx, `select id from ai_actions where user_id = $1`, user).Scan(&action)
	undo := `{"userId":"` + user + `","actionId":"` + action + `"}`
	if code, out := call("/internal/undo", token, undo); code != http.StatusOK || out["summary"] != "Обновил тему «Тема»" {
		t.Errorf("undo: %d %v", code, out)
	}
	if code, out := call("/internal/undo", token, undo); code != http.StatusConflict || out["error"] != "Это уже отменено." {
		t.Errorf("undo twice: %d %v", code, out)
	}
	var stale string
	_ = db.QueryRow(ctx, `insert into ai_actions (user_id, kind, summary, undo) values ($1, 'update_topic', 'x', $2) returning id`,
		user, `{"topic_id":"`+page.ID+`","before":1,"after":99}`).Scan(&stale)
	if code, _ := call("/internal/undo", token, `{"userId":"`+user+`","actionId":"`+stale+`"}`); code != http.StatusConflict {
		t.Errorf("changed page: %d", code)
	}
	if code, _ := call("/internal/undo", token, `{"userId":"`+user+`","actionId":"00000000-0000-4000-8000-00000000abcd"}`); code != http.StatusNotFound {
		t.Errorf("unknown action: %d", code)
	}

	// Past the hourly cap the web app gets the wait, not an answer.
	if _, err := db.Exec(ctx, `insert into ai_calls (user_id, purpose, model, latency_ms, created_at)
		select $1, 'chat_answer', 'm', 1, $2 from generate_series(1, 30)`, user, now.Add(-30*time.Minute)); err != nil {
		t.Fatal(err)
	}
	code, out = call("/internal/ask", token, `{"userId":"`+user+`","question":"ещё"}`)
	if code != http.StatusTooManyRequests || out["retryAfterMinutes"] != float64(30) {
		t.Errorf("limit: %d %v", code, out)
	}
}
