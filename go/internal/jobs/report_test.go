package jobs

import (
	"testing"

	"github.com/chollak/recall/go/internal/store"
)

func TestReportMessage(t *testing.T) {
	text, rows := ReportMessage([]store.Action{{ID: "a", Summary: "Склеил «Азиз» с «Азиз Каримов»"}, {ID: "b", Summary: "x"}, {ID: "c", Summary: "y"}})
	if text != "🤖 Что я сделал сам:\n1. Склеил «Азиз» с «Азиз Каримов»\n2. x\n3. y" {
		t.Errorf("text %q", text)
	}
	if len(rows) != 2 || len(rows[0]) != 2 || rows[1][0].Data != "act:undo:c" || rows[0][1].Text != "↩️ Отменить 2" {
		t.Errorf("rows %+v", rows)
	}
}
