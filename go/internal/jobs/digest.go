package jobs

import (
	"context"
	"fmt"
	"log/slog"
	"strings"
	"time"

	"github.com/chollak/recall/go/internal/ai"
	"github.com/chollak/recall/go/internal/digest"
	"github.com/chollak/recall/go/internal/logx"
	"github.com/chollak/recall/go/internal/store"
	"github.com/jackc/pgx/v5/pgxpool"
)

// SendWeeklyDigests sends the digest, then the topic pages check, to every user for whom
// it is Sunday evening and who has not had this week's digest. A failure releases the
// week for the next run.
func SendWeeklyDigests(ctx context.Context, db *pgxpool.Pool, p ai.Provider, tg Sender, log *slog.Logger, now time.Time) (int, error) {
	users, err := store.ListDigestRecipients(ctx, db)
	if err != nil {
		return 0, err
	}
	sent := 0
	for _, u := range users {
		uctx := logx.With(ctx, logx.Fields{UserID: u.UserID})
		loc, err := time.LoadLocation(u.Timezone)
		if err != nil {
			log.WarnContext(uctx, "bad user timezone, using Asia/Tashkent", "timezone", u.Timezone)
			loc, _ = time.LoadLocation("Asia/Tashkent")
		}
		from := digest.DueWeek(now, loc)
		if from.IsZero() {
			continue
		}
		id, err := store.ClaimDigest(uctx, db, u.UserID, from)
		if err != nil {
			return sent, err
		}
		if id == "" {
			continue
		}
		ok, err := sendOneDigest(uctx, db, p, tg, u, id, from, now)
		if err != nil {
			log.WarnContext(uctx, "weekly digest failed, will retry", "err", err)
			if relErr := store.ReleaseDigest(uctx, db, u.UserID, id); relErr != nil {
				return sent, fmt.Errorf("after failed digest: %w", relErr)
			}
			continue
		}
		if ok {
			sent++
		}
	}
	return sent, nil
}

func sendOneDigest(ctx context.Context, db *pgxpool.Pool, p ai.Provider, tg Sender, u store.DigestRecipient, id string, from, now time.Time) (bool, error) {
	items, err := store.ListItemsForDigest(ctx, db, u.UserID, from, now)
	if err != nil {
		return false, err
	}
	pages, err := store.ListTopicPagesForLint(ctx, db, u.UserID, from, now, now.Add(-digest.StaleDays*24*time.Hour))
	if err != nil {
		return false, err
	}
	lint := digest.Lint(pages, now)
	if len(items) < digest.MinItems && lint == "" {
		return false, store.CompleteDigest(ctx, db, u.UserID, id, "", len(items), nil)
	}
	// A quiet week still gets the topic check, without the AI-written part.
	var parts []string
	if len(items) >= digest.MinItems {
		text, err := digest.Compose(ctx, p, u.UserID, items)
		if err != nil {
			return false, err
		}
		parts = append(parts, text)
	}
	if lint != "" {
		parts = append(parts, lint)
	}
	text := strings.Join(parts, "\n\n")
	if _, err := tg.Send(ctx, u.TelegramID, text, nil); err != nil {
		return false, err
	}
	sentAt := time.Now()
	return true, store.CompleteDigest(ctx, db, u.UserID, id, text, len(items), &sentAt)
}
