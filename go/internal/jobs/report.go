package jobs

import (
	"strconv"
	"strings"

	"github.com/chollak/recall/go/internal/store"
	"github.com/chollak/recall/go/internal/telegram"
)

// Report is the "what I did myself" message: numbered changes and one «Отменить» per change,
// two buttons to a row.
func ReportMessage(actions []store.Action) (string, [][]telegram.Button) {
	lines := []string{"🤖 Что я сделал сам:"}
	var rows [][]telegram.Button
	for i, a := range actions {
		n := strconv.Itoa(i + 1)
		lines = append(lines, n+". "+a.Summary)
		b := telegram.Button{Text: "↩️ Отменить " + n, Data: "act:undo:" + a.ID}
		if len(rows) == 0 || len(rows[len(rows)-1]) == 2 {
			rows = append(rows, nil)
		}
		rows[len(rows)-1] = append(rows[len(rows)-1], b)
	}
	return strings.Join(lines, "\n"), rows
}
