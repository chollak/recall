package store

import (
	"context"
	"testing"
)

func TestRecordAICall(t *testing.T) {
	db := TestPool(t)
	ctx := context.Background()
	purpose := "go_store_test_" + t.Name()
	if _, err := db.Exec(ctx, `delete from ai_calls where purpose = $1`, purpose); err != nil {
		t.Fatal(err)
	}
	err := RecordAICall(ctx, db, AICall{Purpose: purpose, Model: "gpt-6-luna", TokensIn: 1000, TokensOut: 200, CostUSD: 0.0002, LatencyMs: 42})
	if err != nil {
		t.Fatal(err)
	}
	var model, cost string
	var userIsNull bool
	err = db.QueryRow(ctx, `select model, cost_usd::text, user_id is null from ai_calls where purpose = $1`, purpose).
		Scan(&model, &cost, &userIsNull)
	if err != nil {
		t.Fatal(err)
	}
	if model != "gpt-6-luna" || cost != "0.000200" || !userIsNull {
		t.Fatalf("got model=%s cost=%s userNull=%v", model, cost, userIsNull)
	}
}

func TestOpenRejectsBadURL(t *testing.T) {
	if _, err := Open(context.Background(), "postgres://%zz"); err == nil {
		t.Fatal("expected an error")
	}
}
