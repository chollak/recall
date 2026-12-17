package store

import (
	"context"
	"fmt"
	"time"

	"github.com/chollak/recall/go/internal/brief"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// BriefRecipient is a user the bot can write to who has the morning brief on.
type BriefRecipient struct {
	UserID     string
	TelegramID int64
	Timezone   string
	BriefHour  int
	// Calendar is the sealed iCal link; "" when no calendar is connected.
	Calendar string
}

// ListBriefRecipients returns users with Telegram and the brief turned on, oldest first.
func ListBriefRecipients(ctx context.Context, db *pgxpool.Pool) ([]BriefRecipient, error) {
	rows, err := db.Query(ctx, `select id, telegram_id, timezone, brief_hour, coalesce(calendar_url, '') from users
		where telegram_id is not null and brief_enabled order by created_at`)
	if err != nil {
		return nil, fmt.Errorf("list brief recipients: %w", err)
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (BriefRecipient, error) {
		var b BriefRecipient
		return b, r.Scan(&b.UserID, &b.TelegramID, &b.Timezone, &b.BriefHour, &b.Calendar)
	})
}

// ClaimBrief takes the user's brief for a local day; "" when it is already taken.
func ClaimBrief(ctx context.Context, db *pgxpool.Pool, userID, day string) (string, error) {
	var id string
	err := db.QueryRow(ctx, `insert into briefs (user_id, day) values ($1, $2)
		on conflict (user_id, day) do nothing returning id`, userID, day).Scan(&id)
	if err == pgx.ErrNoRows {
		return "", nil
	}
	if err != nil {
		return "", fmt.Errorf("claim brief: %w", err)
	}
	return id, nil
}

// CompleteBrief stores what was sent; empty text means nothing was worth sending.
func CompleteBrief(ctx context.Context, db *pgxpool.Pool, userID, briefID, text string, sentAt *time.Time) error {
	var t any
	if text != "" {
		t = text
	}
	_, err := db.Exec(ctx, `update briefs set text = $3, sent_at = $4 where id = $2 and user_id = $1`,
		userID, briefID, t, sentAt)
	if err != nil {
		return fmt.Errorf("complete brief: %w", err)
	}
	return nil
}

// ReleaseBrief drops a claim after a failure, so the next run tries again.
func ReleaseBrief(ctx context.Context, db *pgxpool.Pool, userID, briefID string) error {
	_, err := db.Exec(ctx, `delete from briefs where id = $2 and user_id = $1`, userID, briefID)
	if err != nil {
		return fmt.Errorf("release brief: %w", err)
	}
	return nil
}

// PickThoughtsToResurface picks kept thoughts older than two days that are due again, on a
// forgetting curve: a thought comes back 3 days after it was first shown, then 6, 12, 24…
// up to 90 days, twice as long when the person wrote their own take on it (it is remembered
// better). Thoughts linked to something saved in the last week come first, then the most
// overdue, so the ones closest to being forgotten resurface before fresh ones.
func PickThoughtsToResurface(ctx context.Context, db *pgxpool.Pool, userID string, now time.Time, limit int) ([]brief.Thought, error) {
	rows, err := db.Query(ctx, `
		with due as (
			select t.*, extract(epoch from $2::timestamptz - coalesce(t.last_shown_at, t.created_at)) / 86400
				/ (least(3 * power(2, greatest(t.show_count - 1, 0)), 90) * (case when t.user_take is null then 1 else 2 end)) as overdue
			from thoughts t
			where t.user_id = $1 and t.status = 'kept' and t.created_at < $2::timestamptz - interval '2 days'
		)
		select t.id, t.title, t.body, t.user_take, t.created_at, i.title
		from due t
		join items i on i.id = t.item_id
		where t.last_shown_at is null or t.overdue >= 1
		order by (
			select count(*) from thought_links l
			join thoughts fresh on fresh.id = l.to_thought_id
			where l.from_thought_id = t.id and fresh.created_at >= $2::timestamptz - interval '7 days'
		) desc, t.overdue desc, t.created_at asc
		limit $3`, userID, now, limit)
	if err != nil {
		return nil, fmt.Errorf("pick thoughts: %w", err)
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (brief.Thought, error) {
		var t brief.Thought
		return t, r.Scan(&t.ID, &t.Title, &t.Body, &t.UserTake, &t.CreatedAt, &t.SourceTitle)
	})
}

// MarkThoughtsShown stamps the thoughts the brief showed.
func MarkThoughtsShown(ctx context.Context, db *pgxpool.Pool, userID string, ids []string, at time.Time) error {
	if len(ids) == 0 {
		return nil
	}
	_, err := db.Exec(ctx, `update thoughts set last_shown_at = $3, show_count = show_count + 1
		where user_id = $1 and id = any($2::uuid[])`, userID, ids, at)
	if err != nil {
		return fmt.Errorf("mark thoughts shown: %w", err)
	}
	return nil
}

// CountProposedThoughts is how many thoughts wait for the user's decision.
func CountProposedThoughts(ctx context.Context, db *pgxpool.Pool, userID string) (int, error) {
	var n int
	err := db.QueryRow(ctx, `select count(*) from thoughts where user_id = $1 and status = 'proposed'`, userID).Scan(&n)
	if err != nil {
		return 0, fmt.Errorf("count proposed thoughts: %w", err)
	}
	return n, nil
}

// ListBirthdays returns the user's people who have a birthday set.
func ListBirthdays(ctx context.Context, db *pgxpool.Pool, userID string) ([]brief.Person, error) {
	rows, err := db.Query(ctx, `select name, birthday, relation_to_me from people
		where user_id = $1 and birthday is not null`, userID)
	if err != nil {
		return nil, fmt.Errorf("list birthdays: %w", err)
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (brief.Person, error) {
		var p brief.Person
		return p, r.Scan(&p.Name, &p.Birthday, &p.RelationToMe)
	})
}

// GetProfile is the owner profile, "" when there is none.
func GetProfile(ctx context.Context, db *pgxpool.Pool, userID string) (string, error) {
	var p *string
	if err := db.QueryRow(ctx, `select profile from users where id = $1`, userID).Scan(&p); err != nil {
		return "", fmt.Errorf("get profile: %w", err)
	}
	if p == nil {
		return "", nil
	}
	return *p, nil
}

// PeopleWithNotes are the user's people that have notes, for meeting lines in the brief.
func PeopleWithNotes(ctx context.Context, db *pgxpool.Pool, userID string) ([]brief.PersonNote, error) {
	rows, err := db.Query(ctx, `select name, notes from people
		where user_id = $1 and coalesce(notes, '') <> '' order by updated_at desc limit 1000`, userID)
	if err != nil {
		return nil, fmt.Errorf("people with notes: %w", err)
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (brief.PersonNote, error) {
		var p brief.PersonNote
		return p, r.Scan(&p.Name, &p.Notes)
	})
}

// SetCalendar stores the sealed calendar link, or clears it with "".
func SetCalendar(ctx context.Context, db *pgxpool.Pool, userID, sealed string) error {
	_, err := db.Exec(ctx, `update users set calendar_url = nullif($2, '') where id = $1`, userID, sealed)
	return wrap("set calendar", err)
}
