package store

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Topic is a wiki page. Revision guards rewrites: a write based on an older one is refused.
type Topic struct {
	ID, ParentID, Title, Summary, Body string
	Revision                           int
	Kind                               string
}

// TopicThought is a record's thought on its way into pages.
type TopicThought struct {
	ID, Title, Body, UserTake string
	Observed                  time.Time // the record's date: when this was learned
}

// ErrTopicConflict: the page changed since it was read.
var ErrTopicConflict = errors.New("topic changed since it was read")

const topicCols = `id, coalesce(parent_id::text, ''), title, summary, body, revision, kind::text`

func scanTopic(row pgx.Row) (Topic, bool, error) {
	var t Topic
	err := row.Scan(&t.ID, &t.ParentID, &t.Title, &t.Summary, &t.Body, &t.Revision, &t.Kind)
	if err == pgx.ErrNoRows {
		return Topic{}, false, nil
	}
	return t, err == nil, err
}

// ListItemsWithoutTopics returns records whose thoughts are extracted but not yet written
// into pages, oldest first, skipping ids in skip.
func ListItemsWithoutTopics(ctx context.Context, db *pgxpool.Pool, skip []string, now time.Time, limit int) ([]ItemRef, error) {
	if skip == nil {
		skip = []string{}
	}
	// Pages are assembled at night, from 03:00 to 06:00 in the user's time zone: the day's
	// records land together, and the morning report can show what changed.
	rows, err := db.Query(ctx, `select i.id, i.user_id from items i join users u on u.id = i.user_id
		where i.thoughts_at is not null and i.topics_at is null and not (i.id::text = any($1))
			and extract(hour from $3::timestamptz at time zone coalesce(u.timezone, 'UTC')) between $4 and $5
		order by i.created_at limit $2`, skip, limit, now, NightStartHour, NightStartHour+NightHours-1)
	if err != nil {
		return nil, fmt.Errorf("list items without topics: %w", err)
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (ItemRef, error) {
		var it ItemRef
		return it, r.Scan(&it.ID, &it.UserID)
	})
}

// The night window for page assembly, in the user's local hours.
const (
	NightStartHour = 3
	NightHours     = 3
)

// MarkItemTopics records that the record's thoughts are in pages.
func MarkItemTopics(ctx context.Context, db *pgxpool.Pool, userID, itemID string) error {
	_, err := db.Exec(ctx, `update items set topics_at = now() where id = $2 and user_id = $1`, userID, itemID)
	return wrap("mark item topics", err)
}

// ListThoughtsForTopics is a record's thoughts that are not dismissed, oldest first.
func ListThoughtsForTopics(ctx context.Context, db *pgxpool.Pool, userID, itemID string) ([]TopicThought, error) {
	rows, err := db.Query(ctx, `select t.id, t.title, t.body, coalesce(t.user_take, ''), i.created_at
		from thoughts t join items i on i.id = t.item_id
		where t.user_id = $1 and t.item_id = $2 and t.status <> 'dismissed' order by t.created_at`, userID, itemID)
	if err != nil {
		return nil, fmt.Errorf("list thoughts for topics: %w", err)
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (TopicThought, error) {
		var t TopicThought
		return t, r.Scan(&t.ID, &t.Title, &t.Body, &t.UserTake, &t.Observed)
	})
}

// FindSimilarTopics returns the user's pages closest to v, cosine similarity ≥ minScore.
func FindSimilarTopics(ctx context.Context, db *pgxpool.Pool, userID string, v []float32, limit int, minScore float64) ([]Topic, error) {
	rows, err := db.Query(ctx, `select `+topicCols+` from (
			select *, 1 - (embedding <=> $2::vector) as score from topics where user_id = $1 and embedding is not null) t
		where score >= $3 order by score desc limit $4`, userID, Vector(v), minScore, limit)
	if err != nil {
		return nil, fmt.Errorf("find similar topics: %w", err)
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (Topic, error) {
		t, _, err := scanTopic(r)
		return t, err
	})
}

// GetTopic reads one page; ok is false when it is gone.
func GetTopic(ctx context.Context, db *pgxpool.Pool, userID, id string) (Topic, bool, error) {
	t, ok, err := scanTopic(db.QueryRow(ctx, `select `+topicCols+` from topics where id = $2 and user_id = $1`, userID, id))
	return t, ok, wrap("get topic", err)
}

// FindTopicByTitle looks a page up by title, ignoring case.
func FindTopicByTitle(ctx context.Context, db *pgxpool.Pool, userID, title string) (Topic, bool, error) {
	t, ok, err := scanTopic(db.QueryRow(ctx, `select `+topicCols+` from topics
		where user_id = $1 and lower(title) = lower($2)`, userID, strings.TrimSpace(title)))
	return t, ok, wrap("find topic by title", err)
}

// ListTopicTitles is every page title of the user, by title.
func ListTopicTitles(ctx context.Context, db *pgxpool.Pool, userID string) ([]string, error) {
	rows, err := db.Query(ctx, `select title from topics where user_id = $1 order by title`, userID)
	if err != nil {
		return nil, fmt.Errorf("list topic titles: %w", err)
	}
	return pgx.CollectRows(rows, pgx.RowTo[string])
}

// TopicSources maps citation numbers to thought ids for one page.
func TopicSources(ctx context.Context, db *pgxpool.Pool, userID, topicID string) (map[int]string, error) {
	rows, err := db.Query(ctx, `select s.ref, s.thought_id from topic_sources s
		join thoughts t on t.id = s.thought_id where s.topic_id = $2 and t.user_id = $1`, userID, topicID)
	if err != nil {
		return nil, fmt.Errorf("topic sources: %w", err)
	}
	defer rows.Close()
	out := map[int]string{}
	for rows.Next() {
		var ref int
		var id string
		if err := rows.Scan(&ref, &id); err != nil {
			return nil, fmt.Errorf("topic sources: %w", err)
		}
		out[ref] = id
	}
	return out, wrap("topic sources", rows.Err())
}

// TopicWrite is one page to create (ID "") or rewrite (ID and the Revision it was read at).
type TopicWrite struct {
	ID                   string
	Revision             int
	ParentID             string
	Title, Summary, Body string
	Embedding            []float32
	// Sources are new citations: thought id → number. Numbers already on the page stay.
	Sources map[string]int
	// LinkTitles are pages the text links to with [[ ]]; unknown titles are ignored.
	LinkTitles []string
	// Facts learned in this write, see FactWrite.
	Facts []FactWrite
	// Kind and PersonID are set when a page is created ("" = topic, none); a rewrite keeps them.
	Kind, PersonID string
}

// WriteTopic creates or rewrites a page with its new citations and links, in one transaction.
// The text before a rewrite goes to topic_revisions, so it can be undone. Mirrors writeTopic.
func WriteTopic(ctx context.Context, db *pgxpool.Pool, userID string, w TopicWrite, now time.Time) (Topic, error) {
	var t Topic
	err := pgx.BeginFunc(ctx, db, func(tx pgx.Tx) error {
		var vec *string
		if len(w.Embedding) > 0 {
			s := Vector(w.Embedding)
			vec = &s
		}
		var parent *string
		if w.ParentID != "" {
			parent = &w.ParentID
		}
		title, summary, body := strings.TrimSpace(w.Title), strings.TrimSpace(w.Summary), strings.TrimSpace(w.Body)
		var ok bool
		var err error
		if w.ID != "" {
			if _, err := tx.Exec(ctx, `insert into topic_revisions (user_id, topic_id, revision, title, summary, body)
				select user_id, id, revision, title, summary, body from topics
				where id = $2 and user_id = $1 and revision = $3
				on conflict do nothing`, userID, w.ID, w.Revision); err != nil {
				return err
			}
			t, ok, err = scanTopic(tx.QueryRow(ctx, `update topics set parent_id = $4, title = $5, summary = $6, body = $7,
					embedding = $8::vector, written_at = $9, updated_at = $9, revision = revision + 1
				where id = $2 and user_id = $1 and revision = $3 returning `+topicCols,
				userID, w.ID, w.Revision, parent, title, summary, body, vec, now))
			if err != nil {
				return err
			}
			if !ok {
				return ErrTopicConflict
			}
			if err := recordTopicUpdate(ctx, tx, userID, t.ID, t.Title, w.Revision, t.Revision); err != nil {
				return err
			}
		} else {
			if t, _, err = scanTopic(tx.QueryRow(ctx, `insert into topics (user_id, parent_id, title, summary, body, embedding, written_at, kind, person_id)
				values ($1, $2, $3, $4, $5, $6::vector, $7, coalesce(nullif($8, ''), 'topic')::topic_kind,
					(select id from people where id::text = nullif($9, '') and user_id = $1)) returning `+topicCols,
				userID, parent, title, summary, body, vec, now, w.Kind, w.PersonID)); err != nil {
				return err
			}
		}
		for thoughtID, ref := range w.Sources {
			// Only the user's own thoughts can be cited.
			if _, err := tx.Exec(ctx, `insert into topic_sources (topic_id, thought_id, ref)
				select $2, id, $4 from thoughts where id = $3 and user_id = $1
				on conflict do nothing`, userID, t.ID, thoughtID, ref); err != nil {
				return err
			}
		}
		if err := writeFacts(ctx, tx, userID, t.ID, w.Facts, now); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `delete from topic_links where from_topic_id = $1`, t.ID); err != nil {
			return err
		}
		lower := make([]string, 0, len(w.LinkTitles))
		for _, l := range w.LinkTitles {
			if l = strings.ToLower(strings.TrimSpace(l)); l != "" {
				lower = append(lower, l)
			}
		}
		if len(lower) > 0 {
			_, err = tx.Exec(ctx, `insert into topic_links (from_topic_id, to_topic_id)
				select $2, id from topics where user_id = $1 and id <> $2 and lower(title) = any($3)
				on conflict do nothing`, userID, t.ID, lower)
		}
		return err
	})
	if errors.Is(err, ErrTopicConflict) {
		return Topic{}, err
	}
	return t, wrap("write topic", err)
}

// MaxTopicRef is the highest citation number on a page, 0 for none.
func MaxTopicRef(ctx context.Context, db *pgxpool.Pool, topicID string) (int, error) {
	var n int
	err := db.QueryRow(ctx, `select coalesce(max(ref), 0) from topic_sources where topic_id = $1`, topicID).Scan(&n)
	return n, wrap("max topic ref", err)
}

// PersonForPage is the one person card named exactly like a page title; ok is false when none
// or several match, so a page never lands on the wrong person.
func PersonForPage(ctx context.Context, db *pgxpool.Pool, userID, title string) (string, bool, error) {
	rows, err := db.Query(ctx, `select id from people where user_id = $1 and lower(name) = lower($2) limit 2`, userID, strings.TrimSpace(title))
	if err != nil {
		return "", false, fmt.Errorf("person for page: %w", err)
	}
	ids, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil || len(ids) != 1 {
		return "", false, wrap("person for page", err)
	}
	return ids[0], true, nil
}

// PersonPage is the page about a person card, if there is one.
func PersonPage(ctx context.Context, db *pgxpool.Pool, userID, personID string) (Topic, bool, error) {
	t, ok, err := scanTopic(db.QueryRow(ctx, `select `+topicCols+` from topics where user_id = $1 and person_id = $2`, userID, personID))
	return t, ok, wrap("person page", err)
}

// LinkPersonPages turns topic pages titled exactly like one person card into that person's page.
// It catches pages written before pages had kinds. Returns how many pages changed.
func LinkPersonPages(ctx context.Context, db *pgxpool.Pool, userID string) (int64, error) {
	tag, err := db.Exec(ctx, `update topics t set kind = 'person', person_id = p.id
		from people p
		where t.user_id = $1 and p.user_id = $1 and t.kind = 'topic' and t.person_id is null
			and lower(t.title) = lower(p.name)
			and (select count(*) from people q where q.user_id = $1 and lower(q.name) = lower(p.name)) = 1
			and not exists (select 1 from topics o where o.user_id = $1 and o.person_id = p.id)`, userID)
	return tag.RowsAffected(), wrap("link person pages", err)
}
