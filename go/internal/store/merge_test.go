package store

import (
	"context"
	"testing"
)

func TestMergeAndUndoPeople(t *testing.T) {
	db := TestPool(t)
	ctx := context.Background()
	var user string
	if err := db.QueryRow(ctx, `insert into users (telegram_id) values (888010) on conflict (telegram_id) do update set telegram_id = excluded.telegram_id returning id`).Scan(&user); err != nil {
		t.Fatal(err)
	}
	for _, q := range []string{`delete from people where user_id = $1`, `delete from items where user_id = $1`, `delete from ai_actions where user_id = $1`} {
		if _, err := db.Exec(ctx, q, user); err != nil {
			t.Fatal(err)
		}
	}
	person := func(name, source, notes string) string {
		var id string
		if err := db.QueryRow(ctx, `insert into people (user_id, name, source, notes, known_directly) values ($1, $2, $3, nullif($4, ''), $3 = 'icloud') returning id`,
			user, name, source, notes).Scan(&id); err != nil {
			t.Fatal(err)
		}
		return id
	}
	aziz := person("Азиз", "manual", "любит горы")
	full := person("Азиз Каримов", "icloud", "")
	bobur := person("Бобур", "manual", "")
	person("Ди", "manual", "")
	person("Ди Ли", "icloud", "")
	person("Ди Ма", "icloud", "") // two contacts: "Ди" is ambiguous
	var item string
	_ = db.QueryRow(ctx, `insert into items (user_id, type, status) values ($1, 'note', 'ready') returning id`, user).Scan(&item)
	_, _ = db.Exec(ctx, `insert into item_people values ($1, $2)`, item, aziz)
	_, _ = db.Exec(ctx, `insert into person_edges (from_person_id, to_person_id, relation) values ($1, $2, 'брат')`, aziz, bobur)

	pairs, err := FindDuplicatePeople(ctx, db, 50)
	if err != nil {
		t.Fatal(err)
	}
	var mine []DuplicatePair
	for _, p := range pairs {
		if p.UserID == user {
			mine = append(mine, p)
		}
	}
	if len(mine) != 1 || mine[0].DupID != aziz || mine[0].KeepID != full {
		t.Fatalf("pairs %+v", mine)
	}
	if ok, err := MergePeople(ctx, db, mine[0]); err != nil || !ok {
		t.Fatalf("merge %v %v", ok, err)
	}
	var aliases []string
	var notes string
	var links, edges, left int
	_ = db.QueryRow(ctx, `select aliases, notes from people where id = $1`, full).Scan(&aliases, &notes)
	_ = db.QueryRow(ctx, `select count(*) from item_people where person_id = $1`, full).Scan(&links)
	_ = db.QueryRow(ctx, `select count(*) from person_edges where from_person_id = $1 and to_person_id = $2`, full, bobur).Scan(&edges)
	_ = db.QueryRow(ctx, `select count(*) from people where id = $1`, aziz).Scan(&left)
	if len(aliases) != 1 || aliases[0] != "Азиз" || notes != "любит горы" || links != 1 || edges != 1 || left != 0 {
		t.Errorf("merged: %v %q links=%d edges=%d left=%d", aliases, notes, links, edges, left)
	}
	var action, summary string
	_ = db.QueryRow(ctx, `select id, summary from ai_actions where user_id = $1`, user).Scan(&action, &summary)
	if summary != "Склеил «Азиз» с «Азиз Каримов»" {
		t.Errorf("summary %q", summary)
	}

	if s, err := UndoAction(ctx, db, user, action); err != nil || s != summary {
		t.Fatalf("undo %q %v", s, err)
	}
	var notesAfter *string
	_ = db.QueryRow(ctx, `select aliases, notes from people where id = $1`, full).Scan(&aliases, &notesAfter)
	_ = db.QueryRow(ctx, `select count(*) from item_people where person_id = $1`, aziz).Scan(&links)
	_ = db.QueryRow(ctx, `select count(*) from person_edges where from_person_id = $1 and to_person_id = $2`, aziz, bobur).Scan(&edges)
	var fullLinks int
	_ = db.QueryRow(ctx, `select count(*) from item_people where person_id = $1`, full).Scan(&fullLinks)
	if len(aliases) != 0 || notesAfter != nil || links != 1 || edges != 1 || fullLinks != 0 {
		t.Errorf("undone: %v %v links=%d edges=%d full=%d", aliases, notesAfter, links, edges, fullLinks)
	}
	again, _ := FindDuplicatePeople(ctx, db, 50)
	for _, p := range again {
		if p.DupID == aziz {
			t.Error("an undone merge must not come back")
		}
	}
	if _, err := UndoAction(ctx, db, user, action); err != ErrNothingToUndo {
		t.Errorf("second undo: %v", err)
	}
}
