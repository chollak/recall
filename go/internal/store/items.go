package store

import (
	"context"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Item is a record as the processing job needs it.
type Item struct {
	ID, UserID, Type          string
	SourceURL, RawText, Title string
	TelegramFileID            string
	MediaDurationSec          int
}

// StuckAfter: an item "processing" this long lost its worker (restart, deploy, OOM).
const StuckAfter = 10 * time.Minute

// ReleaseStuckItems puts items stuck in processing back to new; returns how many.
func ReleaseStuckItems(ctx context.Context, db *pgxpool.Pool, now time.Time) (int, error) {
	tag, err := db.Exec(ctx, `update items set status = 'new', updated_at = now()
		where status = 'processing' and updated_at < $1`, now.Add(-StuckAfter))
	if err != nil {
		return 0, fmt.Errorf("release stuck items: %w", err)
	}
	return int(tag.RowsAffected()), nil
}

// ListItemsToProcess returns new items, then failed ones worth another try (failed over
// retryAfter ago and saved within retryWindow), oldest first.
func ListItemsToProcess(ctx context.Context, db *pgxpool.Pool, now time.Time, retryAfter, retryWindow time.Duration, limit int) ([]string, error) {
	rows, err := db.Query(ctx, `select id from items
		where status = 'new'
		   or (status = 'failed' and updated_at < $1 and created_at > $2)
		order by (status = 'new') desc, created_at limit $3`,
		now.Add(-retryAfter), now.Add(-retryWindow), limit)
	if err != nil {
		return nil, fmt.Errorf("list items to process: %w", err)
	}
	return pgx.CollectRows(rows, pgx.RowTo[string])
}

// ClaimItem takes a new or failed item; ok is false when it is gone, done or taken.
func ClaimItem(ctx context.Context, db *pgxpool.Pool, id string) (Item, bool, error) {
	var it Item
	var src, raw, title, file *string
	var dur *int
	err := db.QueryRow(ctx, `update items set status = 'processing', error = null, updated_at = now()
		where id = $1 and status in ('new', 'failed')
		returning id, user_id, type::text, source_url, raw_text, title, telegram_file_id, media_duration_sec`, id).
		Scan(&it.ID, &it.UserID, &it.Type, &src, &raw, &title, &file, &dur)
	if err == pgx.ErrNoRows {
		return Item{}, false, nil
	}
	if err != nil {
		return Item{}, false, fmt.Errorf("claim item: %w", err)
	}
	it.SourceURL, it.RawText, it.Title, it.TelegramFileID = deref(src), deref(raw), deref(title), deref(file)
	if dur != nil {
		it.MediaDurationSec = *dur
	}
	return it, true, nil
}

func deref(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}

// ReleaseItem puts a claimed item back to new.
func ReleaseItem(ctx context.Context, db *pgxpool.Pool, userID, id string) error {
	_, err := db.Exec(ctx, `update items set status = 'new' where id = $2 and user_id = $1`, userID, id)
	return wrap("release item", err)
}

// FailItem marks the item failed with a short reason.
func FailItem(ctx context.Context, db *pgxpool.Pool, userID, id, reason string) error {
	if r := []rune(reason); len(r) > 500 {
		reason = string(r[:500])
	}
	_, err := db.Exec(ctx, `update items set status = 'failed', error = $3 where id = $2 and user_id = $1`, userID, id, reason)
	return wrap("fail item", err)
}

// SetItemRawText stores a voice transcript, so a retry does not pay for it twice.
func SetItemRawText(ctx context.Context, db *pgxpool.Pool, userID, id, text string) error {
	_, err := db.Exec(ctx, `update items set raw_text = $3, updated_at = now() where id = $2 and user_id = $1`, userID, id, text)
	return wrap("set raw text", err)
}

// ItemResult is what the analysis gives an item.
type ItemResult struct {
	Title, Summary, CleanText, Kind, Para string
	Tags                                  []string
}

// CompleteItem saves the analysis and its tags in one transaction and marks the item ready.
func CompleteItem(ctx context.Context, db *pgxpool.Pool, userID, id string, r ItemResult) error {
	return wrap("complete item", pgx.BeginFunc(ctx, db, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `update items set title = $3, summary = $4, clean_text = $5,
			kind = coalesce($6::item_kind, kind), para = coalesce($7::para, para),
			status = 'ready', error = null, updated_at = now() where id = $2 and user_id = $1`,
			userID, id, r.Title, r.Summary, r.CleanText, nullable(r.Kind), nullable(r.Para)); err != nil {
			return err
		}
		if len(r.Tags) == 0 {
			return nil
		}
		if _, err := tx.Exec(ctx, `insert into tags (user_id, name) select $1, unnest($2::text[])
			on conflict (user_id, name) do nothing`, userID, r.Tags); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, `insert into item_tags (item_id, tag_id, source)
			select $2, id, 'ai' from tags where user_id = $1 and name = any($3::text[])
			on conflict do nothing`, userID, id, r.Tags)
		return err
	}))
}

// ListUserTagNames is the user's tag vocabulary, most used first.
func ListUserTagNames(ctx context.Context, db *pgxpool.Pool, userID string, limit int) ([]string, error) {
	rows, err := db.Query(ctx, `select t.name from tags t left join item_tags it on it.tag_id = t.id
		where t.user_id = $1 group by t.id, t.name order by count(it.item_id) desc, t.name limit $2`, userID, limit)
	if err != nil {
		return nil, fmt.Errorf("list tag names: %w", err)
	}
	return pgx.CollectRows(rows, pgx.RowTo[string])
}

// Owner is who an item belongs to, for messages and time zones.
type Owner struct {
	TelegramID int64 // 0 without Telegram
	Timezone   string
}

// GetOwner reads the user's chat and zone.
func GetOwner(ctx context.Context, db *pgxpool.Pool, userID string) (Owner, error) {
	var o Owner
	var tg *int64
	if err := db.QueryRow(ctx, `select telegram_id, timezone from users where id = $1`, userID).Scan(&tg, &o.Timezone); err != nil {
		return Owner{}, fmt.Errorf("get owner: %w", err)
	}
	if tg != nil {
		o.TelegramID = *tg
	}
	return o, nil
}

// BotReplyID is the bot's "saved" reply to the item, 0 when there is none yet.
func BotReplyID(ctx context.Context, db *pgxpool.Pool, userID, id string) (int64, error) {
	var r *int64
	if err := db.QueryRow(ctx, `select bot_reply_id from items where id = $2 and user_id = $1`, userID, id).Scan(&r); err != nil {
		return 0, fmt.Errorf("bot reply id: %w", err)
	}
	if r == nil {
		return 0, nil
	}
	return *r, nil
}

// ScheduleReminder keeps one pending reminder per item: re-processing moves it.
func ScheduleReminder(ctx context.Context, db *pgxpool.Pool, userID, itemID string, at time.Time) error {
	return wrap("schedule reminder", pgx.BeginFunc(ctx, db, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `delete from reminders where item_id = $2 and user_id = $1 and status = 'pending'`, userID, itemID); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, `insert into reminders (user_id, item_id, remind_at) values ($1, $2, $3)`, userID, itemID, at)
		return err
	}))
}

// Vector is pgvector's text form, "[0.1,0.2]".
func Vector(v []float32) string {
	var b strings.Builder
	b.WriteByte('[')
	for i, x := range v {
		if i > 0 {
			b.WriteByte(',')
		}
		b.WriteString(strconv.FormatFloat(float64(x), 'g', -1, 32))
	}
	b.WriteByte(']')
	return b.String()
}

// Chunk is one indexed piece of an item.
type Chunk struct {
	Text      string
	Embedding []float32
}

// ReplaceChunks swaps an item's chunks atomically.
func ReplaceChunks(ctx context.Context, db *pgxpool.Pool, userID, itemID string, chunks []Chunk) error {
	return wrap("replace chunks", pgx.BeginFunc(ctx, db, func(tx pgx.Tx) error {
		// The item must be the user's: chunks have no user_id of their own.
		var ok bool
		if err := tx.QueryRow(ctx, `select exists (select 1 from items where id = $2 and user_id = $1)`, userID, itemID).Scan(&ok); err != nil || !ok {
			return fmt.Errorf("item not found: %v", err)
		}
		if _, err := tx.Exec(ctx, `delete from chunks where item_id = $1`, itemID); err != nil {
			return err
		}
		for i, c := range chunks {
			if _, err := tx.Exec(ctx, `insert into chunks (item_id, idx, text, embedding) values ($1, $2, $3, $4::vector)`,
				itemID, i, c.Text, Vector(c.Embedding)); err != nil {
				return err
			}
		}
		return nil
	}))
}

// Similar is a related item and its cosine similarity.
type Similar struct {
	ItemID string
	Score  float64
}

// FindSimilarItems returns the user's other items closest to v by their best chunk.
func FindSimilarItems(ctx context.Context, db *pgxpool.Pool, userID, itemID string, v []float32, limit int, minScore float64) ([]Similar, error) {
	rows, err := db.Query(ctx, `select c.item_id, max(1 - (c.embedding <=> $3::vector)) as score
		from chunks c join items i on i.id = c.item_id
		where i.user_id = $1 and c.item_id <> $2
		group by c.item_id having max(1 - (c.embedding <=> $3::vector)) >= $4
		order by score desc limit $5`, userID, itemID, Vector(v), minScore, limit)
	if err != nil {
		return nil, fmt.Errorf("find similar items: %w", err)
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (Similar, error) {
		var s Similar
		return s, r.Scan(&s.ItemID, &s.Score)
	})
}

// SaveItemLinks stores links both ways, so either item lists the other as related.
func SaveItemLinks(ctx context.Context, db *pgxpool.Pool, itemID string, links []Similar) error {
	for _, l := range links {
		if _, err := db.Exec(ctx, `insert into item_links (from_item_id, to_item_id, score) values ($1, $2, $3), ($2, $1, $3)
			on conflict (from_item_id, to_item_id) do update set score = excluded.score`, itemID, l.ItemID, l.Score); err != nil {
			return fmt.Errorf("save item links: %w", err)
		}
	}
	return nil
}

// Mention is a person an item names.
type Mention struct {
	Name, Context string
	Known         bool
}

// PeopleRelation is "a knows b" from one item.
type PeopleRelation struct{ A, B, Relation string }

// LinkPeopleToItem matches mentioned people by full name, first name or alias (creating
// the rest), links them to the item and records who knows whom. Mirrors linkPeopleToItem.
func LinkPeopleToItem(ctx context.Context, db *pgxpool.Pool, userID, itemID string, mentions []Mention, relations []PeopleRelation) ([]string, error) {
	var ids []string
	byName := map[string]string{}
	for _, m := range mentions {
		lower := strings.ToLower(m.Name)
		var id string
		var known bool
		err := db.QueryRow(ctx, `select id, known_directly from people where user_id = $1 and (
			lower(name) = $2 or lower(split_part(name, ' ', 1)) = $2
			or exists (select 1 from unnest(aliases) a where lower(a) = $2)) limit 1`, userID, lower).Scan(&id, &known)
		switch {
		case err == pgx.ErrNoRows:
			if err := db.QueryRow(ctx, `insert into people (user_id, name, notes, known_directly) values ($1, $2, $3, $4) returning id`,
				userID, m.Name, nullable(m.Context), m.Known).Scan(&id); err != nil {
				return nil, fmt.Errorf("create person: %w", err)
			}
		case err != nil:
			return nil, fmt.Errorf("find person: %w", err)
		case m.Known && !known:
			if _, err := db.Exec(ctx, `update people set known_directly = true where id = $2 and user_id = $1`, userID, id); err != nil {
				return nil, err
			}
		}
		byName[lower] = id
		byName[strings.Split(lower, " ")[0]] = id
		if containsStr(ids, id) {
			continue
		}
		ids = append(ids, id)
		if _, err := db.Exec(ctx, `insert into item_people (item_id, person_id) values ($1, $2) on conflict do nothing`, itemID, id); err != nil {
			return nil, fmt.Errorf("link person: %w", err)
		}
	}
	for _, r := range relations {
		from, to := byName[strings.ToLower(r.A)], byName[strings.ToLower(r.B)]
		if from == "" || to == "" || from == to {
			continue
		}
		var edgeFrom, edgeTo string
		var rel *string
		err := db.QueryRow(ctx, `select from_person_id, to_person_id, relation from person_edges
			where (from_person_id = $1 and to_person_id = $2) or (from_person_id = $2 and to_person_id = $1) limit 1`,
			from, to).Scan(&edgeFrom, &edgeTo, &rel)
		switch {
		case err == pgx.ErrNoRows:
			_, err = db.Exec(ctx, `insert into person_edges (from_person_id, to_person_id, relation) values ($1, $2, $3)`, from, to, nullable(r.Relation))
		case err == nil && rel == nil && r.Relation != "":
			_, err = db.Exec(ctx, `update person_edges set relation = $3 where from_person_id = $1 and to_person_id = $2`, edgeFrom, edgeTo, r.Relation)
		}
		if err != nil {
			return nil, fmt.Errorf("connect people: %w", err)
		}
	}
	return ids, nil
}

func wrap(what string, err error) error {
	if err != nil {
		return fmt.Errorf("%s: %w", what, err)
	}
	return nil
}

// Unindexed is a ready record without chunks, with the text to index.
type Unindexed struct {
	Item
	Summary, Text string
}

// ListUnindexedItems returns ready records without chunks, newest first (records processed
// before indexing existed, or seeded). Mirrors listUnindexedItems.
func ListUnindexedItems(ctx context.Context, db *pgxpool.Pool, limit int) ([]Unindexed, error) {
	rows, err := db.Query(ctx, `select i.id, i.user_id, coalesce(i.title, ''), coalesce(i.summary, ''),
			coalesce(i.clean_text, i.raw_text, i.summary, '')
		from items i where i.status = 'ready' and not exists (select 1 from chunks c where c.item_id = i.id)
		order by i.created_at desc limit $1`, limit)
	if err != nil {
		return nil, fmt.Errorf("list unindexed items: %w", err)
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (Unindexed, error) {
		var u Unindexed
		return u, r.Scan(&u.ID, &u.UserID, &u.Title, &u.Summary, &u.Text)
	})
}
