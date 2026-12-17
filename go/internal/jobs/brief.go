package jobs

import (
	"context"
	"fmt"
	"log/slog"
	"time"

	"github.com/chollak/recall/go/internal/ai"
	"github.com/chollak/recall/go/internal/brief"
	"github.com/chollak/recall/go/internal/calendar"
	"github.com/chollak/recall/go/internal/logx"
	"github.com/chollak/recall/go/internal/store"
	"github.com/jackc/pgx/v5/pgxpool"
)

// BriefThoughts is how many old thoughts come back each morning.
const BriefThoughts = 3

// SendMorningBriefs sends the brief to every user whose brief hour has come today: old
// thoughts worth remembering, a question about them, birthdays, and how many new thoughts
// wait. Nothing to say means no message. A failure releases the day for the next run.
func SendMorningBriefs(ctx context.Context, db *pgxpool.Pool, p ai.Provider, tg Sender, cal *calendar.Source, log *slog.Logger, now time.Time) (int, error) {
	users, err := store.ListBriefRecipients(ctx, db)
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
		day := brief.DueDay(now, loc, u.BriefHour)
		if day == "" {
			continue
		}
		id, err := store.ClaimBrief(uctx, db, u.UserID, day)
		if err != nil {
			return sent, err
		}
		if id == "" {
			continue
		}
		meetings := todaysMeetings(uctx, db, cal, log, u, loc, now)
		ok, err := sendOneBrief(uctx, db, p, tg, u, loc, day, id, meetings, now)
		if err != nil {
			log.WarnContext(uctx, "morning brief failed, will retry", "err", err)
			if relErr := store.ReleaseBrief(uctx, db, u.UserID, id); relErr != nil {
				return sent, fmt.Errorf("after failed brief: %w", relErr)
			}
			continue
		}
		if ok {
			sent++
		}
	}
	return sent, nil
}

// todaysMeetings reads the person's calendar; a calendar that cannot be read leaves the
// section out rather than holding up the brief.
func todaysMeetings(ctx context.Context, db *pgxpool.Pool, cal *calendar.Source, log *slog.Logger, u store.BriefRecipient, loc *time.Location, now time.Time) []brief.Meeting {
	if cal == nil || u.Calendar == "" {
		return nil
	}
	day, err := cal.Day(ctx, u.Calendar, now, loc)
	if err != nil {
		log.WarnContext(ctx, "calendar not read", "err", err)
		return nil
	}
	if len(day) == 0 {
		return nil
	}
	people, err := store.PeopleWithNotes(ctx, db, u.UserID)
	if err != nil {
		log.WarnContext(ctx, "people for meetings not read", "err", err)
	}
	return brief.Meetings(day, people)
}

func sendOneBrief(ctx context.Context, db *pgxpool.Pool, p ai.Provider, tg Sender, u store.BriefRecipient, loc *time.Location, day, id string, meetings []brief.Meeting, now time.Time) (bool, error) {
	thoughts, err := store.PickThoughtsToResurface(ctx, db, u.UserID, now, BriefThoughts)
	if err != nil {
		return false, err
	}
	pending, err := store.CountProposedThoughts(ctx, db, u.UserID)
	if err != nil {
		return false, err
	}
	people, err := store.ListBirthdays(ctx, db, u.UserID)
	if err != nil {
		return false, err
	}
	birthdays := brief.UpcomingBirthdays(people, day, 3)
	// What Recall changed by itself since the last brief, with «Отменить» per change.
	if err := sendReport(ctx, db, tg, u); err != nil {
		return false, err
	}
	if len(thoughts) == 0 && pending == 0 && len(birthdays) == 0 && len(meetings) == 0 {
		return false, store.CompleteBrief(ctx, db, u.UserID, id, "", nil)
	}
	profile, err := store.GetProfile(ctx, db, u.UserID)
	if err != nil {
		return false, err
	}
	text := brief.Compose(brief.Input{
		Thoughts:  thoughts,
		Question:  brief.Question(ctx, p, u.UserID, profile, thoughts),
		Pending:   pending,
		Birthdays: birthdays,
		Meetings:  meetings,
		Loc:       loc,
	})
	if _, err := tg.Send(ctx, u.TelegramID, text, nil); err != nil {
		return false, err
	}
	ids := make([]string, len(thoughts))
	for i, t := range thoughts {
		ids[i] = t.ID
	}
	if err := store.MarkThoughtsShown(ctx, db, u.UserID, ids, now); err != nil {
		return false, err
	}
	sentAt := time.Now()
	return true, store.CompleteBrief(ctx, db, u.UserID, id, text, &sentAt)
}

// reportLimit: changes listed per report; the rest wait for the next morning.
const reportLimit = 8

func sendReport(ctx context.Context, db *pgxpool.Pool, tg Sender, u store.BriefRecipient) error {
	actions, err := store.UnreportedActions(ctx, db, u.UserID, reportLimit)
	if err != nil || len(actions) == 0 {
		return err
	}
	text, buttons := ReportMessage(actions)
	if _, err := tg.Send(ctx, u.TelegramID, text, buttons); err != nil {
		return err
	}
	ids := make([]string, len(actions))
	for i, a := range actions {
		ids[i] = a.ID
	}
	return store.MarkActionsReported(ctx, db, u.UserID, ids)
}
