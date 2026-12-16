package store

import (
	"context"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// ChunkHit is the best chunk of one item for a query.
type ChunkHit struct {
	ItemID, Text string
	Similarity   float64 // vector search only
}

// SearchChunksByVector returns the nearest chunk per item, nearest items first.
func SearchChunksByVector(ctx context.Context, db *pgxpool.Pool, userID string, v []float32, limit int) ([]ChunkHit, error) {
	rows, err := db.Query(ctx, `select item_id, text, 1 - distance from (
			select distinct on (c.item_id) c.item_id, c.text, c.embedding <=> $2::vector as distance
			from chunks c join items i on i.id = c.item_id
			where i.user_id = $1 and c.embedding is not null
			order by c.item_id, distance) best
		order by distance limit $3`, userID, Vector(v), limit)
	if err != nil {
		return nil, fmt.Errorf("search chunks by vector: %w", err)
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (ChunkHit, error) {
		var h ChunkHit
		return h, r.Scan(&h.ItemID, &h.Text, &h.Similarity)
	})
}

// SearchChunksByText returns the best full-text chunk per item (websearch syntax, simple
// dictionary), best ranked items first.
func SearchChunksByText(ctx context.Context, db *pgxpool.Pool, userID, query string, limit int) ([]ChunkHit, error) {
	rows, err := db.Query(ctx, `select item_id, text from (
			select distinct on (c.item_id) c.item_id, c.text, ts_rank(c.tsv, q) as rank
			from chunks c join items i on i.id = c.item_id, websearch_to_tsquery('simple', $2) q
			where i.user_id = $1 and c.tsv @@ q
			order by c.item_id, rank desc) best
		order by rank desc limit $3`, userID, query, limit)
	if err != nil {
		return nil, fmt.Errorf("search chunks by text: %w", err)
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (ChunkHit, error) {
		var h ChunkHit
		return h, r.Scan(&h.ItemID, &h.Text)
	})
}

// SourceItem is a found record as an answer cites it.
type SourceItem struct {
	ID, Title, SourceURL, Summary string
}

// ItemsByIDs reads the user's records by id, in no particular order.
func ItemsByIDs(ctx context.Context, db *pgxpool.Pool, userID string, ids []string) (map[string]SourceItem, error) {
	rows, err := db.Query(ctx, `select id, coalesce(title, ''), coalesce(source_url, ''), coalesce(summary, '')
		from items where user_id = $1 and id::text = any($2)`, userID, ids)
	if err != nil {
		return nil, fmt.Errorf("items by ids: %w", err)
	}
	list, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) (SourceItem, error) {
		var it SourceItem
		return it, r.Scan(&it.ID, &it.Title, &it.SourceURL, &it.Summary)
	})
	out := make(map[string]SourceItem, len(list))
	for _, it := range list {
		out[it.ID] = it
	}
	return out, err
}

// PersonCard is what an answer knows about one person.
type PersonCard struct {
	ID, Name, Notes, HowMet string
	Tags                    []string
	KnownDirectly           bool
}

// ListPeopleCards returns the user's people, known personally first, then by name.
func ListPeopleCards(ctx context.Context, db *pgxpool.Pool, userID string, limit int) ([]PersonCard, error) {
	rows, err := db.Query(ctx, `select id, name, coalesce(notes, ''), coalesce(how_met, ''), tags, known_directly
		from people where user_id = $1 order by known_directly desc, name limit $2`, userID, limit)
	if err != nil {
		return nil, fmt.Errorf("list people: %w", err)
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (PersonCard, error) {
		var p PersonCard
		return p, r.Scan(&p.ID, &p.Name, &p.Notes, &p.HowMet, &p.Tags, &p.KnownDirectly)
	})
}

// PathStep is one person on an introduction chain; Relation links them to the previous one.
type PathStep struct {
	Name, Relation string
}

// MaxHops is the longest introduction chain searched.
const MaxHops = 3

// FindIntroPath is the shortest (then strongest) chain from someone the user knows
// personally to target; nil when there is none. Mirrors findIntroPath.
func FindIntroPath(ctx context.Context, db *pgxpool.Pool, userID, targetID string) ([]PathStep, error) {
	var path []string
	var relations []*string
	err := db.QueryRow(ctx, `with recursive
		edges as (
			select e.from_person_id as a, e.to_person_id as b, e.relation, e.strength
			from person_edges e join people p on p.id = e.from_person_id where p.user_id = $1
			union all
			select e.to_person_id, e.from_person_id, e.relation, e.strength
			from person_edges e join people p on p.id = e.from_person_id where p.user_id = $1),
		walk(person, path, relations, hops, weight) as (
			select id, array[id], array[null::text], 0, 0 from people where user_id = $1 and known_directly
			union all
			select e.b, w.path || e.b, w.relations || e.relation, w.hops + 1, w.weight + e.strength
			from walk w join edges e on e.a = w.person
			where w.hops < $3 and not e.b = any(w.path) and w.person <> $2::uuid)
		select path::text[], relations from walk where person = $2::uuid order by hops, weight desc limit 1`,
		userID, targetID, MaxHops).Scan(&path, &relations)
	if err == pgx.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("find intro path: %w", err)
	}
	rows, err := db.Query(ctx, `select id::text, name from people where user_id = $1 and id::text = any($2)`, userID, path)
	if err != nil {
		return nil, fmt.Errorf("find intro path: %w", err)
	}
	names := map[string]string{}
	for rows.Next() {
		var id, name string
		if err := rows.Scan(&id, &name); err != nil {
			rows.Close()
			return nil, fmt.Errorf("find intro path: %w", err)
		}
		names[id] = name
	}
	rows.Close()
	steps := make([]PathStep, len(path))
	for i, id := range path {
		name := names[id]
		if name == "" {
			name = "?"
		}
		steps[i].Name = name
		if i < len(relations) && relations[i] != nil {
			steps[i].Relation = *relations[i]
		}
	}
	return steps, nil
}

// QuestionThought is one of the person's own thoughts near a question.
type QuestionThought struct {
	Title, Body, UserTake string
}

// ThoughtsNear returns kept and proposed thoughts closest to v, similarity ≥ minScore.
func ThoughtsNear(ctx context.Context, db *pgxpool.Pool, userID string, v []float32, limit int, minScore float64) ([]QuestionThought, error) {
	rows, err := db.Query(ctx, `select title, body, coalesce(user_take, '') from (
			select title, body, user_take, 1 - (embedding <=> $2::vector) as score from thoughts
			where user_id = $1 and status <> 'dismissed' and embedding is not null) t
		where score >= $3 order by score desc limit $4`, userID, Vector(v), minScore, limit)
	if err != nil {
		return nil, fmt.Errorf("thoughts near: %w", err)
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (QuestionThought, error) {
		var t QuestionThought
		return t, r.Scan(&t.Title, &t.Body, &t.UserTake)
	})
}

// CountAICalls counts the user's ai_calls with one of purposes since a moment, and gives the
// oldest of them (zero when none), for per-user limits shared with the Node web app.
func CountAICalls(ctx context.Context, db *pgxpool.Pool, userID string, purposes []string, since time.Time) (int, time.Time, error) {
	var n int
	var oldest *time.Time
	err := db.QueryRow(ctx,
		`select count(*)::int, min(created_at) from ai_calls
		 where user_id = $1 and purpose = any($2) and created_at >= $3`,
		userID, purposes, since).Scan(&n, &oldest)
	if err != nil {
		return 0, time.Time{}, fmt.Errorf("count ai calls: %w", err)
	}
	if oldest == nil {
		return n, time.Time{}, nil
	}
	return n, *oldest, nil
}

// UpcomingReminder is a pending reminder with what it is about.
type UpcomingReminder struct {
	At    time.Time
	Title string
}

// UpcomingReminders lists the user's pending reminders, soonest first, and their timezone.
func UpcomingReminders(ctx context.Context, db *pgxpool.Pool, userID string, limit int) ([]UpcomingReminder, string, error) {
	var tz string
	if err := db.QueryRow(ctx, `select timezone from users where id = $1`, userID).Scan(&tz); err != nil {
		return nil, "", fmt.Errorf("user timezone: %w", err)
	}
	rows, err := db.Query(ctx, `select r.remind_at, coalesce(nullif(i.title, ''), left(coalesce(i.clean_text, i.raw_text, ''), 120))
		from reminders r join items i on i.id = r.item_id and i.user_id = r.user_id
		where r.user_id = $1 and r.status = 'pending' order by r.remind_at limit $2`, userID, limit)
	if err != nil {
		return nil, "", fmt.Errorf("upcoming reminders: %w", err)
	}
	out, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) (UpcomingReminder, error) {
		var u UpcomingReminder
		return u, r.Scan(&u.At, &u.Title)
	})
	if err != nil {
		return nil, "", fmt.Errorf("upcoming reminders: %w", err)
	}
	return out, tz, nil
}
