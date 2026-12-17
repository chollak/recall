package jobs

import (
	"context"
	"errors"
	"log/slog"
	"strings"
	"time"

	"github.com/chollak/recall/go/internal/ai"
	"github.com/chollak/recall/go/internal/logx"
	"github.com/chollak/recall/go/internal/store"
	"github.com/chollak/recall/go/internal/topics"
	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	// Pages are written one record at a time, so two records never rewrite one page at once.
	topicsPerRun = 1
	// candidateMinScore: pages farther than this from the record are not offered.
	candidateMinScore = 0.25
	topicRetryAfter   = 5 * time.Minute
	topicAttempts     = 3
)

// Topics writes records' thoughts into topic pages. Mirrors apps/worker/src/update-topics.ts.
type Topics struct {
	DB  *pgxpool.Pool
	AI  ai.Provider
	Log *slog.Logger

	retries retryBook
}

// Run handles the oldest record whose thoughts are not yet in pages.
func (t *Topics) Run(ctx context.Context, now time.Time) (int, error) {
	refs, err := store.ListItemsWithoutTopics(ctx, t.DB, t.retries.waiting(now, topicRetryAfter), now, topicsPerRun)
	if err != nil {
		return 0, err
	}
	written := 0
	for _, ref := range refs {
		ictx := logx.With(ctx, logx.Fields{UserID: ref.UserID, ItemID: ref.ID})
		n, err := t.update(ictx, ref, now)
		if err != nil {
			if !t.retries.fail(ref.ID, now, topicAttempts) {
				t.Log.WarnContext(ictx, "topics not updated; will retry", "err", err)
				continue
			}
			t.Log.ErrorContext(ictx, "topics not updated; giving up", "err", err)
			if err := store.MarkItemTopics(ictx, t.DB, ref.UserID, ref.ID); err != nil {
				return written, err
			}
			continue
		}
		t.retries.forget(ref.ID)
		written += n
	}
	return written, nil
}

// badAnswer: the model's answer was unusable; that page is skipped and catches up later.
func badAnswer(err error) bool {
	return errors.Is(err, ai.ErrOutput) || errors.Is(err, ai.ErrRefused)
}

func (t *Topics) update(ctx context.Context, ref store.ItemRef, now time.Time) (int, error) {
	thoughts, err := store.ListThoughtsForTopics(ctx, t.DB, ref.UserID, ref.ID)
	if err != nil {
		return 0, err
	}
	if len(thoughts) == 0 {
		return 0, store.MarkItemTopics(ctx, t.DB, ref.UserID, ref.ID)
	}
	if n, err := store.LinkPersonPages(ctx, t.DB, ref.UserID); err != nil {
		return 0, err
	} else if n > 0 {
		t.Log.InfoContext(ctx, "pages linked to people", "pages", n)
	}
	texts := make([]string, len(thoughts))
	sources := make([]topics.Source, len(thoughts))
	for i, th := range thoughts {
		texts[i] = th.Title + "\n" + th.Body
		sources[i] = topics.Source{Title: th.Title, Body: th.Body, UserTake: th.UserTake}
	}
	vecs, err := t.AI.Embed(ctx, ai.Call{Purpose: "embed_topic", UserID: ref.UserID}, []string{strings.Join(texts, "\n")})
	if err != nil {
		return 0, err
	}
	var similar []store.Topic
	if len(vecs) == 1 {
		if similar, err = store.FindSimilarTopics(ctx, t.DB, ref.UserID, vecs[0], 12, candidateMinScore); err != nil {
			return 0, err
		}
	}
	candidates, err := t.withParents(ctx, ref.UserID, similar)
	if err != nil {
		return 0, err
	}
	owner, err := store.GetOwner(ctx, t.DB, ref.UserID)
	if err != nil {
		return 0, err
	}
	// Fact dates are shown in the person's own calendar.
	loc, err := time.LoadLocation(owner.Timezone)
	if err != nil {
		loc, _ = time.LoadLocation("Asia/Tashkent")
	}
	plans, err := topics.Route(ctx, t.AI, ref.UserID, sources, candidates)
	if err != nil && !badAnswer(err) {
		return 0, err
	}
	if err != nil {
		t.Log.WarnContext(ctx, "topic routing gave no usable answer", "err", err)
	}
	written := 0
	for _, plan := range plans {
		var picked []store.TopicThought
		for _, n := range plan.Thoughts {
			if n <= len(thoughts) {
				picked = append(picked, thoughts[n-1])
			}
		}
		n, err := t.apply(ctx, ref.UserID, plan, picked, now, loc)
		if err != nil && !badAnswer(err) && !errors.Is(err, store.ErrTopicConflict) {
			return written, err
		}
		if err != nil {
			t.Log.WarnContext(ctx, "topic page not written", "err", err)
		}
		written += n
	}
	if err := store.MarkItemTopics(ctx, t.DB, ref.UserID, ref.ID); err != nil {
		return written, err
	}
	t.Log.InfoContext(ctx, "topics updated", "pages", written, "plans", len(plans))
	return written, nil
}

// withParents adds each candidate's parent, so the model sees the overview page too.
func (t *Topics) withParents(ctx context.Context, userID string, similar []store.Topic) ([]topics.Candidate, error) {
	out := make([]topics.Candidate, 0, len(similar))
	have := map[string]bool{}
	for _, s := range similar {
		have[s.ID] = true
		out = append(out, topics.Candidate{ID: s.ID, Title: s.Title, Summary: s.Summary})
	}
	for _, s := range similar {
		if s.ParentID == "" || have[s.ParentID] {
			continue
		}
		p, ok, err := store.GetTopic(ctx, t.DB, userID, s.ParentID)
		if err != nil {
			return nil, err
		}
		if ok {
			have[p.ID] = true
			out = append(out, topics.Candidate{ID: p.ID, Title: p.Title, Summary: p.Summary})
		}
	}
	return out, nil
}

func (t *Topics) apply(ctx context.Context, userID string, plan topics.Plan, picked []store.TopicThought, now time.Time, loc *time.Location) (int, error) {
	var topic store.Topic
	var ok bool
	var err error
	if plan.TopicID != "" {
		if topic, ok, err = store.GetTopic(ctx, t.DB, userID, plan.TopicID); err != nil || !ok {
			return 0, err
		}
	} else if topic, ok, err = store.FindTopicByTitle(ctx, t.DB, userID, plan.Title); err != nil {
		return 0, err
	}
	personID := ""
	if !ok && plan.Kind == topics.KindPerson {
		// A person has one page: a new title for a known person goes to the page already there.
		var found bool
		if personID, found, err = store.PersonForPage(ctx, t.DB, userID, plan.Title); err != nil {
			return 0, err
		}
		if found {
			if topic, ok, err = store.PersonPage(ctx, t.DB, userID, personID); err != nil {
				return 0, err
			}
		}
	}
	known := map[int]string{}
	base := 0
	var facts []store.TopicFact
	if ok {
		if facts, err = store.TopicFacts(ctx, t.DB, userID, topic.ID); err != nil {
			return 0, err
		}
		if known, err = store.TopicSources(ctx, t.DB, userID, topic.ID); err != nil {
			return 0, err
		}
		if base, err = store.MaxTopicRef(ctx, t.DB, topic.ID); err != nil {
			return 0, err
		}
	}
	cited := map[string]bool{}
	for _, id := range known {
		cited[id] = true
	}
	in := topics.RewriteInput{UserID: userID, Kind: plan.Kind}
	if ok {
		in.Kind = topic.Kind
	}
	newSources := map[string]int{}
	byRef := map[int]store.TopicThought{}
	var current []store.TopicFact
	for _, f := range facts {
		if f.Ended.IsZero() {
			current = append(current, f)
			in.Facts = append(in.Facts, topics.Fact{Statement: f.Statement, Observed: f.Observed.In(loc)})
		}
	}
	for _, th := range picked {
		if cited[th.ID] {
			continue
		}
		ref := base + len(in.Sources) + 1
		in.Sources = append(in.Sources, topics.Source{Title: th.Title, Body: th.Body, UserTake: th.UserTake})
		in.Refs = append(in.Refs, ref)
		newSources[th.ID] = ref
		byRef[ref] = th
	}
	if len(in.Sources) == 0 {
		return 0, nil
	}
	in.Title, in.Summary, in.Body = plan.Title, plan.Summary, ""
	parent := plan.ParentID
	if ok {
		in.Title, in.Summary, in.Body, parent = topic.Title, topic.Summary, topic.Body, topic.ParentID
	}
	titles, err := store.ListTopicTitles(ctx, t.DB, userID)
	if err != nil {
		return 0, err
	}
	for _, title := range titles {
		if title != in.Title {
			in.OtherTitles = append(in.OtherTitles, title)
		}
	}
	rewrite, err := topics.RewritePage(ctx, t.AI, in)
	if err != nil {
		return 0, err
	}
	if ok && topics.LostTooMuch(topics.StripHistory(topic.Body), rewrite) {
		t.Log.WarnContext(ctx, "topic rewrite dropped too much text, skipped", "topic_id", topic.ID,
			"before", len([]rune(topic.Body)), "after", len([]rune(rewrite.Body)))
		return 0, nil
	}
	vec, err := t.embed(ctx, userID, in.Title, rewrite.Summary)
	if err != nil {
		return 0, err
	}
	var links []string
	for _, l := range topics.WikiLinks(rewrite.Body) {
		// The split-out page does not exist yet; its link is saved once it does.
		if rewrite.Split == nil || l != rewrite.Split.Title {
			links = append(links, l)
		}
	}
	newFacts, body := factsAndHistory(rewrite, byRef, facts, current, now.In(loc))
	w := store.TopicWrite{ParentID: parent, Title: in.Title, Summary: rewrite.Summary, Body: body,
		Embedding: vec, Sources: newSources, LinkTitles: links, Facts: newFacts}
	if ok {
		w.ID, w.Revision = topic.ID, topic.Revision
	} else {
		w.Kind, w.PersonID = plan.Kind, personID
	}
	if topic, err = store.WriteTopic(ctx, t.DB, userID, w, now); err != nil {
		return 0, err
	}
	if rewrite.Split == nil {
		return 1, nil
	}
	moved, err := t.writeSplit(ctx, userID, topic, *rewrite.Split, now)
	if err != nil || !moved {
		return 1, err
	}
	// Re-save the parent so its [[child]] link is recorded.
	_, err = store.WriteTopic(ctx, t.DB, userID, store.TopicWrite{ID: topic.ID, Revision: topic.Revision, ParentID: topic.ParentID,
		Title: topic.Title, Summary: topic.Summary, Body: topic.Body, Embedding: vec, LinkTitles: topics.WikiLinks(topic.Body)}, now)
	return 2, err
}

// factsAndHistory turns the model's new facts into writes and rebuilds the page's «История»
// from the facts that ended before and the ones these replace now. Dates show in now's zone.
func factsAndHistory(r topics.Rewrite, byRef map[int]store.TopicThought, all, current []store.TopicFact, now time.Time) ([]store.FactWrite, string) {
	var writes []store.FactWrite
	ending := map[string]bool{}
	for _, f := range r.Facts {
		th, ok := byRef[f.Ref]
		if !ok {
			continue
		}
		w := store.FactWrite{Statement: f.Statement, ThoughtID: th.ID, Observed: th.Observed}
		for _, n := range f.Replaces {
			id := current[n-1].ID
			if !ending[id] {
				ending[id] = true
				w.Replaces = append(w.Replaces, id)
			}
		}
		writes = append(writes, w)
	}
	var past []topics.Past
	for _, f := range all {
		end := f.Ended
		if end.IsZero() && ending[f.ID] {
			end = now
		}
		if !end.IsZero() {
			past = append(past, topics.Past{Statement: f.Statement, Observed: f.Observed.In(now.Location()), Ending: end.In(now.Location()), Ref: f.Ref})
		}
	}
	return writes, topics.WithHistory(r.Body, past)
}

// writeSplit moves a subtopic onto its own child page, with citations renumbered from 1.
func (t *Topics) writeSplit(ctx context.Context, userID string, parent store.Topic, split topics.Split, now time.Time) (bool, error) {
	if _, taken, err := store.FindTopicByTitle(ctx, t.DB, userID, split.Title); err != nil || taken {
		if taken {
			t.Log.WarnContext(ctx, "split page title already taken, kept in parent", "title", split.Title)
		}
		return false, err
	}
	parentSources, err := store.TopicSources(ctx, t.DB, userID, parent.ID)
	if err != nil {
		return false, err
	}
	renumber := map[int]int{}
	sources := map[string]int{}
	for _, ref := range topics.CitedRefs(split.Body) {
		if id, ok := parentSources[ref]; ok {
			renumber[ref] = len(sources) + 1
			sources[id] = len(sources) + 1
		}
	}
	body := topics.RenumberCitations(split.Body, renumber)
	vec, err := t.embed(ctx, userID, split.Title, split.Summary)
	if err != nil {
		return false, err
	}
	child, err := store.WriteTopic(ctx, t.DB, userID, store.TopicWrite{ParentID: parent.ID, Title: split.Title, Summary: split.Summary,
		Body: body, Embedding: vec, Sources: sources, LinkTitles: topics.WikiLinks(body)}, now)
	if err != nil {
		return false, err
	}
	t.Log.InfoContext(ctx, "subtopic moved to its own page", "topic_id", child.ID, "parent_id", parent.ID)
	return true, nil
}

func (t *Topics) embed(ctx context.Context, userID, title, summary string) ([]float32, error) {
	vecs, err := t.AI.Embed(ctx, ai.Call{Purpose: "embed_topic", UserID: userID}, []string{topics.EmbeddingInput(title, summary)})
	if err != nil || len(vecs) == 0 {
		return nil, err
	}
	return vecs[0], nil
}
