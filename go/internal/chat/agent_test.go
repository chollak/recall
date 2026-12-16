package chat

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/chollak/recall/go/internal/ai"
	"github.com/chollak/recall/go/internal/store"
)

func TestAskAgent(t *testing.T) {
	db := store.TestPool(t)
	ctx := context.Background()
	var user string
	if err := db.QueryRow(ctx, `insert into users (telegram_id, timezone) values (888003, 'Asia/Tashkent') on conflict (telegram_id) do update set timezone = excluded.timezone returning id`).Scan(&user); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(ctx, `delete from items where user_id = $1`, user); err != nil {
		t.Fatal(err)
	}
	f := ai.NewFake()
	vec, _ := f.Embed(ctx, ai.Call{}, []string{"онбординг"})
	var item, note string
	_ = db.QueryRow(ctx, `insert into items (user_id, type, status, title, source_url) values ($1, 'link', 'ready', 'Онбординг', 'https://x.dev/o') returning id`, user).Scan(&item)
	if err := store.ReplaceChunks(ctx, db, user, item, []store.Chunk{{Text: "онбординг важнее фич", Embedding: vec[0]}}); err != nil {
		t.Fatal(err)
	}
	_ = db.QueryRow(ctx, `insert into items (user_id, type, status, title) values ($1, 'note', 'ready', 'Отправить договор') returning id`, user).Scan(&note)
	now := time.Date(2026, 12, 16, 10, 0, 0, 0, time.UTC)
	_, _ = db.Exec(ctx, `insert into reminders (user_id, item_id, remind_at) values ($1, $2, $3)`, user, note, now.Add(26*time.Hour))

	search := `{"query":"онбординг"}`
	f.ScriptSteps("chat_agent",
		ai.StepReply{Calls: []ai.ToolCall{{ID: "a", Name: "search_notes", Arguments: search}, {ID: "b", Name: "reminders", Arguments: "{}"}}},
		ai.StepReply{Calls: []ai.ToolCall{{ID: "c", Name: "search_notes", Arguments: search}}},
		ai.StepReply{Text: "**Онбординг** важнее фич [1]. Завтра в 17:00 — договор."})
	a, err := AskAgent(ctx, db, f, nil, user, "что по онбордингу и что у меня завтра?", now)
	if err != nil {
		t.Fatal(err)
	}
	if a.Text != "Онбординг важнее фич [1]. Завтра в 17:00 — договор." || len(a.Citations) != 1 || a.Citations[0].URL != "https://x.dev/o" {
		t.Errorf("answer %+v", a)
	}
	seen := f.Calls[len(f.Calls)-1].Input
	for _, want := range []string{"[1] Онбординг", "Сейчас: 2026-12-16 15:00", "2026-12-17 17:00: Отправить договор", "tool_result"} {
		if !strings.Contains(seen, want) {
			t.Errorf("tools never showed %q: %s", want, seen)
		}
	}
	if strings.Count(seen, "[2]") != 0 {
		t.Error("a record found twice must keep its first number")
	}
}
