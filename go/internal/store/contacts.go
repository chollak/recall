package store

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/chollak/recall/go/internal/contacts"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// ContactSyncEvery: address books are synced at most this often unless the user asks.
const ContactSyncEvery = 24 * time.Hour

// ContactAccount is a connected address book; Secret is the sealed app password.
type ContactAccount struct {
	ID       string
	UserID   string
	Username string
	Secret   string
}

// ListDueContactAccounts: never synced, synced over a day ago, or a sync asked for since.
func ListDueContactAccounts(ctx context.Context, db *pgxpool.Pool, now time.Time) ([]ContactAccount, error) {
	rows, err := db.Query(ctx, `select id, user_id, username, secret from contact_accounts
		where last_sync_at is null or last_sync_at < $1 or sync_requested_at > last_sync_at`,
		now.Add(-ContactSyncEvery))
	if err != nil {
		return nil, fmt.Errorf("list due contact accounts: %w", err)
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (ContactAccount, error) {
		var a ContactAccount
		return a, r.Scan(&a.ID, &a.UserID, &a.Username, &a.Secret)
	})
}

// FinishContactSync records the outcome; a failure counts as a sync too, so a bad password
// is not retried every minute. count < 0 leaves the contact count as it was.
func FinishContactSync(ctx context.Context, db *pgxpool.Pool, userID, accountID, syncErr string, count int) error {
	var e any
	if syncErr != "" {
		e = syncErr
	}
	_, err := db.Exec(ctx, `update contact_accounts set last_sync_at = now(), last_error = $3,
		contact_count = case when $4::int < 0 then contact_count else $4::int end
		where id = $2 and user_id = $1`, userID, accountID, e, count)
	if err != nil {
		return fmt.Errorf("finish contact sync: %w", err)
	}
	return nil
}

// SyncResult counts what a sync changed.
type SyncResult struct {
	Created, Updated, Removed, Links int
	SelfPersonID                     string
}

type personRow struct {
	id, name, source, externalID string
	aliases                      []string
	notes                        *string
}

func lower(s string) string { return strings.ToLower(strings.TrimSpace(s)) }

func nullable(s string) any {
	if s == "" {
		return nil
	}
	return s
}

// SyncContactPeople mirrors the address book into people in one transaction: creates and
// updates synced cards, adopts a same-named hand-made card instead of duplicating it,
// removes cards deleted from the address book and turns related names into relations.
// Mirrors syncContactPeople in packages/db.
func SyncContactPeople(ctx context.Context, db *pgxpool.Pool, userID string, list []contacts.Contact) (SyncResult, error) {
	var res SyncResult
	err := pgx.BeginFunc(ctx, db, func(tx pgx.Tx) error {
		var selfID, displayName *string
		if err := tx.QueryRow(ctx, `select self_person_id::text, display_name from users where id = $1`, userID).
			Scan(&selfID, &displayName); err != nil {
			return fmt.Errorf("load user: %w", err)
		}
		rows, err := tx.Query(ctx, `select id, name, source, coalesce(external_id, ''), aliases, notes
			from people where user_id = $1`, userID)
		if err != nil {
			return err
		}
		all, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) (personRow, error) {
			var p personRow
			return p, r.Scan(&p.id, &p.name, &p.source, &p.externalID, &p.aliases, &p.notes)
		})
		if err != nil {
			return fmt.Errorf("load people: %w", err)
		}
		byExternal := map[string]personRow{}
		manualByName := map[string]personRow{}
		for _, p := range all {
			if p.externalID != "" {
				byExternal[p.externalID] = p
			} else {
				manualByName[lower(p.name)] = p
			}
		}
		idOf := map[string]string{}
		for _, c := range list {
			groups := c.Groups
			if groups == nil {
				groups = []string{}
			}
			cur, ok := byExternal[c.ExternalID]
			if !ok {
				cur, ok = manualByName[lower(c.Name)]
			}
			if ok {
				aliases := cur.aliases
				if lower(cur.name) != lower(c.Name) && !containsStr(aliases, cur.name) {
					aliases = append(aliases, cur.name)
				}
				notes := cur.notes
				if notes == nil && c.Note != "" {
					notes = &c.Note
				}
				if _, err := tx.Exec(ctx, `update people set name = $2, org = $3, birthday = $4, tags = $5,
					aliases = $6, notes = $7, source = 'icloud', external_id = $8, updated_at = now()
					where id = $1 and user_id = $9`,
					cur.id, c.Name, nullable(c.Org), nullable(c.Birthday), groups, aliases, notes, c.ExternalID, userID); err != nil {
					return fmt.Errorf("update person: %w", err)
				}
				delete(manualByName, lower(cur.name))
				idOf[c.ExternalID] = cur.id
				res.Updated++
				continue
			}
			var id string
			if err := tx.QueryRow(ctx, `insert into people (user_id, name, org, birthday, tags, notes, known_directly, source, external_id)
				values ($1, $2, $3, $4, $5, $6, true, 'icloud', $7) returning id`,
				userID, c.Name, nullable(c.Org), nullable(c.Birthday), groups, nullable(c.Note), c.ExternalID).Scan(&id); err != nil {
				return fmt.Errorf("insert person: %w", err)
			}
			idOf[c.ExternalID] = id
			res.Created++
		}

		// Cards deleted from the address book. An empty download never means "delete all".
		if len(list) > 0 {
			keep := make(map[string]bool, len(list))
			for _, c := range list {
				keep[c.ExternalID] = true
			}
			var gone []string
			for _, p := range all {
				if p.source == "icloud" && p.externalID != "" && !keep[p.externalID] {
					gone = append(gone, p.id)
				}
			}
			if len(gone) > 0 {
				if _, err := tx.Exec(ctx, `delete from people where user_id = $1 and id = any($2::uuid[])`, userID, gone); err != nil {
					return fmt.Errorf("remove people: %w", err)
				}
				res.Removed = len(gone)
			}
		}

		// Who is the user: the chosen card, else a contact with the user's own name.
		self := ""
		if selfID != nil {
			for _, id := range idOf {
				if id == *selfID {
					self = id
				}
			}
		}
		if self == "" && displayName != nil && *displayName != "" {
			for _, c := range list {
				if lower(c.Name) == lower(*displayName) {
					self = idOf[c.ExternalID]
					break
				}
			}
		}
		if self != "" && (selfID == nil || *selfID != self) {
			if _, err := tx.Exec(ctx, `update users set self_person_id = $2 where id = $1`, userID, self); err != nil {
				return fmt.Errorf("set self person: %w", err)
			}
		}
		res.SelfPersonID = self

		// Related names point at other contacts by full name, or by a first name only one has.
		nameIndex := map[string]string{} // "" marks an ambiguous first name
		for _, c := range list {
			id := idOf[c.ExternalID]
			if id == "" {
				continue
			}
			full := lower(c.Name)
			nameIndex[full] = id
			if f := strings.Fields(full); len(f) > 0 && f[0] != full {
				if _, seen := nameIndex[f[0]]; seen {
					nameIndex[f[0]] = ""
				} else {
					nameIndex[f[0]] = id
				}
			}
		}
		if self != "" {
			if _, err := tx.Exec(ctx, `update people set relation_to_me = null where user_id = $1 and source = 'icloud'`, userID); err != nil {
				return err
			}
		}
		for _, c := range list {
			from := idOf[c.ExternalID]
			if from == "" {
				continue
			}
			for _, r := range c.Related {
				to := nameIndex[lower(r.Name)]
				if to == "" || to == from {
					continue
				}
				if from == self {
					if _, err := tx.Exec(ctx, `update people set relation_to_me = $2 where id = $1 and user_id = $3`, to, nullable(r.Label), userID); err != nil {
						return err
					}
					res.Links++
					continue
				}
				var edgeFrom string
				var relation *string
				err := tx.QueryRow(ctx, `select from_person_id::text, relation from person_edges
					where (from_person_id = $1 and to_person_id = $2) or (from_person_id = $2 and to_person_id = $1) limit 1`,
					from, to).Scan(&edgeFrom, &relation)
				switch {
				case err == pgx.ErrNoRows:
					if _, err := tx.Exec(ctx, `insert into person_edges (from_person_id, to_person_id, relation, strength)
						values ($1, $2, $3, 3)`, from, to, nullable(r.Label)); err != nil {
						return fmt.Errorf("insert edge: %w", err)
					}
					res.Links++
				case err != nil:
					return err
				case edgeFrom == from && derefStr(relation) != r.Label:
					if _, err := tx.Exec(ctx, `update person_edges set relation = $3 where from_person_id = $1 and to_person_id = $2`,
						from, to, nullable(r.Label)); err != nil {
						return err
					}
				}
			}
		}
		return nil
	})
	if err != nil {
		return SyncResult{}, fmt.Errorf("sync contact people: %w", err)
	}
	return res, nil
}

func containsStr(xs []string, x string) bool {
	for _, s := range xs {
		if s == x {
			return true
		}
	}
	return false
}

func derefStr(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}
