package jobs

import (
	"context"
	"io"
	"sort"
	"testing"
	"time"

	"github.com/chollak/recall/go/internal/contacts"
	"github.com/chollak/recall/go/internal/logx"
	"github.com/chollak/recall/go/internal/store"
	"github.com/jackc/pgx/v5/pgxpool"
)

func contactsUser(t *testing.T, db *pgxpool.Pool, box *contacts.SecretBox, telegramID int64, password string) (userID, accountID string) {
	t.Helper()
	ctx := context.Background()
	if err := db.QueryRow(ctx, `insert into users (telegram_id, display_name) values ($1, 'Шукур Ли')
		on conflict (telegram_id) do update set display_name = 'Шукур Ли', self_person_id = null returning id`, telegramID).Scan(&userID); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(ctx, `delete from people where user_id = $1`, userID); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRow(ctx, `insert into contact_accounts (user_id, username, secret) values ($1, 'me@icloud.com', $2)
		on conflict (user_id) do update set secret = $2, last_sync_at = null, last_error = null returning id`,
		userID, box.Seal(password)).Scan(&accountID); err != nil {
		t.Fatal(err)
	}
	return userID, accountID
}

func TestSyncDueContacts(t *testing.T) {
	db := store.TestPool(t)
	ctx := context.Background()
	log := logx.New(io.Discard, "error", "t")
	box, _ := contacts.NewSecretBox("a-test-server-secret")
	now := time.Now()
	user, account := contactsUser(t, db, box, 884001, "good")
	badUser, badAccount := contactsUser(t, db, box, 884002, "bad")
	_ = badUser
	// A hand-made card the address book should adopt, and a synced card deleted since.
	if _, err := db.Exec(ctx, `insert into people (user_id, name, notes) values ($1, 'Aziza Karimova', 'met at school')`, user); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(ctx, `insert into people (user_id, name, source, external_id) values ($1, 'Gone', 'icloud', 'u-gone')`, user); err != nil {
		t.Fatal(err)
	}
	cards := []contacts.Card{
		{UID: "u-me", Name: "Шукур Ли", Related: []contacts.Related{{Name: "Bobur", Label: "brother"}}},
		{UID: "u-bobur", Name: "Bobur Karimov", Birthday: "--03-08", Related: []contacts.Related{{Name: "Aziza Karimova", Label: "sister"}}},
		{UID: "u-aziza", Name: "Aziza Karimova", Note: "from iCloud"},
		{UID: "g", Group: true, Name: "Семья", Members: []string{"u-bobur", "u-aziza"}},
	}
	fetch := func(_ context.Context, _, password string) ([]contacts.Card, error) {
		if password != "good" {
			return nil, contacts.ErrAuth
		}
		return cards, nil
	}
	n, err := SyncDueContacts(ctx, db, box, fetch, log, now)
	if err != nil || n != 1 {
		t.Fatalf("synced %d, %v", n, err)
	}

	var names []string
	rows, _ := db.Query(ctx, `select name from people where user_id = $1`, user)
	for rows.Next() {
		var s string
		_ = rows.Scan(&s)
		names = append(names, s)
	}
	sort.Strings(names)
	if len(names) != 3 || names[0] != "Aziza Karimova" || names[1] != "Bobur Karimov" {
		t.Fatalf("people %v", names)
	}
	var notes, rel string
	var tags []string
	_ = db.QueryRow(ctx, `select notes, tags from people where user_id = $1 and name = 'Aziza Karimova'`, user).Scan(&notes, &tags)
	if notes != "met at school" || len(tags) != 1 || tags[0] != "Семья" {
		t.Errorf("adopted card: notes %q tags %v", notes, tags)
	}
	_ = db.QueryRow(ctx, `select relation_to_me from people where user_id = $1 and name = 'Bobur Karimov'`, user).Scan(&rel)
	if rel != "brother" {
		t.Errorf("relation to me %q", rel)
	}
	var self *string
	_ = db.QueryRow(ctx, `select self_person_id::text from users where id = $1`, user).Scan(&self)
	if self == nil {
		t.Error("the user's own card must become self")
	}
	var edges int
	_ = db.QueryRow(ctx, `select count(*) from person_edges e join people p on p.id = e.from_person_id
		where p.user_id = $1 and e.relation = 'sister'`, user).Scan(&edges)
	if edges != 1 {
		t.Errorf("edges %d", edges)
	}
	var count int
	var lastErr *string
	_ = db.QueryRow(ctx, `select contact_count, last_error from contact_accounts where id = $1`, account).Scan(&count, &lastErr)
	if count != 3 || lastErr != nil {
		t.Errorf("account: count %d err %v", count, lastErr)
	}
	_ = db.QueryRow(ctx, `select last_error from contact_accounts where id = $1`, badAccount).Scan(&lastErr)
	if lastErr == nil || *lastErr != SyncErrors.Auth {
		t.Errorf("bad password: %v", lastErr)
	}

	// Synced a moment ago: nothing is due, and a second run changes nothing.
	if n, _ := SyncDueContacts(ctx, db, box, fetch, log, now); n != 0 {
		t.Errorf("synced again: %d", n)
	}
	other, _ := contacts.NewSecretBox("another-server-secret")
	_, _ = db.Exec(ctx, `update contact_accounts set last_sync_at = null where id = $1`, account)
	if _, err := SyncDueContacts(ctx, db, other, fetch, log, now); err != nil {
		t.Fatal(err)
	}
	_ = db.QueryRow(ctx, `select last_error from contact_accounts where id = $1`, account).Scan(&lastErr)
	if lastErr == nil || *lastErr != SyncErrors.Key {
		t.Errorf("wrong key: %v", lastErr)
	}
}
