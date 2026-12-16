package store

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// DuplicatePair is a card found by AI ("Азиз") and the one contact card it surely is
// ("Азиз Каримов"): the only contact whose name or first name matches it.
type DuplicatePair struct {
	UserID           string
	DupID, DupName   string
	KeepID, KeepName string
}

// FindDuplicatePeople lists up to limit pairs across users. A name that matches two contacts
// is ambiguous and left alone, and so is a pair the owner split again.
func FindDuplicatePeople(ctx context.Context, db *pgxpool.Pool, limit int) ([]DuplicatePair, error) {
	rows, err := db.Query(ctx, `select m.user_id, m.id, m.name, k.id, k.name
		from people m
		join lateral (
			select array_agg(c.id) ids, array_agg(c.name) names from people c
			where c.user_id = m.user_id and c.source = 'icloud' and (
				lower(c.name) = lower(m.name) or lower(split_part(c.name, ' ', 1)) = lower(m.name))
		) cand on cardinality(cand.ids) = 1
		cross join lateral (select cand.ids[1] id, cand.names[1] name) k
		where m.source = 'manual'
			-- an undone merge is the owner saying "these are different people"
			and not exists (select 1 from ai_actions a where a.user_id = m.user_id and a.kind = 'merge_people'
				and a.undone_at is not null and a.undo->'dup'->>'id' = m.id::text)
		order by m.created_at limit $1`, limit)
	if err != nil {
		return nil, fmt.Errorf("find duplicate people: %w", err)
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (DuplicatePair, error) {
		var p DuplicatePair
		return p, r.Scan(&p.UserID, &p.DupID, &p.DupName, &p.KeepID, &p.KeepName)
	})
}

type mergedPerson struct {
	ID            string    `json:"id"`
	Name          string    `json:"name"`
	Aliases       []string  `json:"aliases"`
	Notes         *string   `json:"notes"`
	HowMet        *string   `json:"how_met"`
	KnownDirectly bool      `json:"known_directly"`
	Tags          []string  `json:"tags"`
	CreatedAt     time.Time `json:"created_at"`
}

type mergedEdge struct {
	From     string  `json:"from"`
	To       string  `json:"to"`
	Relation *string `json:"relation"`
	Strength int16   `json:"strength"`
	Note     *string `json:"note"`
}

// MergeUndo is everything needed to split the cards again.
type MergeUndo struct {
	Dup        mergedPerson `json:"dup"`
	DupItems   []string     `json:"dup_items"`
	DupEdges   []mergedEdge `json:"dup_edges"`
	Keep       mergedPerson `json:"keep"`
	AddedItems []string     `json:"added_items"`
	AddedEdges []mergedEdge `json:"added_edges"`
}

func getPerson(ctx context.Context, tx pgx.Tx, userID, id string) (mergedPerson, error) {
	var p mergedPerson
	err := tx.QueryRow(ctx, `select id, name, aliases, notes, how_met, known_directly, tags, created_at
		from people where id = $1 and user_id = $2 for update`, id, userID).
		Scan(&p.ID, &p.Name, &p.Aliases, &p.Notes, &p.HowMet, &p.KnownDirectly, &p.Tags, &p.CreatedAt)
	return p, err
}

// MergePeople folds the duplicate card into the kept one: its records, connections, notes
// and name (as an alias) move over, the duplicate is deleted, and an ai_actions row keeps
// what Undo needs. Returns false if either card is gone.
func MergePeople(ctx context.Context, db *pgxpool.Pool, p DuplicatePair) (bool, error) {
	tx, err := db.Begin(ctx)
	if err != nil {
		return false, err
	}
	defer tx.Rollback(ctx)
	dup, err := getPerson(ctx, tx, p.UserID, p.DupID)
	if err == pgx.ErrNoRows {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("merge people: %w", err)
	}
	keep, err := getPerson(ctx, tx, p.UserID, p.KeepID)
	if err == pgx.ErrNoRows {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("merge people: %w", err)
	}
	undo := MergeUndo{Dup: dup, Keep: keep}
	rows, err := tx.Query(ctx, `select item_id::text from item_people where person_id = $1`, dup.ID)
	if err != nil {
		return false, err
	}
	if undo.DupItems, err = pgx.CollectRows(rows, pgx.RowTo[string]); err != nil {
		return false, err
	}
	rows, err = tx.Query(ctx, `select from_person_id, to_person_id, relation, strength, note from person_edges
		where from_person_id = $1 or to_person_id = $1`, dup.ID)
	if err != nil {
		return false, err
	}
	if undo.DupEdges, err = pgx.CollectRows(rows, func(r pgx.CollectableRow) (mergedEdge, error) {
		var e mergedEdge
		return e, r.Scan(&e.From, &e.To, &e.Relation, &e.Strength, &e.Note)
	}); err != nil {
		return false, err
	}
	for _, item := range undo.DupItems {
		tag, err := tx.Exec(ctx, `insert into item_people (item_id, person_id) values ($1, $2) on conflict do nothing`, item, keep.ID)
		if err != nil {
			return false, err
		}
		if tag.RowsAffected() == 1 {
			undo.AddedItems = append(undo.AddedItems, item)
		}
	}
	for _, e := range undo.DupEdges {
		moved := e
		if moved.From == dup.ID {
			moved.From = keep.ID
		}
		if moved.To == dup.ID {
			moved.To = keep.ID
		}
		if moved.From == moved.To {
			continue
		}
		tag, err := tx.Exec(ctx, `insert into person_edges (from_person_id, to_person_id, relation, strength, note)
			values ($1, $2, $3, $4, $5) on conflict do nothing`, moved.From, moved.To, moved.Relation, moved.Strength, moved.Note)
		if err != nil {
			return false, err
		}
		if tag.RowsAffected() == 1 {
			undo.AddedEdges = append(undo.AddedEdges, moved)
		}
	}
	aliases := keep.Aliases
	if !strings.EqualFold(dup.Name, keep.Name) && !containsFold(aliases, dup.Name) {
		aliases = append(aliases, dup.Name)
	}
	for _, a := range dup.Aliases {
		if !strings.EqualFold(a, keep.Name) && !containsFold(aliases, a) {
			aliases = append(aliases, a)
		}
	}
	notes := keep.Notes
	if dup.Notes != nil && *dup.Notes != "" && (notes == nil || !strings.Contains(*notes, *dup.Notes)) {
		joined := strings.TrimSpace(deref(notes) + "\n" + *dup.Notes)
		notes = &joined
	}
	howMet := keep.HowMet
	if howMet == nil {
		howMet = dup.HowMet
	}
	if _, err := tx.Exec(ctx, `update people set aliases = $3, notes = $4, how_met = $5,
		known_directly = known_directly or $6, updated_at = now() where id = $1 and user_id = $2`,
		keep.ID, p.UserID, aliases, notes, howMet, dup.KnownDirectly); err != nil {
		return false, err
	}
	if _, err := tx.Exec(ctx, `delete from people where id = $1 and user_id = $2`, dup.ID, p.UserID); err != nil {
		return false, err
	}
	payload, err := json.Marshal(undo)
	if err != nil {
		return false, err
	}
	if _, err := tx.Exec(ctx, `insert into ai_actions (user_id, kind, summary, undo) values ($1, 'merge_people', $2, $3)`,
		p.UserID, fmt.Sprintf("Склеил «%s» с «%s»", dup.Name, keep.Name), payload); err != nil {
		return false, fmt.Errorf("record action: %w", err)
	}
	return true, tx.Commit(ctx)
}

func containsFold(list []string, s string) bool {
	for _, x := range list {
		if strings.EqualFold(x, s) {
			return true
		}
	}
	return false
}

// ErrNothingToUndo: the action is unknown, someone else's, or already undone.
var ErrNothingToUndo = fmt.Errorf("nothing to undo")

// UndoAction puts back what an ai_actions row changed and marks it undone; it returns the
// action's summary.
func UndoAction(ctx context.Context, db *pgxpool.Pool, userID, actionID string) (string, error) {
	tx, err := db.Begin(ctx)
	if err != nil {
		return "", err
	}
	defer tx.Rollback(ctx)
	var kind, summary string
	var payload []byte
	err = tx.QueryRow(ctx, `select kind, summary, undo from ai_actions
		where id = $1 and user_id = $2 and undone_at is null for update`, actionID, userID).Scan(&kind, &summary, &payload)
	if err == pgx.ErrNoRows {
		return "", ErrNothingToUndo
	}
	if err != nil {
		return "", fmt.Errorf("load action: %w", err)
	}
	switch kind {
	case "merge_people":
		var u MergeUndo
		if err := json.Unmarshal(payload, &u); err != nil {
			return "", fmt.Errorf("undo payload: %w", err)
		}
		if err := splitPeople(ctx, tx, userID, u); err != nil {
			return "", err
		}
	case "update_topic":
		var u topicUndo
		if err := json.Unmarshal(payload, &u); err != nil {
			return "", fmt.Errorf("undo payload: %w", err)
		}
		if err := restoreTopic(ctx, tx, userID, u); err != nil {
			return "", err
		}
	default:
		return "", fmt.Errorf("undo %q: unknown kind", kind)
	}
	if _, err := tx.Exec(ctx, `update ai_actions set undone_at = now() where id = $1`, actionID); err != nil {
		return "", err
	}
	return summary, tx.Commit(ctx)
}

func splitPeople(ctx context.Context, tx pgx.Tx, userID string, u MergeUndo) error {
	d, k := u.Dup, u.Keep
	if _, err := tx.Exec(ctx, `insert into people (id, user_id, name, aliases, notes, how_met, known_directly, tags, created_at)
		values ($1, $2, $3, $4, $5, $6, $7, $8, $9) on conflict (id) do nothing`,
		d.ID, userID, d.Name, d.Aliases, d.Notes, d.HowMet, d.KnownDirectly, d.Tags, d.CreatedAt); err != nil {
		return fmt.Errorf("restore person: %w", err)
	}
	if _, err := tx.Exec(ctx, `update people set aliases = $3, notes = $4, how_met = $5, known_directly = $6, updated_at = now()
		where id = $1 and user_id = $2`, k.ID, userID, k.Aliases, k.Notes, k.HowMet, k.KnownDirectly); err != nil {
		return fmt.Errorf("restore kept person: %w", err)
	}
	for _, item := range u.AddedItems {
		if _, err := tx.Exec(ctx, `delete from item_people where item_id = $1 and person_id = $2`, item, k.ID); err != nil {
			return err
		}
	}
	for _, e := range u.AddedEdges {
		if _, err := tx.Exec(ctx, `delete from person_edges where from_person_id = $1 and to_person_id = $2`, e.From, e.To); err != nil {
			return err
		}
	}
	// Records and connections of the restored card; ones whose other side is gone are skipped.
	for _, item := range u.DupItems {
		if _, err := tx.Exec(ctx, `insert into item_people (item_id, person_id)
			select $1, $2 where exists (select 1 from items where id = $1 and user_id = $3) on conflict do nothing`, item, d.ID, userID); err != nil {
			return err
		}
	}
	for _, e := range u.DupEdges {
		if _, err := tx.Exec(ctx, `insert into person_edges (from_person_id, to_person_id, relation, strength, note)
			select $1, $2, $3, $4, $5 where (select count(*) from people where id in ($1, $2) and user_id = $6) = 2
			on conflict do nothing`, e.From, e.To, e.Relation, e.Strength, e.Note, userID); err != nil {
			return err
		}
	}
	return nil
}

// topicUndo is the page text to go back to: the revision before tonight's first rewrite.
type topicUndo struct {
	TopicID string `json:"topic_id"`
	Before  int    `json:"before"`
	After   int    `json:"after"`
}

// recordTopicUpdate journals a page rewrite. Rewrites of one page before the next report
// share one row, so «Отменить» goes back to the text the owner last saw.
func recordTopicUpdate(ctx context.Context, tx pgx.Tx, userID, topicID, title string, before, after int) error {
	tag, err := tx.Exec(ctx, `update ai_actions set undo = jsonb_set(undo, '{after}', to_jsonb($4::int))
		where user_id = $1 and kind = 'update_topic' and reported_at is null and undone_at is null
			and undo->>'topic_id' = $2 and (undo->>'after')::int = $3`, userID, topicID, before, after)
	if err != nil || tag.RowsAffected() > 0 {
		return wrap("record topic update", err)
	}
	payload, _ := json.Marshal(topicUndo{TopicID: topicID, Before: before, After: after})
	_, err = tx.Exec(ctx, `insert into ai_actions (user_id, kind, summary, undo) values ($1, 'update_topic', $2, $3)`,
		userID, "Обновил тему «"+title+"»", payload)
	return wrap("record topic update", err)
}

// ErrChangedSince: the page was rewritten again after this change; undo would lose that.
var ErrChangedSince = errors.New("changed since")

func restoreTopic(ctx context.Context, tx pgx.Tx, userID string, u topicUndo) error {
	tag, err := tx.Exec(ctx, `update topics t set title = r.title, summary = r.summary, body = r.body,
			revision = t.revision + 1, updated_at = now()
		from topic_revisions r
		where t.id = $2 and t.user_id = $1 and t.revision = $4
			and r.topic_id = t.id and r.user_id = $1 and r.revision = $3`, userID, u.TopicID, u.Before, u.After)
	if err != nil {
		return fmt.Errorf("restore topic: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrChangedSince
	}
	return undoFacts(ctx, tx, userID, u.TopicID, u.Before)
}
