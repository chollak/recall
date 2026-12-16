package jobs

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"github.com/chollak/recall/go/internal/contacts"
	"github.com/chollak/recall/go/internal/logx"
	"github.com/chollak/recall/go/internal/store"
	"github.com/jackc/pgx/v5/pgxpool"
)

// SyncErrors are shown to the user in settings; same texts as SYNC_ERRORS in apps/worker.
var SyncErrors = struct{ Auth, Failed, Key string }{
	Auth:   "iCloud не принял Apple ID или пароль приложения. Создайте новый пароль и подключите заново.",
	Failed: "Не удалось связаться с iCloud. Попробуем снова завтра, или нажмите «Синхронизировать».",
	Key:    "Не удалось расшифровать пароль. Подключите контакты заново.",
}

// FetchCards downloads every card of an account.
type FetchCards func(ctx context.Context, username, password string) ([]contacts.Card, error)

// SyncDueContacts syncs every address book that is due; one account's failure never stops
// the others.
func SyncDueContacts(ctx context.Context, db *pgxpool.Pool, box *contacts.SecretBox, fetch FetchCards, log *slog.Logger, now time.Time) (int, error) {
	accounts, err := store.ListDueContactAccounts(ctx, db, now)
	if err != nil {
		return 0, err
	}
	synced := 0
	for _, a := range accounts {
		actx := logx.With(ctx, logx.Fields{UserID: a.UserID})
		password, err := box.Open(a.Secret)
		if err != nil {
			log.WarnContext(actx, "contact password cannot be decrypted", "err", err)
			if err := store.FinishContactSync(actx, db, a.UserID, a.ID, SyncErrors.Key, -1); err != nil {
				return synced, err
			}
			continue
		}
		cards, err := fetch(actx, a.Username, password)
		var res store.SyncResult
		var list []contacts.Contact
		if err == nil {
			list = contacts.ToContacts(cards)
			res, err = store.SyncContactPeople(actx, db, a.UserID, list)
		}
		if err != nil {
			auth := errors.Is(err, contacts.ErrAuth)
			log.WarnContext(actx, "contact sync failed", "err", err, "auth", auth)
			msg := SyncErrors.Failed
			if auth {
				msg = SyncErrors.Auth
			}
			if err := store.FinishContactSync(actx, db, a.UserID, a.ID, msg, -1); err != nil {
				return synced, err
			}
			continue
		}
		if err := store.FinishContactSync(actx, db, a.UserID, a.ID, "", len(list)); err != nil {
			return synced, err
		}
		log.InfoContext(actx, "contacts synced", "contacts", len(list), "created", res.Created,
			"updated", res.Updated, "removed", res.Removed, "links", res.Links)
		synced++
	}
	return synced, nil
}
