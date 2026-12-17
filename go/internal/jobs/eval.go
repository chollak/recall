package jobs

import (
	"context"
	"log/slog"
	"time"

	"github.com/chollak/recall/go/internal/ai"
	"github.com/chollak/recall/go/internal/chat"
	"github.com/chollak/recall/go/internal/eval"
	"github.com/chollak/recall/go/internal/logx"
	"github.com/chollak/recall/go/internal/store"
	"github.com/jackc/pgx/v5/pgxpool"
)

// evalNewPerRun caps the questions written in one run, so a large base fills its set over
// a few weeks instead of in one burst of model calls.
const evalNewPerRun = 10

// RunSearchEval checks search once a week per user: it tops the test set up toward 40
// questions, searches each, and stores hit@1, hit@5 and MRR (also logged, for Better Stack).
func RunSearchEval(ctx context.Context, db *pgxpool.Pool, p ai.Provider, log *slog.Logger, now time.Time) (int, error) {
	users, err := store.UsersDueEval(ctx, db, now)
	if err != nil {
		return 0, err
	}
	done := 0
	for _, userID := range users {
		uctx := logx.With(ctx, logx.Fields{UserID: userID})
		score, err := evalUser(uctx, db, p, log, userID, now)
		if err != nil {
			log.ErrorContext(uctx, "search check failed", "err", err)
			continue
		}
		log.InfoContext(uctx, "search check", "questions", score.Questions,
			"hit_at_1", score.HitAt1, "hit_at_5", score.HitAt5, "mrr", score.MRR)
		done++
	}
	return done, nil
}

func evalUser(ctx context.Context, db *pgxpool.Pool, p ai.Provider, log *slog.Logger, userID string, now time.Time) (eval.Score, error) {
	set, err := store.EvalQuestions(ctx, db, userID)
	if err != nil {
		return eval.Score{}, err
	}
	if missing := min(eval.SetSize-len(set), evalNewPerRun); missing > 0 {
		cands, err := store.EvalCandidates(ctx, db, userID, missing)
		if err != nil {
			return eval.Score{}, err
		}
		for _, c := range cands {
			q, err := eval.Question(ctx, p, userID, c.Title, c.Summary)
			if err != nil {
				log.WarnContext(ctx, "test question not written", "item_id", c.ItemID, "err", err)
				continue
			}
			if err := store.AddEvalQuestion(ctx, db, userID, c.ItemID, q); err != nil {
				return eval.Score{}, err
			}
		}
		if set, err = store.EvalQuestions(ctx, db, userID); err != nil {
			return eval.Score{}, err
		}
	}
	ranks := make([]int, 0, len(set))
	for _, q := range set {
		ids, err := chat.SearchIDs(ctx, db, p, userID, q.Question)
		if err != nil {
			return eval.Score{}, err
		}
		ranks = append(ranks, eval.Rank(ids, q.ItemID))
	}
	score := eval.Summarize(ranks)
	return score, store.SaveEvalRun(ctx, db, userID, score.Questions, score.HitAt1, score.HitAt5, score.MRR, now)
}
